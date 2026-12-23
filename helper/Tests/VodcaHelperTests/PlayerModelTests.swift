import XCTest
@testable import vodca_helper

final class PlayerModelTests: XCTestCase {
    private var fixture: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().appendingPathComponent("fixtures/player/mapping.json")
    }

    /// The daemon's mapping, pinned by fixtures/player/mapping.json (written by the TS renderer test).
    func testPositionMapsToTheSameTextOffsetAsTheDaemon() throws {
        let data = try Data(contentsOf: fixture)
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let segments = (obj["segments"] as? [[String: Any]] ?? []).compactMap(Wire.segment)
        let cases = try XCTUnwrap(obj["cases"] as? [[String: Any]])
        XCTAssertGreaterThan(cases.count, 20)
        for c in cases {
            let seg = try XCTUnwrap(segments.first { $0.index == Wire.int(c["segment"]) })
            let got = Transcript.renderedOf(seg.spans, Wire.int(c["offset_cp"]) ?? -1)
            XCTAssertEqual(got, Wire.int(c["text_cp"]), "segment \(seg.index) offset \(c["offset_cp"] ?? "?")")
        }
        // Emoji are one code point each, as in the daemon.
        XCTAssertEqual(segments.first?.scalars.count, "Done 🎉".unicodeScalars.count)
    }

    func testHighlightFindsSentenceAndWordInCodePoints() {
        let text = "Done 🎉. Next we ship it tonight."
        let at = Array(text.unicodeScalars).firstIndex(of: "s")!
        let h = Transcript.highlight(text, at: at)
        let scalars = Array(text.unicodeScalars)
        XCTAssertEqual(String(String.UnicodeScalarView(scalars[h.sentence])), "Next we ship it tonight.")
        XCTAssertEqual(h.word.map { String(String.UnicodeScalarView(scalars[$0])) }, "ship")
        let ns = Transcript.nsRange(text, h.word!)
        XCTAssertEqual((text as NSString).substring(with: ns), "ship")
        // Between words: sentence is still found, word is nil.
        let space = Array(text.unicodeScalars).firstIndex(of: " ")!
        let between = Transcript.highlight(text, at: space)
        XCTAssertNil(between.word)
        XCTAssertEqual(Transcript.highlight("", at: 0).sentence, 0..<0)
    }

    func testStateAndItemDecode() throws {
        let state: [String: Any] = [
            "playback": ["status": "playing", "item_id": "01A", "segment": 2, "offset_cp": 40, "rate": 1.25],
            "queue": ["01B", "01C"], "latest_item_id": "01C",
        ]
        let p = Wire.playback(state: state)
        XCTAssertEqual(p.itemId, "01A")
        XCTAssertEqual(p.segment, 2)
        XCTAssertEqual(p.rate, 1.25)
        XCTAssertEqual(p.queue, ["01B", "01C"])
        XCTAssertTrue(p.isActive)
        let item = try XCTUnwrap(Wire.item([
            "id": "01A", "agent": "codex", "kind": "reply", "received_at": "2026-10-27T10:00:00Z",
            "script": ["segments": [["index": 0, "text": "Hi.", "src_start": 0, "src_end": 3,
                                     "spans": [["text_start": 0, "src_start": 0, "length": 3]]]], "total_chars": 3],
        ]))
        XCTAssertEqual(item.segments.first?.spans.first, Span(textStart: 0, srcStart: 0, length: 3))
        XCTAssertNil(Wire.item(["id": "x"]), "no script, no item")
    }
}
