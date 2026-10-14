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
