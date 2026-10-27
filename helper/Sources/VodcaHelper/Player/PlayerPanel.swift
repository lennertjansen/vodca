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
        let host = FirstClickHostingView(rootView: PlayerView(store: store, close: { [weak self] in self?.dismiss() }))
        host.frame = NSRect(x: 0, y: 0, width: 380, height: 330)
        contentView = host
    }

    /// Told when the user closes it, so auto-show can wait for the next item.
    var onDismiss: (() -> Void)?

    func present() {
        if !isVisible {
            positionOnce()
            alphaValue = 0
            orderFrontRegardless()
            NSAnimationContext.runAnimationGroup { $0.duration = 0.15; animator().alphaValue = 1 }
        }
    }

    func dismiss() {
        onDismiss?()
        NSAnimationContext.runAnimationGroup({ $0.duration = 0.15; animator().alphaValue = 0 }) { [weak self] in
            self?.orderOut(nil)
        }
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
