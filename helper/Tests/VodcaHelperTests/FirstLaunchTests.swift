import XCTest
@testable import vodca_helper

final class FirstLaunchTests: XCTestCase {
    private let app = "/Applications/VoDCA.app"
    private let home = "/Users/me"
    private let plist = "/Users/me/Library/LaunchAgents/dev.vodca.helper.plist"

    private func state(
        env: [String: String] = [:],
        bundle: String? = nil,
        files: Set<String> = [],
        cli: Bool = true
    ) -> FirstLaunch.State {
        FirstLaunch.state(
            env: env,
            bundlePath: bundle ?? app,
            home: home,
            exists: { files.contains($0) },
            isExecutable: { cli && $0.hasSuffix("/Contents/MacOS/vodca") }
        )
    }

    func testUnderLaunchdNothingChanges() {
        XCTAssertEqual(state(env: ["VODCA_MANAGED": "1"]), .managed)
        XCTAssertEqual(state(env: ["VODCA_MANAGED": "1"], files: [plist]), .managed, "launchd's own instance never leaves")
        let translocated = "/private/var/folders/ab/T/AppTranslocation/0B1F/d/VoDCA.app"
        XCTAssertEqual(state(env: ["VODCA_MANAGED": "1"], bundle: translocated), .managed)
        XCTAssertNil(FirstLaunch.offer(for: .managed))
    }

    func testDevelopmentRunsBehaveAsBefore() {
        XCTAssertEqual(state(env: ["VODCA_HOME": "/tmp/vodca"], files: [plist]), .managed, "a data root of its own")
        XCTAssertEqual(state(bundle: "/code/vodca/helper/.build/debug", files: [plist]), .managed, "a bare binary")
        XCTAssertEqual(state(cli: false), .managed, "a bundle without the CLI has nothing to offer")
    }

    func testStartedByAPersonBeforeSetupOffersTheBundledCli() {
        XCTAssertEqual(state(), .needsSetup(cli: "/Applications/VoDCA.app/Contents/MacOS/vodca"))
        XCTAssertEqual(state(env: ["VODCA_MANAGED": "0", "VODCA_HOME": ""]), .needsSetup(cli: app + "/Contents/MacOS/vodca"))
        let elsewhere = "/Users/me/My Apps/VoDCA.app"
        XCTAssertEqual(state(bundle: elsewhere), .needsSetup(cli: elsewhere + "/Contents/MacOS/vodca"))
        let offer = FirstLaunch.offer(for: state())
        XCTAssertEqual(offer?.menuTitle, "Set Up VoDCA...")
        XCTAssertEqual(offer?.title, "VoDCA is not set up yet")
        XCTAssertEqual(offer?.buttons, ["Set Up", "Later"])
    }

    func testOnceSetUpACopyStartedByHandLeaves() {
        XCTAssertEqual(state(files: [plist]), .setUp)
        XCTAssertNil(FirstLaunch.offer(for: .setUp))
        XCTAssertEqual(FirstLaunch.helperPlist(home: home), plist)
    }

    func testATranslocatedCopyIsNeverOfferedSetup() {
        let bundle = "/private/var/folders/ab/cd/T/AppTranslocation/0B1F-22/d/VoDCA.app"
        XCTAssertEqual(state(bundle: bundle), .translocated)
        XCTAssertEqual(state(bundle: bundle, files: [plist]), .setUp, "set up from another copy: still leaves")
        let offer = FirstLaunch.offer(for: .translocated)
        XCTAssertEqual(offer?.buttons.first, "Quit")
        XCTAssertTrue(offer?.title.contains("Applications folder") == true)
        XCTAssertTrue(offer?.menuTitle.contains("Move VoDCA to Applications") == true)
        XCTAssertFalse(offer?.menuTitle.hasPrefix("Set Up") == true)
        XCTAssertFalse(FirstLaunch.isTranslocated("/Applications/VoDCA.app"))
        XCTAssertFalse(FirstLaunch.isTranslocated("/Users/me/AppTranslocation.app"))
    }
}

final class SetupCommandTests: XCTestCase {
    func testQuoting() {
        XCTAssertEqual(SetupCommand.shellQuote("/Applications/VoDCA.app/Contents/MacOS/vodca"), "'/Applications/VoDCA.app/Contents/MacOS/vodca'")
        XCTAssertEqual(SetupCommand.shellQuote("/My Apps/VoDCA.app"), "'/My Apps/VoDCA.app'")
        XCTAssertEqual(SetupCommand.shellQuote("/Lennert's Apps/a"), "'/Lennert'\\''s Apps/a'")
        XCTAssertEqual(SetupCommand.shellQuote("$(rm -rf ~) `x` \"y\" \\"), "'$(rm -rf ~) `x` \"y\" \\'")
        XCTAssertEqual(SetupCommand.shellQuote(""), "''")
    }

    func testTheScriptRunsSetupOfTheQuotedCli() {
        let s = SetupCommand.script(cli: "/Lennert's Apps/VoDCA.app/Contents/MacOS/vodca")
        XCTAssertTrue(s.hasPrefix("#!/bin/sh\n"))
        XCTAssertTrue(s.contains("\n'/Lennert'\\''s Apps/VoDCA.app/Contents/MacOS/vodca' setup\n"))
        XCTAssertTrue(s.hasSuffix("\n"))
    }

    /// A stand-in for the CLI at an awkward path: records what it was run with.
    private func fakeCli(in dir: URL, exit code: Int) throws -> (cli: URL, ran: URL) {
        let macos = dir.appendingPathComponent("Lennert's $HOME `apps`/Vo \"DCA\".app/Contents/MacOS")
        try FileManager.default.createDirectory(at: macos, withIntermediateDirectories: true)
        let cli = macos.appendingPathComponent("vodca")
        let ran = dir.appendingPathComponent("ran")
        let body = "#!/bin/sh\nprintf '%s\\n' \"$0\" \"$@\" > \(SetupCommand.shellQuote(ran.path))\nexit \(code)\n"
        try Data(body.utf8).write(to: cli)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: cli.path)
        return (cli, ran)
    }

    private func run(_ file: URL) throws -> (status: Int32, out: String) {
        let p = Process()
        // The file itself, the way Terminal runs it: the mode and the first line have to be right.
        p.executableURL = file
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        try p.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(decoding: data, as: UTF8.self))
    }

    private func tempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("vodca test's \(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func mode(_ path: String) throws -> Int? {
        (try FileManager.default.attributesOfItem(atPath: path)[.posixPermissions] as? NSNumber)?.intValue
    }

    func testTheWrittenFileIsPrivateAndRunsTheCliAtAPathWithSpacesAndQuotes() throws {
        let dir = try tempDir()
        defer { try? FileManager.default.removeItem(at: dir) }
        let (cli, ran) = try fakeCli(in: dir, exit: 0)

        let file = try SetupCommand.write(cli: cli.path, under: dir)
        let own = file.deletingLastPathComponent().path
        XCTAssertEqual(file.lastPathComponent, "Set Up VoDCA.command")
        XCTAssertEqual(try mode(file.path), 0o700)
        XCTAssertEqual(try mode(own), 0o700, "a directory of its own, mine only")
        XCTAssertNotEqual(own, dir.path)
        let second = try SetupCommand.write(cli: cli.path, under: dir)
        XCTAssertNotEqual(second.path, file.path, "a new directory every time")

        let r = try run(file)
        XCTAssertEqual(r.status, 0)
        XCTAssertEqual(try String(contentsOf: ran, encoding: .utf8), "\(cli.path)\nsetup\n")
        XCTAssertTrue(r.out.contains("VoDCA is set up"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: own), "it cleans up after itself")
    }

    func testAFailedSetupPrintsTheCommandToRunAgain() throws {
        let dir = try tempDir()
        defer { try? FileManager.default.removeItem(at: dir) }
        let (cli, ran) = try fakeCli(in: dir, exit: 1)
        let r = try run(try SetupCommand.write(cli: cli.path, under: dir))
        XCTAssertEqual(r.status, 1)
        XCTAssertFalse(r.out.contains("VoDCA is set up"))
        // The line it prints is itself a command a shell runs correctly.
        let line = try XCTUnwrap(r.out.split(separator: "\n").last.map(String.init))
        XCTAssertEqual(line, "  \(SetupCommand.shellQuote(cli.path)) setup")
        try FileManager.default.removeItem(at: ran)
        let again = Process()
        again.executableURL = URL(fileURLWithPath: "/bin/sh")
        again.arguments = ["-c", line]
        try again.run()
        again.waitUntilExit()
        XCTAssertEqual(try String(contentsOf: ran, encoding: .utf8), "\(cli.path)\nsetup\n")
    }
}
