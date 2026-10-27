import SwiftUI
import XCTest
@testable import vodca_helper

/// Renders the player offscreen with a sample transcript mid-sentence. Writes a PNG when
/// VODCA_RENDER_DIR is set, for a look at layout and highlight without a screen capture.
@MainActor
final class PlayerRenderTests: XCTestCase {
    func testPlayerRendersWithTheSpokenWordHighlighted() throws {
        let store = PlayerStore()
        let text = "I moved the parser into its own module and added two tests. Next I would wire this into the daemon."
        let seg = Segment(index: 0, text: text, srcStart: 0, srcEnd: text.unicodeScalars.count,
                          spans: [Span(textStart: 0, srcStart: 0, length: text.unicodeScalars.count)])
        let seg2 = Segment(index: 1, text: "Then ship it tonight.", srcStart: 200, srcEnd: 221,
                           spans: [Span(textStart: 0, srcStart: 200, length: 21)])
        store.item = PlayerItem(id: "01A", agent: "claude-code", kind: "reply", receivedAt: ISO8601DateFormatter().string(from: Date().addingTimeInterval(-120)), segments: [seg, seg2])
        store.playback = PlaybackInfo(status: "playing", itemId: "01A", segment: 0,
                                      offsetCp: Array(text.unicodeScalars).count - 18, rate: 1.25, queue: ["01B"])
        XCTAssertEqual(store.currentTextCp, Array(text.unicodeScalars).count - 18)
        XCTAssertGreaterThan(store.progress, 0.5)
        let renderer = ImageRenderer(content: PlayerView(store: store, close: {}).environment(\.colorScheme, .dark))
        renderer.scale = 2
        let image = try XCTUnwrap(renderer.nsImage)
        XCTAssertEqual(image.size.width, 380, accuracy: 1)
        try write(image, "player.png")
        // Scroll views do not render offscreen; the transcript paragraphs on their own do.
        let cp = store.currentTextCp
        let transcript = VStack(alignment: .leading, spacing: 10) {
            SegmentText(segment: seg, cp: cp)
            SegmentText(segment: seg2, cp: nil)
        }
        .padding(12).frame(width: 380).background(Color(white: 0.18)).environment(\.colorScheme, .dark)
        let t = ImageRenderer(content: transcript)
        t.scale = 2
        try write(try XCTUnwrap(t.nsImage), "transcript.png")
    }

    private func write(_ image: NSImage, _ name: String) throws {
        guard let dir = ProcessInfo.processInfo.environment["VODCA_RENDER_DIR"],
              let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let png = rep.representation(using: .png, properties: [:]) else { return }
        try png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(name))
    }

    func testPanelNeverTakesFocus() {
        let panel = PlayerPanel(store: PlayerStore())
        XCTAssertFalse(panel.canBecomeKey)
        XCTAssertFalse(panel.canBecomeMain)
        XCTAssertTrue(panel.styleMask.contains(.nonactivatingPanel))
        XCTAssertTrue(panel.collectionBehavior.contains(.canJoinAllSpaces))
    }
}
