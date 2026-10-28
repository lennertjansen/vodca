import AppKit
import MediaPlayer
import XCTest
@testable import vodca_helper

/// Review 11 (PR #10) regressions, against the real controller, store and panel.
@MainActor
final class Review11Tests: XCTestCase {
    private func state(_ status: String, item: String?, latest: String?) -> [String: Any] {
        var pb: [String: Any] = ["status": status, "segment": 0, "offset_cp": 0, "rate": 1]
        if let item { pb["item_id"] = item }
        var s: [String: Any] = ["playback": pb, "queue": []]
        if let latest { s["latest_item_id"] = latest }
        return s
    }

    private func item(_ id: String) -> PlayerItem {
        PlayerItem(id: id, agent: "codex", kind: "reply", receivedAt: "2026-10-27T10:00:00Z",
                   segments: [Segment(index: 0, text: "Hi \(id).", srcStart: 0, srcEnd: 5,
                                      spans: [Span(textStart: 0, srcStart: 0, length: 5)])])
    }

    /// 1: every reaction reads the state just applied, not the one before it.
    func testReactionsUseTheStateJustApplied() {
        let c = PlayerController()
        var fetched: [String] = []
        c.fetchItem = { fetched.append($0) }
        c.connectionChanged(true)
        c.store.apply(state: state("idle", item: nil, latest: "A"))
        XCTAssertEqual(fetched, ["A"], "first idle state fetches the latest item")
        c.store.apply(state: state("idle", item: nil, latest: "B"))
        XCTAssertEqual(fetched, ["A", "B"], "a new silent capture fetches the new item")
        c.store.item = item("B")
        c.store.apply(state: state("playing", item: "B", latest: "B"))
        XCTAssertEqual(MPNowPlayingInfoCenter.default().playbackState, .playing)
        c.store.apply(state: state("paused", item: "B", latest: "B"))
        XCTAssertEqual(MPNowPlayingInfoCenter.default().playbackState, .paused)
        c.store.apply(state: state("idle", item: nil, latest: "B"))
        XCTAssertEqual(MPNowPlayingInfoCenter.default().playbackState, .stopped)
    }

    /// 2: after an item ends, the newer reply is the one shown and played.
    func testEndedItemGivesWayToTheLatestReply() {
        let store = PlayerStore()
        var sent: [(String, [String: Any]?)] = []
        store.send = { sent.append(($0, $1)) }
        store.apply(state: state("ended", item: "A", latest: "B"))
        XCTAssertEqual(store.shownItemId, "B")
        store.toggle()
        XCTAssertEqual(sent.last?.0, "play")
        XCTAssertEqual(sent.last?.1?["item"] as? String, "B")
        store.apply(state: state("paused", item: "A", latest: "B"))
        XCTAssertEqual(store.shownItemId, "A", "a paused item stays on screen")
    }

    /// 3: a failed or lost fetch is retried, and a reconnect refreshes item and inbox.
    func testFailedFetchIsRetriedAndReconnectRefreshes() {
        let c = PlayerController()
        var fetched: [String] = []
        var inbox = 0
        c.fetchItem = { fetched.append($0) }
        c.fetchInbox = { inbox += 1 }
        c.connectionChanged(true)
        c.store.apply(state: state("paused", item: "A", latest: "A"))
        XCTAssertEqual(fetched, ["A"])
        c.itemFetchFailed("A")
        c.connectionChanged(false)
        c.connectionChanged(true)
        c.store.apply(state: state("paused", item: "A", latest: "A"))
        XCTAssertEqual(fetched.filter { $0 == "A" }.count, 2, "fetched again after reconnect")
        XCTAssertGreaterThanOrEqual(inbox, 2, "inbox refreshed on reconnect")
        // A late answer for an item no longer shown is ignored.
        c.store.apply(state: state("playing", item: "C", latest: "C"))
        c.itemLoaded(item("A"))
        XCTAssertNotEqual(c.store.item?.id, "A")
        c.itemLoaded(item("C"))
        XCTAssertEqual(c.store.item?.id, "C")
    }

    /// 4: presenting while a dismissal fades out leaves the panel visible.
    func testPresentDuringDismissStaysVisible() {
        let panel = PlayerPanel(store: PlayerStore())
        panel.present()
        panel.dismiss()
        RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        panel.present()
        // Animations finish when they finish; slow CI runners take longer than a fixed sleep.
        settle(within: 3) { panel.alphaValue > 0.99 }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        XCTAssertTrue(panel.isVisible, "the older fade did not hide it")
        XCTAssertEqual(panel.alphaValue, 1, accuracy: 0.01)
        panel.dismiss()
        settle(within: 3) { !panel.isVisible }
        XCTAssertFalse(panel.isVisible)
    }

    /// Spins the main run loop until `done` or the deadline.
    private func settle(within seconds: TimeInterval, _ done: () -> Bool) {
        let deadline = Date().addingTimeInterval(seconds)
        while !done(), Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
    }

    /// 5: every skip interval gets an icon that exists, and help shows the real value.
    func testSkipIconsExistForAnyInterval() {
        for seconds in [5.0, 7, 7.5, 10, 15, 30, 45, 60] {
            for forward in [true, false] {
                let name = SkipControl.symbol(forward: forward, seconds: seconds)
                XCTAssertNotNil(NSImage(systemSymbolName: name, accessibilityDescription: nil), "\(name) for \(seconds)")
            }
        }
        XCTAssertEqual(SkipControl.symbol(forward: true, seconds: 10), "goforward.10")
        XCTAssertEqual(SkipControl.symbol(forward: true, seconds: 7), "goforward")
        XCTAssertEqual(SkipControl.help(forward: false, seconds: 7.5), "Back 7.5 s")
        XCTAssertEqual(SkipControl.help(forward: true, seconds: 10), "Forward 10 s")
    }
}
