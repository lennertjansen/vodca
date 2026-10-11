import XCTest
@testable import vodca_helper

final class PathsTests: XCTestCase {
    func testVodcaHomeOverrides() {
        XCTAssertEqual(Paths.resolve(env: ["VODCA_HOME": "/tmp/x"]).socket, "/tmp/x/vodcad.sock")
    }

    func testDefaultUnderApplicationSupport() {
        let p = Paths.resolve(env: [:])
        XCTAssertTrue(p.socket.hasSuffix("/Library/Application Support/vodca/vodcad.sock") || p.socket.hasPrefix(NSTemporaryDirectory()))
    }
}
