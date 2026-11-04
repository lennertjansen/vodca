import Foundation

/// Notices that an upgrade put a different file at this executable's path, like the daemon does:
/// `brew upgrade` replaces the app and its sandboxed steps cannot reach launchd.
struct BinaryWatch {
    let path: String
    private let original: String?

    init(path: String) {
        self.path = path
        original = BinaryWatch.identity(path)
    }

    /// Changes when a different file is at the path. Nil while absent (mid-swap).
    static func identity(_ path: String) -> String? {
        guard let a = try? FileManager.default.attributesOfItem(atPath: path) else { return nil }
        let inode = (a[.systemFileNumber] as? NSNumber)?.int64Value ?? 0
        let size = (a[.size] as? NSNumber)?.int64Value ?? 0
        let modified = (a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
        return "\(inode):\(size):\(modified)"
    }

    var replaced: Bool {
        guard let original, let now = BinaryWatch.identity(path) else { return false }
        return now != original
    }
}
