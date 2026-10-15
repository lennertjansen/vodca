import AppKit
import AVFoundation
import CoreAudio
import Foundation

/// Spec 07 sink. The renderer runs at rate 1.0 on an output timeline; speed comes from the stretcher.
/// Holds only audio that has not been played yet; every refeed comes from the daemon (spec 06).
/// Positions are stream frames in source samples, compensated for the stretcher's latency.
/// One instance per stream. All methods must be called on `queue`.
final class AudioSink {
    enum State: String { case buffering, playing, paused, ended }
    enum PausedReason: String { case user, device, sleep, underrun }

    let streamId: String
    let sampleRate: Int
    let queue: DispatchQueue
    var onPosition: ((_ frame: Int, _ rate: Float) -> Void)?
    var onState: ((_ state: State, _ reason: PausedReason?, _ frame: Int) -> Void)?

    private let renderer = AVSampleBufferAudioRenderer()
    private let synchronizer = AVSampleBufferRenderSynchronizer()
    private var formatDescription: CMAudioFormatDescription?
    private let stretcher: Stretcher

    /// Received from the daemon, not yet stretched and handed to the renderer.
    private var pending: [(frame: Int, pcm: Data)] = []
    private var ended = false
    private var tailFlushed = false
    private var finished = false
    private var paused = false
    private var holdingClock = true
    private var rate: Double = 1

    /// Output timeline of the current feed: output frame 0 plays source frame `origin` (after the stretcher delay).
    private var retime = true
    private var origin = 0
    private var outputCursor = 0
    private var sourceEnd = 0
    /// Set while nothing is playing from the current feed (after a flush, speed change or system pause).
    private var frozenFrame: Int? = 0

    private var positionTimer: DispatchSourceTimer?
    private var observers: [(NotificationCenter, NSObjectProtocol)] = []

    /// The provider streams several times faster than playback (S1), so a small start buffer is enough.
    static let startBufferSeconds = 0.08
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
        let nc = NotificationCenter.default
        observers.append((nc, nc.addObserver(
            forName: .AVSampleBufferAudioRendererWasFlushedAutomatically, object: renderer, queue: nil) { [weak self] note in
            let t = (note.userInfo?[AVSampleBufferAudioRendererFlushTimeKey] as? NSValue)?.timeValue
            self?.queue.async { self?.systemPause(.device, at: t) }
        }))
        let ws = NSWorkspace.shared.notificationCenter
        observers.append((ws, ws.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: nil) { [weak self] _ in
            self?.queue.async { self?.systemPause(.sleep, at: nil) }
        }))
        synchronizer.setRate(0, time: .zero)
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
        startPositionTimer()
        Log.info("sink open", ["stream": streamId, "rate": sampleRate])
    }

    // MARK: commands from the daemon

    func enqueue(frame: Int, pcm: Data) {
        pending.append((frame, pcm))
        pump()
    }

    func end() {
        ended = true
        pump()
        checkEnded()
    }

    /// Drop everything not yet played and hold the position until the daemon refeeds.
    func flush() {
        freeze()
        ended = false
        finished = false
        tailFlushed = false
    }

    func pause() {
        guard !paused else { return }
        paused = true
        synchronizer.rate = 0
        emitState(.paused, .user)
    }

    /// After a user pause the queue is intact and playback continues. After a flush, speed change or
    /// system pause the queue is gone; the daemon refeeds and the first chunk restarts the clock.
    func resume() {
        paused = false
        if holdingClock || retime {
            emitState(.buffering, nil)
        } else {
            synchronizer.setRate(1, time: synchronizer.currentTime())
            emitState(.playing, nil)
        }
        pump()
    }

    /// Freezes at the exact current source frame and returns it; the daemon refeeds from there.
    @discardableResult
    func setRate(_ value: Double) -> Int {
        let frame = currentFrame()
        rate = max(0.5, min(3, value))
        if !finished { freeze(at: frame) }
        Log.info("rate", ["stream": streamId, "value": rate, "frame": frame])
        return frame
    }

    func close() {
        positionTimer?.cancel()
        positionTimer = nil
        renderer.stopRequestingMediaData()
        renderer.flush()
        synchronizer.rate = 0
        for (center, o) in observers { center.removeObserver(o) }
        observers.removeAll()
        Log.info("sink closed", ["stream": streamId])
    }

    /// Test seam: what the renderer's automatic flush and the sleep notification trigger.
    func simulateSystemPause(_ reason: PausedReason) { systemPause(reason, at: nil) }

    // MARK: timeline

    func currentFrame() -> Int {
        if let f = frozenFrame { return f }
        return sourceFrame(outputTime: synchronizer.currentTime())
    }

    private func sourceFrame(outputTime: CMTime) -> Int {
        let out = max(0, Int((outputTime.seconds * Double(sampleRate)).rounded()))
        let delay = rate == 1 ? 0 : stretcher.delayOutputFrames(ratio: rate)
        return min(sourceEnd, Stretcher.sourceFrame(origin: origin, outputFrame: out, ratio: rate, delay: delay))
    }

    /// Stops output and remembers the position until the next feed starts.
    private func freeze(at frame: Int? = nil) {
        let f = frame ?? currentFrame()
        frozenFrame = f
        renderer.flush()
        pending.removeAll()
        retime = true
        holdingClock = true
        synchronizer.setRate(0, time: .zero)
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
    }

    // MARK: internals

    private func pump() {
        while renderer.isReadyForMoreMediaData, !pending.isEmpty {
            let chunk = pending.removeFirst()
            if retime {
                origin = chunk.frame
                sourceEnd = chunk.frame
                outputCursor = 0
                stretcher.reset()
                synchronizer.setRate(0, time: .zero)
                retime = false
                holdingClock = true
                frozenFrame = nil
            }
            let out = rate == 1 ? chunk.pcm : stretcher.process(chunk.pcm, ratio: rate)
            enqueueOutput(out)
            sourceEnd = chunk.frame + chunk.pcm.count / 2
        }
        if ended, !tailFlushed, pending.isEmpty, !retime, renderer.isReadyForMoreMediaData {
            tailFlushed = true
            if rate != 1 { enqueueOutput(stretcher.flushTail(ratio: rate)) }
        }
        if holdingClock, !paused, !retime {
            let ahead = Double(outputCursor) / Double(sampleRate) - synchronizer.currentTime().seconds
            if ahead >= AudioSink.startBufferSeconds || (ended && ahead > 0) {
                holdingClock = false
                synchronizer.setRate(1, time: synchronizer.currentTime())
                emitState(.playing, nil)
            }
        }
    }

    private func enqueueOutput(_ pcm: Data) {
        guard let sb = sampleBuffer(outputFrame: outputCursor, pcm: pcm) else { return }
        renderer.enqueue(sb)
        outputCursor += pcm.count / 2
    }

    private func tick() {
        guard !finished, !paused, !retime else { return }
        if !holdingClock {
            let ahead = Double(outputCursor) / Double(sampleRate) - synchronizer.currentTime().seconds
            if ahead < AudioSink.underrunSeconds, !ended {
                holdingClock = true
                synchronizer.rate = 0
                emitState(.buffering, nil)
                Log.debug("underrun, clock held", ["stream": streamId, "frame": currentFrame()])
            }
        }
        onPosition?(currentFrame(), Float(rate))
        checkEnded()
        pump()
    }

    private func checkEnded() {
        guard ended, !finished, pending.isEmpty, !retime, tailFlushed || rate == 1 else { return }
        guard synchronizer.currentTime().seconds * Double(sampleRate) >= Double(outputCursor - 1) else { return }
        finished = true
        synchronizer.rate = 0
        emitState(.ended, nil, frame: sourceEnd)
    }

    /// Device loss or sleep: freeze the position, drop the queue, wait for the user.
    private func systemPause(_ reason: PausedReason, at flushTime: CMTime?) {
        guard !finished else { return }
        if reason == .sleep, paused { return }
        let frame = frozenFrame ?? flushTime.map { sourceFrame(outputTime: $0) } ?? currentFrame()
        paused = true
        freeze(at: frame)
        Log.info("paused by the system", ["stream": streamId, "reason": reason.rawValue, "frame": frame])
        emitState(.paused, reason, frame: frame)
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
