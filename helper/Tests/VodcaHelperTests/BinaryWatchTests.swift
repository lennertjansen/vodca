import XCTest
@testable import vodca_helper

final class BinaryWatchTests: XCTestCase {
    func testOnlyARealReplacementCounts() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("vodca-helper")
        try Data("old".utf8).write(to: file)
        let watch = BinaryWatch(path: file.path)
        XCTAssertFalse(watch.replaced, "unchanged")
        try FileManager.default.removeItem(at: file)
        XCTAssertFalse(watch.replaced, "absent mid-swap is not a change")
        let next = dir.appendingPathComponent("next")
        try Data("new build".utf8).write(to: next)
        try FileManager.default.moveItem(at: next, to: file)
        XCTAssertTrue(watch.replaced)
    }

    /// Review 15: an empty sink list is not enough, the daemon decides.
    func testHelperExitsOnlyWhenTheDaemonSaysYes() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let file = dir.appendingPathComponent("vodca-helper")
        try Data("old".utf8).write(to: file)
        let retire = HelperRetire(watch: BinaryWatch(path: file.path))
        var exits = 0
        var asks = 0
        var pending: ((Bool) -> Void)?
        func tick(sinksOpen: Bool = false, connected: Bool = true) {
            retire.tick(sinksOpen: sinksOpen, connected: connected, ask: { asks += 1; pending = $0 }, exit: { exits += 1 })
        }

        tick()
        XCTAssertEqual(asks, 0, "not replaced: nothing to ask")
        let next = dir.appendingPathComponent("next")
        try Data("new build".utf8).write(to: next)
        try FileManager.default.removeItem(at: file)
        try FileManager.default.moveItem(at: next, to: file)

        tick(sinksOpen: true)
        XCTAssertEqual(asks, 0, "an open stream: no need to ask")
        tick()
        XCTAssertEqual(asks, 1)
        tick()
        XCTAssertEqual(asks, 1, "one question at a time")
        pending?(false)
        XCTAssertEqual(exits, 0, "busy daemon, or one without the method: stays")
        tick()
        XCTAssertEqual(asks, 2, "asks again later")
        pending?(true)
        XCTAssertEqual(exits, 1)

        tick(connected: false)
        XCTAssertEqual(exits, 2, "no daemon, nothing to interrupt")
    }
}
