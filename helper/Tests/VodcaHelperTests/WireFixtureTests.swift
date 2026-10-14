import XCTest
@testable import vodca_helper

/// The same fixtures packages/client validates with zod.
final class WireFixtureTests: XCTestCase {
    private var fixtures: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("fixtures/protocol")
    }

    private func messages(in dir: URL) throws -> [(String, [String: Any])] {
        try FileManager.default.contentsOfDirectory(atPath: dir.path)
            .filter { $0.hasSuffix(".json") }
            .map { name in
                let data = try Data(contentsOf: dir.appendingPathComponent(name))
                return (name, try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any]))
            }
    }

    func testValidSinkRequestsDecode() throws {
        let valid = try messages(in: fixtures).filter { ($0.1["method"] as? String)?.hasPrefix("sink.") == true && $0.1["id"] != nil }
        XCTAssertGreaterThanOrEqual(valid.count, 4)
        for (name, msg) in valid {
            XCTAssertNoThrow(try SinkCommand(method: msg["method"] as! String, params: msg["params"] as? [String: Any]), name)
        }
        let open = try SinkCommand(method: "sink.open", params: ["stream_id": "s", "sample_rate": 24000, "channels": 1])
        XCTAssertEqual(open, .open(streamId: "s", sampleRate: 24000))
    }

    func testInvalidSinkRequestsAreRejected() throws {
        let invalid = try messages(in: fixtures.appendingPathComponent("invalid")).filter { $0.1["id"] != nil }
        XCTAssertGreaterThanOrEqual(invalid.count, 2)
        for (name, msg) in invalid {
            XCTAssertThrowsError(try SinkCommand(method: msg["method"] as! String, params: msg["params"] as? [String: Any]), name)
        }
    }
}
