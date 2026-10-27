import AppKit
import Combine
import MediaPlayer

/// The app face of the helper (M7): menu bar item, floating player, Now Playing and media keys.
/// Main thread only. Fed by the helper client; sends commands back through `store.send`.
@MainActor
final class PlayerController: NSObject, NSMenuDelegate {
    let store = PlayerStore()
    private lazy var panel = PlayerPanel(store: store)
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    private var bag: Set<AnyCancellable> = []
    private var hideWork: DispatchWorkItem?
    /// The panel showed itself for this item; a manual close keeps it hidden until the next item.
    private var autoShownFor: String?
    private var closedFor: String?

    /// Asks the client for an item's script, or for the inbox. Set by the helper client.
    var fetchItem: (String) -> Void = { _ in }
    var fetchInbox: () -> Void = {}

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
        store.$playback
            .removeDuplicates()
            .sink { [weak self] pb in self?.playbackChanged(pb) }
            .store(in: &bag)
        setUpRemoteCommands()
    }

    // MARK: events

    func connectionChanged(_ up: Bool) {
        store.connected = up
        updateIcon()
    }

    private var lastItem: String?
    private var lastLatest: String?

    private func playbackChanged(_ pb: PlaybackInfo) {
        updateIcon()
        updateNowPlaying()
        if let id = store.shownItemId, id != store.item?.id, id != lastItem {
            lastItem = id
            fetchItem(id)
        }
        if pb.latestItemId != lastLatest {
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
        if panel.isVisible { panel.dismiss() } else { closedFor = nil; panel.present() }
    }

    // MARK: menu bar

    private func updateIcon() {
        let symbol = !store.connected ? "waveform.slash" : store.playback.isActive ? "waveform.circle.fill" : "waveform"
        statusItem.button?.image = NSImage(systemSymbolName: symbol, accessibilityDescription: "VoDCA")
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        if !store.connected {
            menu.addItem(disabled("Daemon not running: vodca daemon start"))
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
        c.skipForwardCommand.preferredIntervals = [NSNumber(value: store.skipSeconds)]
        c.skipBackwardCommand.preferredIntervals = [NSNumber(value: store.skipSeconds)]
        c.skipForwardCommand.addTarget { [weak self] _ in self?.store.forward(); return .success }
        c.skipBackwardCommand.addTarget { [weak self] _ in self?.store.back(); return .success }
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
