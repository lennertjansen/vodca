import Foundation
import SwiftUI

/// Everything the player UI shows, on the main thread. Commands go out through `send`, which the
/// helper client runs on its own queue; the store never changes playback state itself, it waits
/// for the daemon's `state` and `position` notifications (spec 03: the daemon owns state).
@MainActor
final class PlayerStore: ObservableObject {
    @Published var connected = false
    @Published var playback = PlaybackInfo()
    @Published var item: PlayerItem?
    @Published var inbox: [InboxEntry] = []
    @Published var showingInbox = false
    @Published var show = "auto"
    @Published var rateSteps: [Double] = [1, 1.1, 1.25, 1.4]
    @Published var skipSeconds = 10.0

    /// Sends an RPC to the daemon. Set by the helper client.
    var send: (_ method: String, _ params: [String: Any]?) -> Void = { _, _ in }

    /// Called after every applied daemon state, so reactions read the new value (review 11).
    var onApply: () -> Void = {}

    /// The item the transcript shows and the play button plays: the playback item while it is
    /// playing, starting, paused or failed, else the latest reply (review 11).
    var shownItemId: String? {
        let live = ["playing", "loading", "paused", "error"].contains(playback.status)
        if live, let id = playback.itemId { return id }
        return playback.latestItemId ?? playback.itemId
    }

    /// Code point of the current segment's text that is being spoken, or nil if this item is not playing.
    var currentTextCp: Int? {
        guard let item, item.id == playback.itemId, playback.segment < item.segments.count else { return nil }
        return Transcript.renderedOf(item.segments[playback.segment].spans, playback.offsetCp)
    }

    /// 0...1 through the item, by spoken characters.
    var progress: Double {
        guard let item, item.id == playback.itemId else { return 0 }
        let lengths = item.segments.map { $0.text.unicodeScalars.count }
        let total = lengths.reduce(0, +)
        guard total > 0 else { return 0 }
        let before = lengths.prefix(playback.segment).reduce(0, +)
        return min(1, Double(before + (currentTextCp ?? 0)) / Double(total))
    }

    // MARK: daemon events (called on main)

    func apply(state: [String: Any]) {
        playback = Wire.playback(state: state)
        onApply()
    }

    func apply(position p: [String: Any]) {
        guard let id = p["item_id"] as? String, id == playback.itemId else { return }
        if let seg = Wire.int(p["segment"]) { playback.segment = seg }
        if let off = Wire.int(p["offset_cp"]) { playback.offsetCp = off }
        if let rate = Wire.double(p["rate"]) { playback.rate = rate }
    }

    // MARK: actions

    func toggle() {
        if playback.isActive || playback.isPaused { send("toggle", nil) }
        else if let id = shownItemId { send("play", ["item": id]) }
    }

    func stop() { send("stop", nil) }
    func back() { send("seek", ["by_seconds": -skipSeconds]) }
    func forward() { send("seek", ["by_seconds": skipSeconds]) }
    func setRate(_ value: Double) { send("rate", ["value": value]) }

    /// Play the shown item from a paragraph (segment) the user picked.
    func play(segment: Int) {
        guard let id = item?.id else { return }
        if id == playback.itemId, playback.isActive || playback.isPaused { send("seek", ["segment": segment]) }
        else { send("play", ["item": id, "segment": segment]) }
    }

    func play(item id: String) {
        showingInbox = false
        send("play", ["item": id])
    }
}

enum AgentLabel {
    static func name(_ agent: String) -> String {
        switch agent {
        case "claude-code": return "Claude Code"
        case "codex": return "Codex"
        case "cursor": return "Cursor"
        case "opencode": return "OpenCode"
        case "selection": return "Selection"
        case "manual": return "Say"
        default: return agent
        }
    }

    static func age(_ iso: String, now: Date = Date()) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
        let r = RelativeDateTimeFormatter()
        r.unitsStyle = .short
        return r.localizedString(for: d, relativeTo: now)
    }

    static func rate(_ r: Double) -> String { SpeedHUD.format(r) }
}
