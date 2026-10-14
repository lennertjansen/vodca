import AppKit
import AVFoundation
import CoreAudio
import Foundation

/// Spec 07 sink: AVSampleBufferAudioRenderer driven by a synchronizer whose timebase is stream frames.
/// Holds only audio that has not been played yet; every refeed comes from the daemon (spec 06).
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

    /// Received from the daemon, not yet handed to the renderer.
    private var pending: [(frame: Int, pcm: Data)] = []
    private var enqueuedEndFrame = 0
    private var ended = false
    private var finished = false
    private var paused = false
    private var holdingClock = true
    /// After open, flush or a device loss, the next chunk sets the clock.
    private var retime = true
    private var rate: Float = 1
    private var positionTimer: DispatchSourceTimer?
    private var observers: [(NotificationCenter, NSObjectProtocol)] = []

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

    /// Drop everything not yet played. The daemon refeeds from a new frame.
    func flush() {
        renderer.flush()
        pending.removeAll()
        ended = false
        finished = false
        holdingClock = true
        retime = true
        synchronizer.rate = 0
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
    }

    func pause() {
        guard !paused else { return }
        paused = true
        synchronizer.rate = 0
        emitState(.paused, .user)
    }

    /// After a user pause the queue is intact and playback continues. After a device loss or sleep the
    /// queue is gone; the daemon flushes and refeeds, and the first chunk restarts the clock.
    func resume() {
        paused = false
        if holdingClock || retime {
            emitState(.buffering, nil)
        } else {
            synchronizer.setRate(rate, time: synchronizer.currentTime())
            emitState(.playing, nil)
        }
        pump()
    }

    func setRate(_ value: Float) {
        rate = value
        renderer.audioTimePitchAlgorithm = .timeDomain
        if !paused, !holdingClock { synchronizer.setRate(rate, time: synchronizer.currentTime()) }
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

    // MARK: internals

    func currentFrame() -> Int {
        max(0, Int((synchronizer.currentTime().seconds * Double(sampleRate)).rounded()))
    }

    private func pump() {
        while renderer.isReadyForMoreMediaData, !pending.isEmpty {
            let chunk = pending.removeFirst()
            if retime {
                synchronizer.setRate(0, time: time(frame: chunk.frame))
                retime = false
                holdingClock = true
            }
            guard let sb = sampleBuffer(frame: chunk.frame, pcm: chunk.pcm) else { continue }
            renderer.enqueue(sb)
            enqueuedEndFrame = chunk.frame + chunk.pcm.count / 2
        }
        if holdingClock, !paused, !retime {
            let ahead = Double(enqueuedEndFrame - currentFrame()) / Double(sampleRate)
            if ahead >= AudioSink.startBufferSeconds || (ended && enqueuedEndFrame > currentFrame()) {
                holdingClock = false
                synchronizer.setRate(rate, time: synchronizer.currentTime())
                emitState(.playing, nil)
            }
        }
    }

    private func tick() {
        guard !finished, !paused, !retime else { return }
        let frame = currentFrame()
        if !holdingClock {
            let ahead = Double(enqueuedEndFrame - frame) / Double(sampleRate)
            if ahead < AudioSink.underrunSeconds, !ended {
                holdingClock = true
                synchronizer.rate = 0
                emitState(.buffering, nil)
                Log.debug("underrun, clock held", ["stream": streamId, "frame": frame])
            }
        }
        onPosition?(frame, rate)
        checkEnded()
        pump()
    }

    private func checkEnded() {
        guard ended, !finished, pending.isEmpty, currentFrame() >= enqueuedEndFrame - 1 else { return }
        finished = true
        synchronizer.rate = 0
        emitState(.ended, nil, frame: enqueuedEndFrame)
    }

    /// Test seam: what the renderer's automatic flush and the sleep notification trigger.
    func simulateSystemPause(_ reason: PausedReason) { systemPause(reason, at: nil) }

    /// Device loss or sleep: freeze the position, drop the queue, wait for the user.
    private func systemPause(_ reason: PausedReason, at flushTime: CMTime?) {
        guard !finished else { return }
        if reason == .sleep, paused { return }
        let frame = flushTime.map { max(0, Int(($0.seconds * Double(sampleRate)).rounded())) } ?? currentFrame()
        paused = true
        holdingClock = true
        retime = true
        renderer.flush()
        pending.removeAll()
        synchronizer.setRate(0, time: time(frame: frame))
        renderer.requestMediaDataWhenReady(on: queue) { [weak self] in self?.pump() }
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
