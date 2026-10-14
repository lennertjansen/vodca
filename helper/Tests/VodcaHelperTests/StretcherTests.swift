import XCTest
@testable import vodca_helper

final class StretcherTests: XCTestCase {
    private func tone(frames: Int, hz: Double, rate: Int) -> Data {
        var d = Data(count: frames * 2)
        d.withUnsafeMutableBytes { raw in
            let s = raw.bindMemory(to: Int16.self)
            for i in 0..<frames { s[i] = Int16(sin(2 * .pi * hz * Double(i) / Double(rate)) * 12000) }
        }
        return d
    }

    func testOutputLengthFollowsRatio() {
        let st = Stretcher(sampleRate: 24000)
        let input = tone(frames: 2400, hz: 440, rate: 24000)
        XCTAssertEqual(st.process(input, ratio: 1.5).count / 2, 1600)
        XCTAssertEqual(st.process(input, ratio: 2.0).count / 2, 1200)
        XCTAssertEqual(st.process(input, ratio: 1.0).count / 2, 2400)
    }

    func testProducesSignalAfterLatency() {
        let st = Stretcher(sampleRate: 24000)
        let input = tone(frames: 2400, hz: 440, rate: 24000)
        var energy: Double = 0
        for _ in 0..<10 {
            let out = st.process(input, ratio: 1.5)
            out.withUnsafeBytes { raw in
                for v in raw.bindMemory(to: Int16.self) { energy += Double(v) * Double(v) }
            }
        }
        XCTAssertGreaterThan(energy, 1e6)
        XCTAssertGreaterThan(st.inputLatency, 0)
    }
}

final class StretcherTailTests: XCTestCase {
    /// One second of silence ending in a 20 ms burst: the burst must survive at every speed (review 05, 1).
    func testEndBurstSurvivesTheTail() {
        for ratio in [0.75, 1.5, 2.0] {
            let st = Stretcher(sampleRate: 24000)
            var pcm = Data(count: 24000 * 2)
            pcm.withUnsafeMutableBytes { raw in
                let s = raw.bindMemory(to: Int16.self)
                for i in (24000 - 480)..<24000 { s[i] = Int16(sin(2 * .pi * 440 * Double(i) / 24000) * 16000) }
            }
            var out = Data()
            for c in stride(from: 0, to: pcm.count, by: 4800) { out.append(st.process(pcm.subdata(in: c..<min(c + 4800, pcm.count)), ratio: ratio)) }
            out.append(st.flushTail(ratio: ratio))
            var energy = 0.0
            out.withUnsafeBytes { raw in for v in raw.bindMemory(to: Int16.self) { energy += Double(v) * Double(v) } }
            XCTAssertGreaterThan(energy, 1e9, "burst lost at \(ratio)x")
        }
    }

    func testSourceFrameSubtractsStretcherDelay() {
        XCTAssertEqual(Stretcher.sourceFrame(origin: 1000, outputFrame: 500, ratio: 1, delay: 0), 1500)
        XCTAssertEqual(Stretcher.sourceFrame(origin: 1000, outputFrame: 500, ratio: 2, delay: 2160), 1000, "inside the delay nothing has played yet")
        XCTAssertEqual(Stretcher.sourceFrame(origin: 1000, outputFrame: 3160, ratio: 2, delay: 2160), 3000)
        let st = Stretcher(sampleRate: 24000)
        XCTAssertEqual(st.delayOutputFrames(ratio: 2), Int((Double(st.inputLatency) / 2 + Double(st.outputLatency)).rounded(.up)))
    }
}
