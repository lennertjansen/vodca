import Foundation

/// Mirrors spec 01: VODCA_HOME overrides everything, else the macOS defaults.
struct Paths {
    let socket: String

    static func resolve(env: [String: String] = ProcessInfo.processInfo.environment) -> Paths {
        if let home = env["VODCA_HOME"], !home.isEmpty {
            return Paths(socket: home + "/vodcad.sock")
        }
        let support = FileManager.default.homeDirectoryForCurrentUser.path + "/Library/Application Support/vodca"
        let preferred = support + "/vodcad.sock"
        if preferred.utf8.count <= 103 { return Paths(socket: preferred) }
        return Paths(socket: NSTemporaryDirectory() + "vodca-\(getuid()).sock")
    }
}
