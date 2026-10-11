import AVFoundation
import CoreAudio
import Foundation

/// Spec 07 sink: AVSampleBufferAudioRenderer driven by a synchronizer whose timebase is source frames.
/// One instance per stream. All methods must be called on `queue`.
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

    /// Everything the daemon sent, kept so flushes (device loss) can be refed locally.
    private var chunks: [(frame: Int, pcm: Data)] = []
    private var nextToEnqueue = 0            // index into chunks
    private var enqueuedEndFrame = 0         // source frame after the last enqueued sample
    private var ended = false                // daemon sent sink.end
    private var finished = false             // reported ended
    private var paused = false
    private var pausedReason: PausedReason? = nil
    private var holdingClock = true          // synchronizer rate is 0 while we wait for data
    private var retimeToFrame: Int? = 0      // on next enqueue, realign the clock to this frame
    private var rate: Float = 1
    private var positionTimer: DispatchSourceTimer?
    private var observers: [NSObjectProtocol] = []

    static let startBufferSeconds = 0.2
    static let underrunSeconds = 0.05

    init(streamId: String, sampleRate: Int, queue: DispatchQueue) {
        self.streamId = streamId
        self.sampleRate = sampleRate
        self.queue = queue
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
        holdingClock = true
        retimeToFrame = nil
        synchronizer.rate = 0
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
    }

    func pause() {
        paused = true
        pausedReason = .user
        synchronizer.rate = 0
        emitState(.paused, .user)
    }

    func resume() {
        paused = false
        pausedReason = nil
        if holdingClock {
            // Data may be gone (device flush). Refeed from the current position.
            let frame = currentFrame()
            refeed(from: frame)
            emitState(.buffering, nil)
        } else {
            synchronizer.setRate(rate, time: synchronizer.currentTime())
            emitState(.playing, nil)
        }
        pump()
    }

    func setRate(_ value: Float) {
        rate = value
        if !paused, !holdingClock { synchronizer.setRate(rate, time: synchronizer.currentTime()) }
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

    // MARK: internals

    func currentFrame() -> Int {
        max(0, Int((synchronizer.currentTime().seconds * Double(sampleRate)).rounded()))
    }

    private func pump() {
        while renderer.isReadyForMoreMediaData, nextToEnqueue < chunks.count {
            let chunk = chunks[nextToEnqueue]
            nextToEnqueue += 1
            if let target = retimeToFrame ?? (nextToEnqueue == 1 ? chunk.frame : nil) {
                synchronizer.setRate(0, time: time(frame: target))
                retimeToFrame = nil
                holdingClock = true
            }
            guard let sb = sampleBuffer(frame: chunk.frame, pcm: chunk.pcm) else { continue }
            renderer.enqueue(sb)
            enqueuedEndFrame = chunk.frame + chunk.pcm.count / 2
        }
        if holdingClock, !paused {
            let ahead = Double(enqueuedEndFrame - currentFrame()) / Double(sampleRate)
            if ahead >= AudioSink.startBufferSeconds || (ended && enqueuedEndFrame > currentFrame()) {
                holdingClock = false
                synchronizer.setRate(rate, time: synchronizer.currentTime())
                emitState(.playing, nil)
            }
        }
    }

    private func refeed(from frame: Int) {
        renderer.flush()
        nextToEnqueue = chunks.firstIndex { $0.frame + $0.pcm.count / 2 > frame } ?? chunks.count
        enqueuedEndFrame = frame
        retimeToFrame = frame
        holdingClock = true
        finished = false
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
    }

    private func tick() {
        guard !finished else { return }
        let frame = currentFrame()
        if !holdingClock, !paused {
            let ahead = Double(enqueuedEndFrame - frame) / Double(sampleRate)
            if ahead < AudioSink.underrunSeconds, !ended {
                holdingClock = true
                synchronizer.rate = 0
                emitState(.buffering, nil)
                Log.debug("underrun, clock held", ["stream": streamId, "frame": frame])
            }
        }
        if synchronizer.rate != 0 || holdingClock { onPosition?(frame, synchronizer.rate) }
        checkEnded()
        pump()
    }

    private func checkEnded() {
        guard ended, !finished, nextToEnqueue >= chunks.count, currentFrame() >= enqueuedEndFrame - 1 else { return }
        finished = true
        synchronizer.rate = 0
        emitState(.ended, nil)
    }

    private func deviceFlushed(at time: CMTime?) {
        let frame = time.map { max(0, Int(($0.seconds * Double(sampleRate)).rounded())) } ?? currentFrame()
        paused = true
        pausedReason = .device
        holdingClock = true
        synchronizer.setRate(0, time: self.time(frame: frame))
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

    private func time(frame: Int) -> CMTime {
        CMTime(value: CMTimeValue(frame), timescale: CMTimeScale(sampleRate))
    }

    private func sampleBuffer(frame: Int, pcm: Data) -> CMSampleBuffer? {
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
                                        presentationTimeStamp: time(frame: frame), decodeTimeStamp: .invalid)
        var sb: CMSampleBuffer?
        CMSampleBufferCreate(allocator: nil, dataBuffer: block, dataReady: true, makeDataReadyCallback: nil, refcon: nil,
                             formatDescription: formatDescription, sampleCount: frames, sampleTimingEntryCount: 1,
                             sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &sb)
        return sb
    }
}
