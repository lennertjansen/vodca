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
