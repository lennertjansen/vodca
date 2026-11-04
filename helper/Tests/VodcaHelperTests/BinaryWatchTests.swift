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
}
