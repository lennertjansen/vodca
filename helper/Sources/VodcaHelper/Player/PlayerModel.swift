import Foundation
import NaturalLanguage

/// A run of `length` code points copied verbatim from the item to a segment's text (spec 04).
struct Span: Equatable {
    let textStart: Int
    let srcStart: Int
    let length: Int
}

struct Segment: Equatable {
    let index: Int
    let text: String
    let srcStart: Int
    let srcEnd: Int
    let spans: [Span]

    /// The segment's text as code points (Unicode scalars), the unit every offset is counted in.
    var scalars: [Unicode.Scalar] { Array(text.unicodeScalars) }
}

struct PlayerItem: Equatable {
    let id: String
    let agent: String
    let kind: String
    let receivedAt: String
    let segments: [Segment]
}

struct InboxEntry: Equatable, Identifiable {
    let id: String
    let agent: String
    let kind: String
    let receivedAt: String
    let preview: String
}

/// What the daemon's `state` notification says about playback, reduced to what the player shows.
struct PlaybackInfo: Equatable {
    var status = "idle"
    var itemId: String?
    var segment = 0
    var offsetCp = 0
    var rate = 1.0
    var pausedReason: String?
    var queue: [String] = []
    var latestItemId: String?

    var isActive: Bool { status == "playing" || status == "loading" }
    var isPaused: Bool { status == "paused" || status == "error" }
}

enum Wire {
    static func int(_ v: Any?) -> Int? {
        if let i = v as? Int { return i }
        if let d = v as? Double { return Int(d) }
        if let n = v as? NSNumber { return n.intValue }
        return nil
    }

    static func double(_ v: Any?) -> Double? {
        if let d = v as? Double { return d }
        if let n = v as? NSNumber { return n.doubleValue }
        return nil
    }

    static func playback(state: [String: Any]) -> PlaybackInfo {
        var info = PlaybackInfo()
        let pb = state["playback"] as? [String: Any] ?? [:]
        info.status = pb["status"] as? String ?? "idle"
        info.itemId = pb["item_id"] as? String
        info.segment = int(pb["segment"]) ?? 0
        info.offsetCp = int(pb["offset_cp"]) ?? 0
        info.rate = double(pb["rate"]) ?? 1
        info.pausedReason = pb["paused_reason"] as? String
        info.queue = state["queue"] as? [String] ?? []
        info.latestItemId = state["latest_item_id"] as? String
        return info
    }

    static func item(_ v: Any?) -> PlayerItem? {
        guard let o = v as? [String: Any], let id = o["id"] as? String,
              let script = o["script"] as? [String: Any],
              let segs = script["segments"] as? [[String: Any]] else { return nil }
        return PlayerItem(
            id: id,
            agent: o["agent"] as? String ?? "",
            kind: o["kind"] as? String ?? "",
            receivedAt: o["received_at"] as? String ?? "",
            segments: segs.compactMap(segment)
        )
    }

    static func segment(_ o: [String: Any]) -> Segment? {
        guard let index = int(o["index"]), let text = o["text"] as? String else { return nil }
        let spans = (o["spans"] as? [[String: Any]] ?? []).compactMap { s -> Span? in
            guard let t = int(s["text_start"]), let src = int(s["src_start"]), let n = int(s["length"]) else { return nil }
            return Span(textStart: t, srcStart: src, length: n)
        }
        return Segment(index: index, text: text, srcStart: int(o["src_start"]) ?? 0, srcEnd: int(o["src_end"]) ?? 0, spans: spans)
    }

    static func inbox(_ v: Any?) -> [InboxEntry] {
        (v as? [[String: Any]] ?? []).compactMap { o in
            guard let id = o["id"] as? String else { return nil }
            return InboxEntry(id: id, agent: o["agent"] as? String ?? "", kind: o["kind"] as? String ?? "",
                              receivedAt: o["received_at"] as? String ?? "", preview: o["preview"] as? String ?? "")
        }
    }
}

enum Transcript {
    /// Segment code point for an item code point: the span reaching it, or the start of the next
    /// span after it. Same rule as the daemon's `renderedOf` (spec 04), pinned by a shared fixture.
    static func renderedOf(_ spans: [Span], _ src: Int) -> Int {
        for s in spans {
            if src < s.srcStart { return s.textStart }
            if src < s.srcStart + s.length { return s.textStart + (src - s.srcStart) }
        }
        guard let last = spans.last else { return 0 }
        return last.textStart + last.length
    }

    /// What to highlight in a segment at code point `cp`: the sentence and the word containing it,
    /// as code point ranges. The word is nil between words.
    static func highlight(_ text: String, at cp: Int) -> (sentence: Range<Int>, word: Range<Int>?) {
        let scalars = Array(text.unicodeScalars)
        let at = min(max(cp, 0), max(scalars.count - 1, 0))
        func ranges(_ unit: NLTokenUnit) -> [Range<Int>] {
            let tok = NLTokenizer(unit: unit)
            tok.string = text
            var out: [Range<Int>] = []
            tok.enumerateTokens(in: text.startIndex..<text.endIndex) { r, _ in
                let lo = text.unicodeScalars.distance(from: text.unicodeScalars.startIndex, to: r.lowerBound)
                let hi = text.unicodeScalars.distance(from: text.unicodeScalars.startIndex, to: r.upperBound)
                out.append(lo..<hi)
                return true
            }
            return out
        }
        let sentence = ranges(.sentence).first { $0.contains(at) } ?? 0..<scalars.count
        let word = ranges(.word).first { $0.contains(at) }
        return (sentence, word)
    }

    /// UTF-16 range for a code point range of `text`, for attributed strings.
    static func nsRange(_ text: String, _ r: Range<Int>) -> NSRange {
        let u = text.unicodeScalars
        let lo = u.index(u.startIndex, offsetBy: min(r.lowerBound, u.count))
        let hi = u.index(u.startIndex, offsetBy: min(r.upperBound, u.count))
        return NSRange(lo..<hi, in: text)
    }
}
