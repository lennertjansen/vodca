import XCTest
@testable import vodca_helper

final class PathsTests: XCTestCase {
    func testVodcaHomeOverrides() {
        XCTAssertEqual(Paths.resolve(env: ["VODCA_HOME": "/tmp/x"]).socket, "/tmp/x/vodcad.sock")
    }

    func testLongVodcaHomeFallsBackToTempDir() {
        let long = "/" + String(repeating: "a", count: 110)
        let p = Paths.resolve(env: ["VODCA_HOME": long])
        XCTAssertTrue(p.socket.hasPrefix(NSTemporaryDirectory()))
        XCTAssertLessThanOrEqual(p.socket.utf8.count, 103)
    }

    func testDefaultUnderApplicationSupport() {
        let p = Paths.resolve(env: [:])
        XCTAssertTrue(p.socket.hasSuffix("/Library/Application Support/vodca/vodcad.sock") || p.socket.hasPrefix(NSTemporaryDirectory()))
    }

    func testRequestBeforeOpenFailsImmediately() {
        let q = DispatchQueue(label: "test.jsonrpc")
        let conn = JsonRpcConnection(socketPath: "/tmp/nonexistent-vodca-test.sock", queue: q)
        let exp = expectation(description: "request fails when not open")
        conn.request("status") { r in
            if case .failure = r { exp.fulfill() }
        }
        wait(for: [exp], timeout: 1)
    }
}
