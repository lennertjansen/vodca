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

/// The helper's side of restarting on an upgrade. It never decides alone: while connected it asks
/// the daemon, one question at a time. With no daemon there is nothing to interrupt, so it just goes.
final class HelperRetire {
    private let watch: BinaryWatch
    private var asking = false

    init(watch: BinaryWatch) {
        self.watch = watch
    }

    func tick(sinksOpen: Bool, connected: Bool, ask: (@escaping (Bool) -> Void) -> Void, exit: @escaping () -> Void) {
        guard !sinksOpen, !asking, watch.replaced else { return }
        guard connected else {
            exit()
            return
        }
        asking = true
        ask { [weak self] yes in
            self?.asking = false
            if yes { exit() }
        }
    }
}
