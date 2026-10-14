import Foundation

/// One JSON line per event on stderr. launchd redirects stderr to the log file.
enum Log {
    private static let queue = DispatchQueue(label: "dev.vodca.helper.log")
    private static let iso = ISO8601DateFormatter()
    static var level = Level.info

    enum Level: Int { case debug = 10, info = 20, warn = 30, error = 40 }

    static func debug(_ msg: String, _ fields: [String: Any] = [:]) { emit(.debug, msg, fields) }
    static func info(_ msg: String, _ fields: [String: Any] = [:]) { emit(.info, msg, fields) }
    static func warn(_ msg: String, _ fields: [String: Any] = [:]) { emit(.warn, msg, fields) }
    static func error(_ msg: String, _ fields: [String: Any] = [:]) { emit(.error, msg, fields) }

    private static func emit(_ lvl: Level, _ msg: String, _ fields: [String: Any]) {
        guard lvl.rawValue >= level.rawValue else { return }
        var obj: [String: Any] = ["ts": iso.string(from: Date()), "level": name(lvl), "msg": msg]
        for (k, v) in fields { obj[k] = v }
        guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
        queue.sync {
            FileHandle.standardError.write(data)
            FileHandle.standardError.write("\n".data(using: .utf8)!)
        }
    }

    private static func name(_ l: Level) -> String {
        switch l {
        case .debug: return "debug"
        case .info: return "info"
        case .warn: return "warn"
        case .error: return "error"
        }
    }
}
