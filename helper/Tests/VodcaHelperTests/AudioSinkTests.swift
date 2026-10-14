import XCTest
@testable import vodca_helper

/// Drives the real renderer. Skipped where no output device makes the clock move (headless CI).
final class AudioSinkTests: XCTestCase {
    private let queue = DispatchQueue(label: "test.sink")

    private func silence(frames: Int) -> Data { Data(count: frames * 2) }

    private func on<T>(_ body: () -> T) -> T { queue.sync(execute: body) }

    private func waitUntil(_ timeout: TimeInterval, _ cond: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if cond() { return true }
            Thread.sleep(forTimeInterval: 0.01)
        }
        return cond()
    }

    func testSystemPauseFreezesPositionAndResumeWaitsForRefeed() throws {
        let sink = on { AudioSink(streamId: "t", sampleRate: 24000, queue: queue) }
        defer { on { sink.close() } }
        var states: [(AudioSink.State, AudioSink.PausedReason?, Int)] = []
        on {
            sink.onState = { states.append(($0, $1, $2)) }
            for i in 0..<30 { sink.enqueue(frame: 1000 + i * 2400, pcm: silence(frames: 2400)) }
        }
        guard waitUntil(2, { self.on { sink.currentFrame() } > 1000 + 4800 }) else {
            throw XCTSkip("audio clock does not advance here (no output device)")
        }
        on { sink.simulateSystemPause(.device) }
        let frozen = on { sink.currentFrame() }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(on { sink.currentFrame() }, frozen, "position must not move while paused by the system")
        XCTAssertEqual(on { states.last?.1 }, .device)
        XCTAssertEqual(on { states.last?.2 }, frozen)

        on { sink.resume() }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(on { sink.currentFrame() }, frozen, "nothing plays until the daemon refeeds")

        on {
            sink.flush()
            for i in 0..<10 { sink.enqueue(frame: frozen + i * 2400, pcm: silence(frames: 2400)) }
        }
        XCTAssertTrue(waitUntil(2, { self.on { sink.currentFrame() } > frozen + 2400 }), "refeed restarts the clock at the anchor")
    }
}

final class AudioSinkRateTests: XCTestCase {
    private let queue = DispatchQueue(label: "test.sink.rate")
    private func on<T>(_ body: () -> T) -> T { queue.sync(execute: body) }

    /// Speed change mid-chunk: the frozen frame is exact and playback never reports a frame before it (review 05, 4).
    func testRateChangeFreezesExactlyAndResumesFromThere() throws {
        let sink = on { AudioSink(streamId: "r", sampleRate: 24000, queue: queue) }
        defer { on { sink.close() } }
        on { for i in 0..<30 { sink.enqueue(frame: i * 2400, pcm: Data(count: 4800)) } }
        let deadline = Date().addingTimeInterval(2)
        while on({ sink.currentFrame() }) < 6000, Date() < deadline { Thread.sleep(forTimeInterval: 0.01) }
        guard on({ sink.currentFrame() }) >= 6000 else { throw XCTSkip("audio clock does not advance here") }
        let frozen = on { sink.setRate(1.5) }
        Thread.sleep(forTimeInterval: 0.2)
        XCTAssertEqual(on { sink.currentFrame() }, frozen)
        on { for i in 0..<20 { sink.enqueue(frame: frozen + i * 2400, pcm: Data(count: 4800)) } }
        var minSeen = Int.max
        for _ in 0..<60 {
            minSeen = min(minSeen, on { sink.currentFrame() })
            Thread.sleep(forTimeInterval: 0.01)
        }
        XCTAssertGreaterThanOrEqual(minSeen, frozen, "no audio before the frozen frame")
        XCTAssertGreaterThan(on { sink.currentFrame() }, frozen, "playback continues at the new speed")

        on { sink.simulateSystemPause(.device) }
        let f2 = on { sink.currentFrame() }
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(on { sink.currentFrame() }, f2, "device pause at 1.5x holds the position (review 05, 5)")
    }
}
