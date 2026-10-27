import SwiftUI

/// The floating mini-player: transcript with the spoken sentence and word highlighted, transport,
/// speed, and the inbox. Clicking a paragraph plays from there.
struct PlayerView: View {
    @ObservedObject var store: PlayerStore
    var close: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider().opacity(0.4)
            if store.showingInbox { inbox } else { transcript }
            Divider().opacity(0.4)
            ProgressBar(value: store.progress)
                .frame(height: 3)
            controls
        }
        .frame(width: 380, height: 330)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(.white.opacity(0.08)))
    }

    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: "waveform")
                .foregroundStyle(store.playback.isActive ? Color.accentColor : .secondary)
                .symbolEffect(.variableColor.iterative, isActive: store.playback.status == "playing")
            if let item = store.item {
                Text(AgentLabel.name(item.agent)).font(.headline)
                Text(AgentLabel.age(item.receivedAt)).font(.caption).foregroundStyle(.secondary)
            } else {
                Text("VoDCA").font(.headline)
            }
            Spacer()
            if !store.playback.queue.isEmpty {
                Text("\(store.playback.queue.count) queued").font(.caption).foregroundStyle(.secondary)
            }
            IconButton(symbol: store.showingInbox ? "text.alignleft" : "tray.full", help: store.showingInbox ? "Transcript" : "Inbox") {
                store.showingInbox.toggle()
            }
            IconButton(symbol: "xmark", help: "Hide") { close() }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
    }

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let item = store.item {
                        ForEach(item.segments, id: \.index) { seg in
                            SegmentText(segment: seg, cp: seg.index == store.playback.segment ? store.currentTextCp : nil)
                                .id(seg.index)
                                .contentShape(Rectangle())
                                .onTapGesture { store.play(segment: seg.index) }
                                .help("Play from here")
                        }
                    } else {
                        Text("Nothing captured yet. Replies from your agents show up here.")
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .onChange(of: store.playback.segment) { _, seg in
                withAnimation(.easeInOut(duration: 0.3)) { proxy.scrollTo(seg, anchor: .center) }
            }
        }
    }

    private var inbox: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 2) {
                ForEach(store.inbox) { e in
                    Button { store.play(item: e.id) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(AgentLabel.name(e.agent)).font(.caption.weight(.semibold))
                                Spacer()
                                Text(AgentLabel.age(e.receivedAt)).font(.caption2).foregroundStyle(.secondary)
                            }
                            Text(e.preview).font(.callout).lineLimit(2).foregroundStyle(.primary.opacity(0.85))
                        }
                        .padding(.vertical, 6)
                        .padding(.horizontal, 8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(e.id == store.playback.itemId ? Color.accentColor.opacity(0.15) : .clear,
                                    in: RoundedRectangle(cornerRadius: 6))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(8)
        }
    }

    private var controls: some View {
        HStack(spacing: 14) {
            IconButton(symbol: SkipControl.symbol(forward: false, seconds: store.skipSeconds),
                       help: SkipControl.help(forward: false, seconds: store.skipSeconds)) { store.back() }
            IconButton(symbol: store.playback.isActive ? "pause.fill" : "play.fill", help: "Play or pause", size: 22) { store.toggle() }
            IconButton(symbol: SkipControl.symbol(forward: true, seconds: store.skipSeconds),
                       help: SkipControl.help(forward: true, seconds: store.skipSeconds)) { store.forward() }
            IconButton(symbol: "stop.fill", help: "Stop") { store.stop() }
            Spacer()
            Menu {
                ForEach(store.rateSteps, id: \.self) { r in
                    Button(AgentLabel.rate(r)) { store.setRate(r) }
                }
            } label: {
                Text(AgentLabel.rate(store.playback.rate)).font(.callout.monospacedDigit())
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
            .help("Speed")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

/// Skip button icon and help for any `skip_seconds`: numbered symbols exist only for some
/// intervals, everything else gets the plain arrow (review 11).
enum SkipControl {
    static let numbered: Set<Int> = [5, 10, 15, 30, 45, 60]

    static func symbol(forward: Bool, seconds: Double) -> String {
        let base = forward ? "goforward" : "gobackward"
        let whole = Int(seconds)
        return Double(whole) == seconds && numbered.contains(whole) ? "\(base).\(whole)" : base
    }

    static func help(forward: Bool, seconds: Double) -> String {
        let n = seconds == seconds.rounded() ? String(Int(seconds)) : String(format: "%g", seconds)
        return "\(forward ? "Forward" : "Back") \(n) s"
    }
}

/// One segment, with the sentence and word at `cp` highlighted when it is the one being spoken.
struct SegmentText: View {
    let segment: Segment
    let cp: Int?

    var body: some View {
        Text(attributed)
            .font(.system(size: 13.5))
            .lineSpacing(3)
            .foregroundStyle(cp == nil ? Color.primary.opacity(0.55) : .primary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var attributed: AttributedString {
        var a = AttributedString(segment.text)
        guard let cp else { return a }
        let h = Transcript.highlight(segment.text, at: cp)
        if let r = Range(Transcript.nsRange(segment.text, h.sentence), in: a) {
            a[r].backgroundColor = Color.accentColor.opacity(0.16)
        }
        if let w = h.word, let r = Range(Transcript.nsRange(segment.text, w), in: a) {
            a[r].foregroundColor = Color.accentColor
            a[r].font = .system(size: 13.5, weight: .semibold)
        }
        return a
    }
}

struct ProgressBar: View {
    let value: Double

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Rectangle().fill(.primary.opacity(0.08))
                Rectangle().fill(Color.accentColor).frame(width: g.size.width * value)
                    .animation(.linear(duration: 0.2), value: value)
            }
        }
    }
}

struct IconButton: View {
    let symbol: String
    let help: String
    var size: CGFloat = 14
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: size, weight: .medium))
                .frame(width: size + 14, height: size + 14)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(help)
    }
}
