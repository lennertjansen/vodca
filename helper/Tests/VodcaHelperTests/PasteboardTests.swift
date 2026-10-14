import AppKit
import XCTest
@testable import vodca_helper

final class PasteboardTests: XCTestCase {
    func testSnapshotRestoresEveryItemAndTypeAndMarksTransient() {
        let pb = NSPasteboard(name: NSPasteboard.Name("dev.vodca.test.\(UUID().uuidString)"))
        defer { pb.releaseGlobally() }
        pb.clearContents()
        let a = NSPasteboardItem()
        a.setString("plain text", forType: .string)
        a.setData(Data([1, 2, 3]), forType: NSPasteboard.PasteboardType("com.example.custom"))
        let b = NSPasteboardItem()
        b.setString("<b>second</b>", forType: .html)
        pb.writeObjects([a, b])

        let snap = PasteboardSnapshot.take(pb)
        pb.clearContents()
        pb.setString("selection the app copied", forType: .string)
        snap.restore(to: pb)

        let items = pb.pasteboardItems ?? []
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].string(forType: .string), "plain text")
        XCTAssertEqual(items[0].data(forType: NSPasteboard.PasteboardType("com.example.custom")), Data([1, 2, 3]))
        XCTAssertEqual(items[1].string(forType: .html), "<b>second</b>")
        XCTAssertTrue(items.allSatisfy { $0.types.contains(PasteboardSnapshot.transientType) })
    }

    func testEmptySnapshotLeavesPasteboardEmpty() {
        let pb = NSPasteboard(name: NSPasteboard.Name("dev.vodca.test.\(UUID().uuidString)"))
        defer { pb.releaseGlobally() }
        pb.clearContents()
        let snap = PasteboardSnapshot.take(pb)
        pb.setString("x", forType: .string)
        snap.restore(to: pb)
        XCTAssertEqual(pb.pasteboardItems?.count ?? 0, 0)
    }
}
