import Foundation

/// What the app is when it starts. Someone who dragged VoDCA.app to Applications has no `vodca` on
/// PATH and nothing set up: the app offers to run the CLI that ships inside it. No AppKit in here.
enum FirstLaunch {
    enum State: Equatable {
        /// Runs as always: under launchd, as a bare binary, or against a data root of its own.
        case managed
        /// Set up already, so launchd runs the app: a copy started by hand leaves.
        case setUp
        /// Started by a person, nothing set up: offer to run this CLI's setup.
        case needsSetup(cli: String)
        /// macOS runs this copy from a random read-only path: launch agents must never point there.
        case translocated
    }

    /// The launch agent `vodca setup` writes for the app.
    static func helperPlist(home: String) -> String {
        home + "/Library/LaunchAgents/dev.vodca.helper.plist"
    }

    /// The CLI that ships next to the app's executable.
    static func cliPath(bundlePath: String) -> String {
        bundlePath + "/Contents/MacOS/vodca"
    }

    /// App Translocation: an app opened from a download without being moved first.
    static func isTranslocated(_ path: String) -> Bool {
        path.contains("/AppTranslocation/")
    }

    static func state(
        env: [String: String],
        bundlePath: String,
        home: String,
        exists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) },
        isExecutable: (String) -> Bool = { FileManager.default.isExecutableFile(atPath: $0) }
    ) -> State {
        // launchd's instance, and anything I start by hand while developing, behave as before.
        if env["VODCA_MANAGED"] == "1" { return .managed }
        if let root = env["VODCA_HOME"], !root.isEmpty { return .managed }
        guard bundlePath.hasSuffix(".app") else { return .managed }
        if exists(helperPlist(home: home)) { return .setUp }
        if isTranslocated(bundlePath) { return .translocated }
        let cli = cliPath(bundlePath: bundlePath)
        // An app bundle built without the CLI has nothing to offer.
        return isExecutable(cli) ? .needsSetup(cli: cli) : .managed
    }

    /// What a person-started app that is not set up says: once at launch, and first in the menu.
    struct Offer: Equatable {
        let menuTitle: String
        let title: String
        let text: String
        /// The first button is the one that acts; the last one does nothing.
        let buttons: [String]
    }

    static func offer(for state: State) -> Offer? {
        switch state {
        case .managed, .setUp:
            return nil
        case .needsSetup:
            return Offer(
                menuTitle: "Set Up VoDCA...",
                title: "VoDCA is not set up yet",
                text: "Setup runs in Terminal. It asks for your ElevenLabs API key, starts VoDCA at login and hooks up your coding agents. You can also start it later from the menu bar icon.",
                buttons: ["Set Up", "Later"]
            )
        case .translocated:
            return Offer(
                menuTitle: "Move VoDCA to Applications to Set Up...",
                title: "Move VoDCA to the Applications folder first",
                text: "macOS is running this copy from a temporary location, so it cannot be set up yet. Quit, move VoDCA to the Applications folder, and open it from there.",
                buttons: ["Quit", "Later"]
            )
        }
    }
}

/// The file Terminal runs to set VoDCA up. Opening a .command file needs no Automation permission,
/// which telling Terminal what to do by Apple event would.
enum SetupCommand {
    static let fileName = "Set Up VoDCA.command"

    /// Single quotes around everything: nothing inside them means anything to the shell. A single
    /// quote itself closes them, is written escaped, and opens them again.
    static func shellQuote(_ s: String) -> String {
        "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'"
    }

    /// The script. It removes itself first: the shell has it open already, and nothing is left in
    /// the temporary directory.
    static func script(cli: String) -> String {
        let command = shellQuote(cli) + " setup"
        return """
        #!/bin/sh
        # Written by VoDCA.app to run setup in Terminal.
        rm -f "$0"
        rmdir "$(dirname "$0")" 2>/dev/null
        clear 2>/dev/null
        \(command)
        status=$?
        echo
        if [ "$status" -eq 0 ]; then
          echo "VoDCA is set up. You can close this window."
        else
          echo "Setup did not finish, see above. To run it again:"
          printf '  %s\\n' \(shellQuote(command))
        fi
        exit "$status"

        """
    }

    /// Writes the script into a new directory only I can enter, executable by me only, and returns
    /// where it is.
    static func write(cli: String, under parent: URL) throws -> URL {
        var template = Array(parent.appendingPathComponent("vodca-setup-XXXXXX").path.utf8CString)
        guard mkdtemp(&template) != nil else { throw posixError() }
        let file = URL(fileURLWithPath: String(cString: template)).appendingPathComponent(fileName)
        // Created with its final mode: never readable or writable by anyone else, not even briefly.
        let fd = open(file.path, O_WRONLY | O_CREAT | O_EXCL, 0o700)
        guard fd >= 0 else { throw posixError() }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        try handle.write(contentsOf: Data(script(cli: cli).utf8))
        // The umask may have taken bits away.
        guard fchmod(fd, 0o700) == 0 else { throw posixError() }
        try handle.close()
        return file
    }

    private static func posixError() -> NSError {
        NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
    }
}
