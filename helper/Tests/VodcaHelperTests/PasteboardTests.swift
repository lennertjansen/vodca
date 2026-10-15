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

final class CopyTransactionTests: XCTestCase {
    private func board() -> NSPasteboard { NSPasteboard(name: NSPasteboard.Name("dev.vodca.test.\(UUID().uuidString)")) }

    func testRestoresTheSnapshotAfterTheCopy() {
        let pb = board()
        defer { pb.releaseGlobally() }
        pb.clearContents()
        pb.setString("what I had copied", forType: .string)
        let done = expectation(description: "copied")
        Selection.copyViaPasteboard(pasteboard: pb, post: {
            pb.clearContents()
            pb.setString("the selection", forType: .string)
        }) { text in
            XCTAssertEqual(text, "the selection")
            done.fulfill()
        }
        wait(for: [done], timeout: 1)
        let restored = expectation(description: "restored")
        DispatchQueue.main.async { restored.fulfill() }
        wait(for: [restored], timeout: 1)
        XCTAssertEqual(pb.string(forType: .string), "what I had copied")
    }

    func testDoesNotOverwriteALaterCopy() {
        let pb = board()
        defer { pb.releaseGlobally() }
        pb.clearContents()
        pb.setString("old", forType: .string)
        let done = expectation(description: "copied")
        Selection.copyViaPasteboard(pasteboard: pb, post: {
            pb.clearContents()
            pb.setString("the selection", forType: .string)
        }) { _ in
            // The user copies something new before the restore runs.
            pb.clearContents()
            pb.setString("user's new copy", forType: .string)
            done.fulfill()
        }
        wait(for: [done], timeout: 1)
        let settled = expectation(description: "settled")
        DispatchQueue.main.async { settled.fulfill() }
        wait(for: [settled], timeout: 1)
        XCTAssertEqual(pb.string(forType: .string), "user's new copy")
    }
}

final class CopyOwnershipTests: XCTestCase {
    private func board() -> NSPasteboard { NSPasteboard(name: NSPasteboard.Name("dev.vodca.test.\(UUID().uuidString)")) }

    /// Review 07, 1: nothing selected, so the synthetic copy writes nothing; the user copies something
    /// during the wait. That copy must be neither spoken nor overwritten.
    func testEmptySelectionDoesNotStealAUserCopy() {
        let pb = board()
        defer { pb.releaseGlobally() }
        pb.clearContents()
        pb.setString("original clipboard", forType: .string)
        var userActed = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            userActed = true
            pb.clearContents()
            pb.setString("unrelated user copy", forType: .string)
        }
        let done = expectation(description: "done")
        var got: String? = "unset"
        Selection.copyViaPasteboard(pasteboard: pb, post: {}, userActed: { _ in userActed }) { text in
            got = text
            done.fulfill()
        }
        wait(for: [done], timeout: 2)
        XCTAssertNil(got, "an ambiguous write is not spoken")
        XCTAssertEqual(pb.string(forType: .string), "unrelated user copy", "and not overwritten")
    }

    /// Review 07, 3: a second capture while one is running must not start.
    func testOverlappingCapturesDoNotShareACopy() {
        let pb = board()
        defer { pb.releaseGlobally() }
        pb.clearContents()
        pb.setString("original", forType: .string)
        let a = expectation(description: "a")
        let b = expectation(description: "b")
        var first: String?
        var second: String? = "unset"
        Selection.copyViaPasteboard(pasteboard: pb, post: {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                pb.clearContents()
                pb.setString("selection A", forType: .string)
            }
        }, userActed: { _ in false }) { first = $0; a.fulfill() }
        Selection.copyViaPasteboard(pasteboard: pb, post: {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                pb.clearContents()
                pb.setString("selection B", forType: .string)
            }
        }, userActed: { _ in false }) { second = $0; b.fulfill() }
        wait(for: [a, b], timeout: 2)
        XCTAssertEqual(first, "selection A")
        XCTAssertNil(second, "the overlapping capture is refused")
    }
}
