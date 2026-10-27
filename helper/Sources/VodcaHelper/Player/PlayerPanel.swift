import AppKit
import SwiftUI

/// A floating panel that never takes focus: it cannot become key or main, so typing stays in the
/// app you are in, and it does not activate VoDCA when clicked. Visible on every Space.
final class PlayerPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }

    init(store: PlayerStore) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 380, height: 330),
                   styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        level = .floating
        isFloatingPanel = true
        becomesKeyOnlyIfNeeded = true
        hidesOnDeactivate = false
        isMovableByWindowBackground = true
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        let host = FirstClickHostingView(rootView: PlayerView(store: store, close: { [weak self] in self?.userClosed() }))
        host.frame = NSRect(x: 0, y: 0, width: 380, height: 330)
        contentView = host
    }

    /// Told when the user closes it, so auto-show can wait for the next item.
    var onDismiss: (() -> Void)?

    /// What was asked for last. A fade that finishes after a newer request never overrules it (review 11).
    private(set) var wantVisible = false

    func present() {
        wantVisible = true
        if !isVisible {
            positionOnce()
            alphaValue = 0
            orderFrontRegardless()
        }
        NSAnimationContext.runAnimationGroup { $0.duration = 0.15; animator().alphaValue = 1 }
    }

    /// Hides it; the controller's own hide after playback ends.
    func dismiss() {
        wantVisible = false
        NSAnimationContext.runAnimationGroup({ $0.duration = 0.15; animator().alphaValue = 0 }) { [weak self] in
            guard let self, !self.wantVisible else { return }
            self.orderOut(nil)
        }
    }

    /// The close button: hides it and tells the controller the user asked.
    func userClosed() {
        onDismiss?()
        dismiss()
    }

    private var placed = false

    /// Bottom right of the screen with the mouse, the first time; after that wherever it was dragged.
    private func positionOnce() {
        guard !placed else { return }
        placed = true
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        guard let area = screen?.visibleFrame else { return }
        setFrameOrigin(NSPoint(x: area.maxX - frame.width - 20, y: area.minY + 20))
    }
}

/// Clicks act on the first click even though the panel is never key.
final class FirstClickHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}
