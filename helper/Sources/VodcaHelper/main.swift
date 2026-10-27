import AppKit
import Foundation

let helperVersion = "0.0.0"

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "version":
    print("vodca-helper \(helperVersion)")
    exit(0)
case "run", nil:
    if ProcessInfo.processInfo.environment["VODCA_LOG"] == "debug" { Log.level = .debug }
    let paths = Paths.resolve()
    Log.info("helper starting", ["version": helperVersion, "socket": paths.socket, "pid": Int(getpid())])
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // M7: menu bar item, floating player, Now Playing. Created on the main thread before the run loop.
    let player = MainActor.assumeIsolated { PlayerController() }
    let client = HelperClient(paths: paths, version: helperVersion, player: player)
    client.bindPlayer()
    client.start()
    signal(SIGTERM) { _ in exit(0) }
    signal(SIGINT) { _ in exit(0) }
    app.run()
default:
    FileHandle.standardError.write("usage: vodca-helper run|version\n".data(using: .utf8)!)
    exit(2)
}
