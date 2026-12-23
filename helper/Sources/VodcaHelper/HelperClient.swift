import AppKit
import Foundation

/// Connects to the daemon, registers as the sink, dispatches sink.* requests. Reconnects forever.
final class HelperClient {
    let paths: Paths
    let version: String
    let queue = DispatchQueue(label: "dev.vodca.helper.client")
    private var connection: JsonRpcConnection?
    private var sinks: [String: AudioSink] = [:]
    private var backoff: Double = 1
    private var hotkeys: Hotkeys?
    private var hotkeyStatus: [Hotkeys.Status] = []
    private var skipSeconds: Double = 10
    private var accessibility = false
    private var trustTimer: DispatchSourceTimer?
    private var upgradeTimer: DispatchSourceTimer?
    /// M7: the app face. Main actor; reached through `onMain`.
    private let player: PlayerController?

    init(paths: Paths, version: String, player: PlayerController? = nil) {
        self.paths = paths
        self.version = version
        self.player = player
    }

    private func onMain(_ body: @escaping @MainActor (PlayerController) -> Void) {
        guard let player else { return }
        Task { @MainActor in body(player) }
    }

    /// Hooks the player's commands and fetches to this connection's queue.
    func bindPlayer() {
        onMain { [weak self] p in
            p.store.send = { method, params in self?.send(method, params) }
            p.fetchItem = { id in self?.fetchItem(id) }
            p.fetchInbox = { self?.fetchInbox() }
        }
    }

    /// Answers go to the controller, which ignores them unless the item is still the one shown.
    /// A reply from a connection that has since closed counts as a failure (review 11).
    private func fetchItem(_ id: String) {
        queue.async { [weak self] in
            guard let self, let conn = self.connection else {
                self?.onMain { $0.itemFetchFailed(id) }
                return
            }
            conn.request("inbox.get", ["id": id]) { [weak self] r in
                guard let self else { return }
                if self.connection === conn, case .success(let v) = r, let item = Wire.item(v) {
                    self.onMain { $0.itemLoaded(item) }
                } else {
                    self.onMain { $0.itemFetchFailed(id) }
                }
            }
        }
    }

    private func fetchInbox() {
        queue.async { [weak self] in
            self?.connection?.request("inbox.list", ["limit": 30]) { r in
                guard case .success(let v) = r else { return }
                let entries = Wire.inbox(v)
                self?.onMain { $0.store.inbox = entries }
            }
        }
    }

    private func loadPlayerConfig(_ conn: JsonRpcConnection) {
        conn.request("player.config") { [weak self] r in
            guard case .success(let v) = r, let o = v as? [String: Any] else { return }
            let show = o["show"] as? String ?? "auto"
            let steps = (o["rate_steps"] as? [Any])?.compactMap(Wire.double) ?? [1]
            let skip = Wire.double(o["skip_seconds"]) ?? 10
            self?.onMain { p in
                p.store.show = show
                p.store.rateSteps = steps
                p.store.skipSeconds = skip
                p.updateSkipIntervals()
            }
        }
    }

    func start() {
        queue.async { self.connect() }
        startUpgradeWatch()
    }

    /// Under launchd (VODCA_MANAGED in the plist): once this executable has been replaced, ask the
    /// daemon, which decides inside its playback queue, and exit on yes; KeepAlive starts the new
    /// build. No open stream is not enough: the daemon may be between two streams (review 15).
    /// Run by hand, never.
    private func startUpgradeWatch() {
        let env = ProcessInfo.processInfo.environment
        guard env["VODCA_MANAGED"] == "1", let path = Bundle.main.executablePath else { return }
        let retire = HelperRetire(watch: BinaryWatch(path: path))
        let every = (Double(env["VODCA_UPGRADE_CHECK_MS"] ?? "") ?? 30_000) / 1000
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + every, repeating: every)
        t.setEventHandler { [weak self] in
            guard let self else { return }
            let conn = self.connection
            retire.tick(sinksOpen: !self.sinks.isEmpty, connected: conn?.isOpen == true, ask: { answer in
                conn?.request("upgrade.helper_may_exit") { r in
                    if case .success(let v) = r { answer((v as? [String: Any])?["ok"] as? Bool ?? false) }
                    // A daemon without this method, or an error: not a yes.
                    else { answer(false) }
                }
            }, exit: {
                Log.info("binary replaced, restarting on the new build")
                exit(0)
            })
        }
        t.resume()
        upgradeTimer = t
    }

    private func connect() {
        let conn = JsonRpcConnection(socketPath: paths.socket, queue: queue)
        connection = conn
        conn.onRequest = { [weak self] id, method, params in self?.handle(id: id, method: method, params: params) }
        conn.onNotification = { [weak self, weak conn] method, params in
            // Config reload in the daemon: chords, skip seconds and player settings may have changed.
            if method == "config.changed", let self, let conn {
                self.loadHotkeys(conn)
                self.loadPlayerConfig(conn)
            }
            if method == "state", let params { self?.onMain { $0.store.apply(state: params) } }
            if method == "position", let params { self?.onMain { $0.store.apply(position: params) } }
            // M6: a reply arrived while nothing plays and the agent's rule asks for a chime.
            if method == "chime" { DispatchQueue.main.async { NSSound(named: "Tink")?.play() } }
        }
        conn.onClose = { [weak self] in
            guard let self else { return }
            Log.info("daemon connection closed, retrying", ["in_s": self.backoff])
            self.dropAllSinks()
            self.connection = nil
            self.onMain { $0.connectionChanged(false) }
            self.queue.asyncAfter(deadline: .now() + self.backoff) { self.connect() }
            self.backoff = min(self.backoff * 2, 10)
        }
        conn.start { [weak self] in
            guard let self else { return }
            self.backoff = 1
            conn.request("hello", ["client": "helper", "version": self.version, "protocol": 1]) { result in
                switch result {
                case .failure(let e):
                    Log.error("hello rejected", ["code": e.code, "message": e.message])
                    conn.cancel()
                case .success:
                    conn.request("sink.register", ["formats": ["pcm_s16le"], "sample_rates": [24000]]) { r in
                        if case .failure(let e) = r { Log.error("sink.register failed", ["message": e.message]) }
                        else { Log.info("registered as sink", ["socket": self.paths.socket]) }
                    }
                    self.loadHotkeys(conn)
                    // M7: the player follows state and position, and shows the inbox.
                    self.loadPlayerConfig(conn)
                    conn.request("subscribe") { _ in }
                    conn.request("status") { r in
                        guard case .success(let v) = r, let state = v as? [String: Any] else { return }
                        self.onMain { p in
                            p.connectionChanged(true)
                            p.store.apply(state: state)
                        }
                    }
                }
            }
        }
    }

    private func handle(id: Any, method: String, params: [String: Any]?) {
        guard let conn = connection else { return }
        let command: SinkCommand
        do {
            command = try SinkCommand(method: method, params: params)
        } catch {
            conn.fail(id: id, code: method.hasPrefix("sink.") ? -32602 : -32601, message: "\(error)")
            return
        }
        let sid = command.streamId
        if case .open(_, let rate) = command {
            sinks[sid]?.close()
            let sink = AudioSink(streamId: sid, sampleRate: rate, queue: queue)
            sink.onPosition = { [weak conn] frame, rate in
                conn?.notify("sink.position", ["stream_id": sid, "frame": frame, "rate": Double(rate), "at": Int(Date().timeIntervalSince1970 * 1000)])
            }
            sink.onState = { [weak conn] state, reason, frame in
                var p: [String: Any] = ["stream_id": sid, "state": state.rawValue, "frame": frame]
                if let reason { p["reason"] = reason.rawValue }
                conn?.notify("sink.state", p)
            }
            sinks[sid] = sink
            conn.respond(id: id, result: ["ok": true])
            return
        }
        guard let sink = sinks[sid] else {
            conn.fail(id: id, code: -32602, message: "unknown stream \(sid)")
            return
        }
        switch command {
        case .open: break
        case .enqueue(_, let frame, let pcm): sink.enqueue(frame: frame, pcm: pcm)
        case .end: sink.end()
        case .flush: sink.flush()
        case .pause: sink.pause()
        case .resume: sink.resume()
        case .rate(_, let value):
            // The daemon refeeds from exactly this frame (spec 06).
            let frame = sink.setRate(value)
            conn.respond(id: id, result: ["ok": true, "frame": frame])
            return
        case .close:
            sink.close()
            sinks[sid] = nil
        }
        conn.respond(id: id, result: ["ok": true])
    }

    // MARK: hotkeys and selection

    private static let actionOrder = ["speak_selection", "read_latest", "toggle", "stop", "back", "forward", "faster", "slower"]

    /// Fetch chords from the daemon, register them on the main thread, report back.
    private func loadHotkeys(_ conn: JsonRpcConnection) {
        conn.request("hotkeys.get") { [weak self] result in
            guard let self else { return }
            guard case .success(let value) = result, let obj = value as? [String: Any],
                  let map = obj["hotkeys"] as? [String: String] else {
                Log.error("hotkeys.get failed")
                return
            }
            let skip = Wire.double(obj["skip_seconds"]) ?? 10
            let bindings = HelperClient.actionOrder.map { (action: $0, chord: map[$0] ?? "") }
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.skipSeconds = skip
                if self.hotkeys == nil {
                    self.hotkeys = Hotkeys { [weak self] action, pressed in
                        // Selection capture waits for the chord to come up: a copy sent while ⌃⌥⌘ are
                        // still held arrives as another chord (S4). Everything else acts on press.
                        if action == "speak_selection" ? !pressed : pressed { self?.pressed(action) }
                    }
                }
                let statuses = self.hotkeys?.register(bindings) ?? []
                for s in statuses where !s.ok { Log.warn("hotkey not registered", ["action": s.action, "chord": s.chord, "error": s.error ?? ""]) }
                // Never pop up the system Accessibility modal on connect or config reload: only
                // prompt when the user presses speak_selection (or runs vodca setup).
                let trusted = Selection.isTrusted(prompt: false)
                self.queue.async {
                    self.hotkeyStatus = statuses
                    self.accessibility = trusted
                    self.report()
                    if !trusted { self.watchTrust() }
                }
            }
        }
    }

    private func report() {
        let hk: [[String: Any]] = hotkeyStatus.map {
            ["action": $0.action, "chord": $0.chord, "ok": $0.ok, "error": $0.error as Any? ?? NSNull()]
        }
        connection?.request("helper.report", ["version": version, "accessibility": accessibility, "hotkeys": hk]) { r in
            if case .failure(let e) = r { Log.warn("helper.report failed", ["message": e.message]) }
        }
    }

    /// Accessibility can be granted while the helper runs. Re-check until it is, then report once.
    private func watchTrust() {
        guard trustTimer == nil else { return }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + 3, repeating: 3)
        t.setEventHandler { [weak self] in
            guard let self, Selection.isTrusted(prompt: false) else { return }
            self.accessibility = true
            self.trustTimer?.cancel()
            self.trustTimer = nil
            Log.info("accessibility granted")
            self.report()
        }
        t.resume()
        trustTimer = t
    }

    /// Main thread. Each action maps to one daemon RPC.
    private func pressed(_ action: String) {
        Log.debug("hotkey", ["action": action])
        switch action {
        case "speak_selection":
            guard Selection.isTrusted(prompt: false) else {
                Log.warn("speak_selection needs Accessibility; grant it in System Settings > Privacy & Security > Accessibility")
                _ = Selection.isTrusted(prompt: true)
                return
            }
            let t0 = Date()
            Selection.capture { [weak self] result in
                guard let self else { return }
                guard let result else {
                    Log.info("no selection", ["app": NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "?"])
                    return
                }
                Log.info("selection captured", [
                    "app": result.appBundleId ?? "?", "method": result.method,
                    "chars": result.text.count, "ms": Int(Date().timeIntervalSince(t0) * 1000),
                ])
                var source: [String: Any] = ["kind": "selection"]
                if let b = result.appBundleId { source["app_bundle_id"] = b }
                self.send("speak", ["text": result.text, "source": source])
            }
        case "toggle": send("toggle")
        case "read_latest": send("read_latest")
        case "stop": send("stop")
        case "back": send("seek", ["by_seconds": -skipSeconds])
        case "forward": send("seek", ["by_seconds": skipSeconds])
        case "faster": send("rate.step", ["direction": 1], onResult: Self.showRate)
        case "slower": send("rate.step", ["direction": -1], onResult: Self.showRate)
        default: Log.warn("unknown hotkey action", ["action": action])
        }
    }

    private func send(_ method: String, _ params: [String: Any]? = nil, onResult: ((Any?) -> Void)? = nil) {
        queue.async { [weak self] in
            guard let conn = self?.connection else {
                Log.warn("hotkey ignored, daemon not connected", ["method": method])
                return
            }
            conn.request(method, params) { r in
                switch r {
                case .failure(let e): Log.info("hotkey rpc failed", ["method": method, "message": e.message])
                case .success(let v): onResult?(v)
                }
            }
        }
    }

    /// Speed changes show a short HUD with the new speed.
    private static func showRate(_ state: Any?) {
        guard let pb = (state as? [String: Any])?["playback"] as? [String: Any],
              let rate = (pb["rate"] as? NSNumber)?.doubleValue else { return }
        DispatchQueue.main.async { SpeedHUD.shared.show(SpeedHUD.format(rate)) }
    }

    private func dropAllSinks() {
        for (_, s) in sinks { s.close() }
        sinks.removeAll()
    }
}
