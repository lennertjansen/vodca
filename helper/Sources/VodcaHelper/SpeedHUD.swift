import AppKit

/// A small transient overlay, like the system volume HUD: never takes focus, ignores the mouse,
/// shows on every Space, fades after a moment. Main thread only.
final class SpeedHUD {
    static let shared = SpeedHUD()

    private let panel: NSPanel
    private let label: NSTextField
    private var hideWork: DispatchWorkItem?
    /// Bumped on every show; a fade from an older show never hides a newer one.
    private(set) var generation = 0

    static func format(_ rate: Double) -> String {
        let s = String(format: "%.2f", rate)
            .replacingOccurrences(of: #"0+$"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\.$"#, with: "", options: .regularExpression)
        return "\(s)x"
    }

    private init() {
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 140, height: 64),
                        styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        panel.level = .statusBar
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.ignoresMouseEvents = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]

        // A light tint, not a blur: what is behind the overlay stays readable.
        let effect = NSView(frame: panel.contentView?.bounds ?? .zero)
        effect.wantsLayer = true
        effect.layer?.backgroundColor = NSColor.black.withAlphaComponent(0.32).cgColor
        effect.layer?.cornerRadius = 14
        effect.autoresizingMask = [.width, .height]

        label = NSTextField(labelWithString: "")
        label.font = .monospacedDigitSystemFont(ofSize: 28, weight: .semibold)
        label.alignment = .center
        label.textColor = .white
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.6)
        shadow.shadowBlurRadius = 3
        label.shadow = shadow
        label.translatesAutoresizingMaskIntoConstraints = false
        effect.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: effect.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: effect.centerYAnchor),
        ])
        panel.contentView = effect
    }

    var isVisible: Bool { panel.isVisible && panel.alphaValue > 0.5 }

    func show(_ text: String) {
        label.stringValue = text
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let f = screen?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: f.midX - panel.frame.width / 2, y: f.minY + f.height * 0.14))
        }
        hideWork?.cancel()
        generation += 1
        let gen = generation
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = 0
            panel.animator().alphaValue = 1
        }
        panel.alphaValue = 1
        panel.orderFrontRegardless()
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.generation == gen else { return }
            NSAnimationContext.runAnimationGroup({ ctx in
                ctx.duration = 0.25
                self.panel.animator().alphaValue = 0
            }, completionHandler: { [weak self] in
                guard let self, self.generation == gen else { return }
                self.panel.orderOut(nil)
            })
        }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: work)
    }
}
