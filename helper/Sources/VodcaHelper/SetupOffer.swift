import AppKit

/// The app started by a person before setup. It offers setup once at launch and from the menu, or
/// says to move the app first, and leaves as soon as the launch agent exists: launchd runs the app
/// from then on, and there are never two of them.
@MainActor
final class SetupOffer {
    private let state: FirstLaunch.State
    private let offer: FirstLaunch.Offer
    private let plist: String
    private var timer: Timer?
    private var presenting = false

    /// Nil for a state with nothing to offer.
    init?(state: FirstLaunch.State, home: String) {
        guard let offer = FirstLaunch.offer(for: state) else { return nil }
        self.state = state
        self.offer = offer
        plist = FirstLaunch.helperPlist(home: home)
    }

    func start(player: PlayerController) {
        player.setupItem = (offer.menuTitle, { [weak self] in self?.present() })
        let t = Timer(timeInterval: 1, repeats: true) { [plist] _ in
            guard FileManager.default.fileExists(atPath: plist) else { return }
            Log.info("set up, leaving the app to launchd")
            exit(0)
        }
        // Common modes: the check keeps running while the alert or the menu is open.
        RunLoop.main.add(t, forMode: .common)
        timer = t
        DispatchQueue.main.async { [weak self] in self?.present() }
    }

    private func present() {
        NSApp.activate(ignoringOtherApps: true)
        // The menu still works while the alert is up: one alert, not a stack of them.
        guard !presenting else { return }
        presenting = true
        defer { presenting = false }
        guard Self.alert(for: offer).runModal() == .alertFirstButtonReturn else { return }
        switch state {
        case .needsSetup(let cli): runSetup(cli: cli)
        case .translocated: exit(0)
        case .managed, .setUp: break
        }
    }

    /// No default button: the alert takes focus at launch, and a Return meant for another app must
    /// not start setup or quit. Escape is Later, which also holds the focus.
    static func alert(for offer: FirstLaunch.Offer) -> NSAlert {
        let alert = NSAlert()
        alert.messageText = offer.title
        alert.informativeText = offer.text
        for title in offer.buttons { alert.addButton(withTitle: title).keyEquivalent = "" }
        if let later = alert.buttons.last {
            later.keyEquivalent = "\u{1b}"
            alert.window.initialFirstResponder = later
        }
        return alert
    }

    private func runSetup(cli: String) {
        do {
            let file = try SetupCommand.write(cli: cli, under: FileManager.default.temporaryDirectory)
            Log.info("opening setup in Terminal", ["file": file.path])
            NSWorkspace.shared.open(file)
        } catch {
            Log.error("could not write the setup command", ["error": "\(error)"])
            let alert = NSAlert()
            alert.messageText = "Could not start setup"
            alert.informativeText = "Run this in Terminal instead:\n\(SetupCommand.shellQuote(cli)) setup"
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
        }
    }
}
