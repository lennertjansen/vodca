import AppKit
import MediaPlayer

/// The app face of the helper (M7): menu bar item, floating player, Now Playing and media keys.
/// Main thread only. Fed by the helper client; sends commands back through `store.send`.
@MainActor
final class PlayerController: NSObject, NSMenuDelegate {
    let store = PlayerStore()
    private lazy var panel = PlayerPanel(store: store)
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private var hideWork: DispatchWorkItem?
    /// The panel showed itself for this item; a manual close keeps it hidden until the next item.
    private var autoShownFor: String?
    private var closedFor: String?

    /// Asks the client for an item's script, or for the inbox. Set by the helper client.
    var fetchItem: (String) -> Void = { _ in }
    var fetchInbox: () -> Void = {}
    /// Set while the app was started by a person and is not set up: first in the menu, with a way
    /// to quit. Under launchd it stays nil and the menu is what it always was.
    var setupItem: (title: String, run: () -> Void)?

    override init() {
        super.init()
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
        statusItem.button?.toolTip = "VoDCA"
        panel.onDismiss = { [weak self] in
            guard let self else { return }
            self.closedFor = self.store.playback.itemId
        }
        updateIcon()
        // After the store has applied a state, never before: reactions read one snapshot (review 11).
        store.onApply = { [weak self] in self?.update() }
        setUpRemoteCommands()
    }

    // MARK: events

    func connectionChanged(_ up: Bool) {
        store.connected = up
        // Nothing in flight survives a connection; a reconnect refetches what is shown (review 11).
        requestedItem = nil
        lastLatest = nil
        if up { update() } else { updateIcon() }
    }

    /// The transcript for an item arrived. Ignored unless it is still the one to show.
    func itemLoaded(_ item: PlayerItem) {
        if requestedItem == item.id { requestedItem = nil }
        guard item.id == store.shownItemId else { return }
        retries[item.id] = nil
        store.item = item
        updateNowPlaying()
    }

    /// The transcript request failed or was lost: try again a few times, backing off.
    func itemFetchFailed(_ id: String) {
        if requestedItem == id { requestedItem = nil }
        let n = (retries[id] ?? 0) + 1
        retries[id] = n
        guard n <= 3 else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(1 << (n - 1))) { [weak self] in
            guard let self, self.store.connected else { return }
            self.ensureItem()
        }
    }

    /// The id asked for and not answered yet; at most one at a time.
    private var requestedItem: String?
    private var retries: [String: Int] = [:]
    private var lastLatest: String?

    private func ensureItem() {
        guard store.connected, let id = store.shownItemId, store.item?.id != id, requestedItem != id else { return }
        requestedItem = id
        fetchItem(id)
    }

    /// Everything that follows from the state the store holds right now.
    private func update() {
        let pb = store.playback
        updateIcon()
        updateNowPlaying()
        ensureItem()
        if store.connected, pb.latestItemId != lastLatest {
            lastLatest = pb.latestItemId
            fetchInbox()
        }
        guard store.show == "auto" else { return }
        if pb.isActive, let id = pb.itemId, closedFor != id {
            hideWork?.cancel()
            autoShownFor = id
            panel.present()
        } else if !pb.isActive, !pb.isPaused, autoShownFor != nil {
            scheduleHide()
        }
    }

    /// After playback ends, the auto-shown panel goes away unless the pointer is on it.
    private func scheduleHide() {
        hideWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.store.playback.isActive, !self.store.playback.isPaused else { return }
            if NSMouseInRect(NSEvent.mouseLocation, self.panel.frame, false) { self.scheduleHide(); return }
            self.autoShownFor = nil
            self.panel.dismiss()
            self.closedFor = nil
        }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: work)
    }

    func togglePanel() {
        if panel.isVisible { panel.userClosed() } else { closedFor = nil; panel.present() }
    }

    // MARK: menu bar

    private func updateIcon() {
        let symbol = !store.connected ? "waveform.slash" : store.playback.isActive ? "waveform.circle.fill" : "waveform"
        statusItem.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: "VoDCA")
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        if let setupItem {
            menu.addItem(action(setupItem.title, #selector(runSetupItem), key: ""))
            menu.addItem(.separator())
        }
        defer {
            if setupItem != nil {
                menu.addItem(.separator())
                let quit = NSMenuItem(title: "Quit VoDCA", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
                quit.target = NSApp
                menu.addItem(quit)
            }
        }
        if !store.connected {
            // Before setup there is no daemon to start, and no `vodca` on PATH to start it with.
            menu.addItem(disabled(setupItem == nil ? "Daemon not running: vodca daemon start" : "Not set up yet"))
        } else {
            let pb = store.playback
            if let item = store.item, pb.itemId == item.id {
                menu.addItem(disabled("\(AgentLabel.name(item.agent)) · \(pb.status)"))
            }
            menu.addItem(action(pb.isActive ? "Pause" : "Play", #selector(toggle), key: " "))
            menu.addItem(action("Stop", #selector(stop), key: "."))
            menu.addItem(action(panel.isVisible ? "Hide Player" : "Show Player", #selector(togglePanelAction), key: "p"))
            if !store.inbox.isEmpty {
                menu.addItem(.separator())
                menu.addItem(disabled("Recent"))
                for e in store.inbox.prefix(6) {
                    let title = "\(AgentLabel.name(e.agent)): \(e.preview.prefix(48))"
                    let mi = action(title, #selector(playEntry(_:)), key: "")
                    mi.representedObject = e.id
                    menu.addItem(mi)
                }
            }
        }
    }

    private func action(_ title: String, _ sel: Selector, key: String) -> NSMenuItem {
        let mi = NSMenuItem(title: title, action: sel, keyEquivalent: key)
        mi.target = self
        return mi
    }

    private func disabled(_ title: String) -> NSMenuItem {
        let mi = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        mi.isEnabled = false
        return mi
    }

    @objc private func runSetupItem() { setupItem?.run() }
    @objc private func toggle() { store.toggle() }
    @objc private func stop() { store.stop() }
    @objc private func togglePanelAction() { togglePanel() }
    @objc private func playEntry(_ sender: NSMenuItem) {
        if let id = sender.representedObject as? String { store.play(item: id) }
    }

    // MARK: Now Playing and media keys

    private func setUpRemoteCommands() {
        let c = MPRemoteCommandCenter.shared()
        c.togglePlayPauseCommand.addTarget { [weak self] _ in self?.store.toggle(); return .success }
        c.playCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            if !self.store.playback.isActive { self.store.toggle() }
            return .success
        }
        c.pauseCommand.addTarget { [weak self] _ in
            guard let self else { return .commandFailed }
            if self.store.playback.isActive { self.store.toggle() }
            return .success
        }
        c.stopCommand.addTarget { [weak self] _ in self?.store.stop(); return .success }
        updateSkipIntervals()
        c.skipForwardCommand.addTarget { [weak self] _ in self?.store.forward(); return .success }
        c.skipBackwardCommand.addTarget { [weak self] _ in self?.store.back(); return .success }
    }

    func updateSkipIntervals() {
        let c = MPRemoteCommandCenter.shared()
        let interval = [NSNumber(value: store.skipSeconds)]
        c.skipForwardCommand.preferredIntervals = interval
        c.skipBackwardCommand.preferredIntervals = interval
    }

    private func updateNowPlaying() {
        let center = MPNowPlayingInfoCenter.default()
        let pb = store.playback
        guard pb.itemId != nil, pb.isActive || pb.isPaused, let item = store.item, item.id == pb.itemId else {
            center.nowPlayingInfo = nil
            center.playbackState = .stopped
            return
        }
        let first = item.segments.first?.text ?? ""
        center.nowPlayingInfo = [
            MPMediaItemPropertyTitle: String(first.prefix(80)),
            MPMediaItemPropertyArtist: AgentLabel.name(item.agent),
            MPMediaItemPropertyAlbumTitle: "VoDCA",
            MPNowPlayingInfoPropertyPlaybackRate: pb.isActive ? pb.rate : 0,
            MPNowPlayingInfoPropertyPlaybackProgress: store.progress,
        ]
        center.playbackState = pb.isActive ? .playing : .paused
    }
}
