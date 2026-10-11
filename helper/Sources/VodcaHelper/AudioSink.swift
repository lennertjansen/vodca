import AVFoundation
import CoreAudio
import Foundation

/// Spec 07 sink. The renderer runs at rate 1.0 on an output timeline; speed comes from the stretcher.
/// Positions reported to the daemon are source frames. One instance per stream, all calls on `queue`.
final class AudioSink {
    enum State: String { case buffering, playing, paused, ended }
    enum PausedReason: String { case user, device, underrun }

    let streamId: String
    let sampleRate: Int
    let queue: DispatchQueue
    var onPosition: ((_ frame: Int, _ rate: Float) -> Void)?
    var onState: ((_ state: State, _ reason: PausedReason?, _ frame: Int) -> Void)?

    private let renderer = AVSampleBufferAudioRenderer()
    private let synchronizer = AVSampleBufferRenderSynchronizer()
    private var formatDescription: CMAudioFormatDescription?
    private let stretcher: Stretcher

    /// Everything the daemon sent, in source frames. Kept for refeeds (device loss, rate change).
    private var chunks: [(frame: Int, pcm: Data)] = []
    private var nextToEnqueue = 0
    private var enqueuedEndFrame = 0        // source frame after the last enqueued sample
    private var ended = false
    private var finished = false
    private var tailFlushed = false
    private var paused = false
    private var holdingClock = true
    private var rate: Double = 1

    // Output timeline: feed starts at output frame 0, mapping back to source via feedStartSource + out * rate.
    private var feedStartSource = 0
    private var outputCursor = 0
    private var needsRetime = true

    private var positionTimer: DispatchSourceTimer?
    private var observers: [NSObjectProtocol] = []

    static let startBufferSeconds = 0.2
    static let underrunSeconds = 0.05

    init(streamId: String, sampleRate: Int, queue: DispatchQueue) {
        self.streamId = streamId
        self.sampleRate = sampleRate
        self.queue = queue
        stretcher = Stretcher(sampleRate: sampleRate)
        synchronizer.addRenderer(renderer)
        var asbd = AudioStreamBasicDescription(
            mSampleRate: Double(sampleRate), mFormatID: kAudioFormatLinearPCM,
            mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
            mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2,
            mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
        CMAudioFormatDescriptionCreate(allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil,
                                       magicCookieSize: 0, magicCookie: nil, extensions: nil,
                                       formatDescriptionOut: &formatDescription)
        observers.append(NotificationCenter.default.addObserver(
            forName: .AVSampleBufferAudioRendererWasFlushedAutomatically, object: renderer, queue: nil) { [weak self] note in
            let t = (note.userInfo?[AVSampleBufferAudioRendererFlushTimeKey] as? NSValue)?.timeValue
            self?.queue.async { self?.deviceFlushed(at: t) }
        })
        synchronizer.setRate(0, time: .zero)
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
        startPositionTimer()
        Log.info("sink open", ["stream": streamId, "rate": sampleRate])
    }

    // MARK: commands from the daemon

    func enqueue(frame: Int, pcm: Data) {
        chunks.append((frame, pcm))
        pump()
    }

    func end() {
        ended = true
        pump()
        checkEnded()
    }

    /// Drop everything queued, keep the stream. The daemon refeeds from a new frame.
    func flush() {
        renderer.flush()
        chunks.removeAll()
        nextToEnqueue = 0
        enqueuedEndFrame = 0
        ended = false
        finished = false
        tailFlushed = false
        holdingClock = true
        needsRetime = true
        stretcher.reset()
        synchronizer.rate = 0
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
    }

    func pause() {
        paused = true
        synchronizer.rate = 0
        emitState(.paused, .user)
    }

    func resume() {
        paused = false
        if holdingClock {
            refeed(from: currentFrame())
            emitState(.buffering, nil)
        } else {
            synchronizer.setRate(1, time: synchronizer.currentTime())
            emitState(.playing, nil)
        }
        pump()
    }

    func setRate(_ value: Double) {
        let clamped = max(0.5, min(3, value))
        guard clamped != rate else { return }
        let frame = currentFrame()
        rate = clamped
        if !finished { refeed(from: frame) }
        Log.info("rate", ["stream": streamId, "value": rate, "frame": frame])
    }

    func close() {
        positionTimer?.cancel()
        positionTimer = nil
        renderer.stopRequestingMediaData()
        renderer.flush()
        synchronizer.rate = 0
        for o in observers { NotificationCenter.default.removeObserver(o) }
        observers.removeAll()
        Log.info("sink closed", ["stream": streamId])
    }

    // MARK: timeline

    /// Source frame at the playhead.
    func currentFrame() -> Int {
        sourceFrame(outputTime: synchronizer.currentTime())
    }

    private func sourceFrame(outputTime: CMTime) -> Int {
        let out = max(0, outputTime.seconds) * Double(sampleRate)
        return max(0, feedStartSource + Int((out * rate).rounded()))
    }

    // MARK: internals

    private func pump() {
        while renderer.isReadyForMoreMediaData, nextToEnqueue < chunks.count {
            let chunk = chunks[nextToEnqueue]
            nextToEnqueue += 1
            if needsRetime {
                feedStartSource = chunk.frame
                outputCursor = 0
                synchronizer.setRate(0, time: .zero)
                stretcher.reset()
                needsRetime = false
                holdingClock = true
            }
            let out = rate == 1 ? chunk.pcm : stretcher.process(chunk.pcm, ratio: rate)
            if let sb = sampleBuffer(outputFrame: outputCursor, pcm: out) {
                renderer.enqueue(sb)
                outputCursor += out.count / 2
            }
            enqueuedEndFrame = chunk.frame + chunk.pcm.count / 2
        }
        if ended, !tailFlushed, nextToEnqueue >= chunks.count, rate != 1, renderer.isReadyForMoreMediaData {
            tailFlushed = true
            let tail = stretcher.flushTail(ratio: rate)
            if let sb = sampleBuffer(outputFrame: outputCursor, pcm: tail) {
                renderer.enqueue(sb)
                outputCursor += tail.count / 2
            }
        }
        if holdingClock, !paused {
            let ahead = Double(enqueuedEndFrame - currentFrame()) / Double(sampleRate) / rate
            if ahead >= AudioSink.startBufferSeconds || (ended && enqueuedEndFrame > currentFrame()) {
                holdingClock = false
                synchronizer.setRate(1, time: synchronizer.currentTime())
                emitState(.playing, nil)
            }
        }
    }

    private func refeed(from frame: Int) {
        renderer.flush()
        nextToEnqueue = chunks.firstIndex { $0.frame + $0.pcm.count / 2 > frame } ?? chunks.count
        enqueuedEndFrame = frame
        feedStartSource = frame
        needsRetime = true
        finished = false
        tailFlushed = false
        holdingClock = true
        synchronizer.setRate(0, time: .zero)
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
        pump()
    }

    private func tick() {
        guard !finished else { return }
        let frame = currentFrame()
        if !holdingClock, !paused {
            let ahead = Double(enqueuedEndFrame - frame) / Double(sampleRate) / rate
            if ahead < AudioSink.underrunSeconds, !ended {
                holdingClock = true
                synchronizer.rate = 0
                emitState(.buffering, nil)
                Log.debug("underrun, clock held", ["stream": streamId, "frame": frame])
            }
        }
        if synchronizer.rate != 0 || holdingClock { onPosition?(frame, Float(rate)) }
        checkEnded()
        pump()
    }

    private func checkEnded() {
        guard ended, !finished, nextToEnqueue >= chunks.count else { return }
        let outputEnd = Double(outputCursor) / Double(sampleRate)
        guard synchronizer.currentTime().seconds >= outputEnd - 0.001 || enqueuedEndFrame <= feedStartSource else { return }
        finished = true
        synchronizer.rate = 0
        emitState(.ended, nil, frame: enqueuedEndFrame)
    }

    private func deviceFlushed(at time: CMTime?) {
        let frame = time.map { sourceFrame(outputTime: $0) } ?? currentFrame()
        paused = true
        holdingClock = true
        synchronizer.rate = 0
        feedStartSource = frame
        needsRetime = true
        nextToEnqueue = chunks.firstIndex { $0.frame + $0.pcm.count / 2 > frame } ?? chunks.count
        Log.info("renderer flushed by the system, pausing", ["stream": streamId, "frame": frame])
        emitState(.paused, .device, frame: frame)
    }

    private func startPositionTimer() {
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250))
        t.setEventHandler { [weak self] in self?.tick() }
        t.resume()
        positionTimer = t
    }

    private func emitState(_ state: State, _ reason: PausedReason?, frame: Int? = nil) {
        onState?(state, reason, frame ?? currentFrame())
    }

    private func sampleBuffer(outputFrame: Int, pcm: Data) -> CMSampleBuffer? {
        let frames = pcm.count / 2
        guard frames > 0, let formatDescription else { return nil }
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: pcm.count, blockAllocator: nil,
                                                 customBlockSource: nil, offsetToData: 0, dataLength: pcm.count, flags: 0,
                                                 blockBufferOut: &block) == noErr, let block else { return nil }
        pcm.withUnsafeBytes { raw in
            _ = CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: pcm.count)
        }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: CMTimeScale(sampleRate)),
                                        presentationTimeStamp: CMTime(value: CMTimeValue(outputFrame), timescale: CMTimeScale(sampleRate)),
                                        decodeTimeStamp: .invalid)
        var sb: CMSampleBuffer?
        CMSampleBufferCreate(allocator: nil, dataBuffer: block, dataReady: true, makeDataReadyCallback: nil, refcon: nil,
                             formatDescription: formatDescription, sampleCount: frames, sampleTimingEntryCount: 1,
                             sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &sb)
        return sb
    }
}
