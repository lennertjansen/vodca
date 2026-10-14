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

    init(paths: Paths, version: String) {
        self.paths = paths
        self.version = version
    }

    func start() {
        queue.async { self.connect() }
    }

    private func connect() {
        let conn = JsonRpcConnection(socketPath: paths.socket, queue: queue)
        connection = conn
        conn.onRequest = { [weak self] id, method, params in self?.handle(id: id, method: method, params: params) }
        conn.onNotification = { method, _ in Log.debug("notification", ["method": method]) }
        conn.onClose = { [weak self] in
            guard let self else { return }
            Log.info("daemon connection closed, retrying", ["in_s": self.backoff])
            self.dropAllSinks()
            self.connection = nil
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
                }
            }
        }
    }

    private func handle(id: Any, method: String, params: [String: Any]?) {
        guard let conn = connection else { return }
        let sid = params?["stream_id"] as? String ?? ""
        switch method {
        case "sink.open":
            let rate = params?["sample_rate"] as? Int ?? 24000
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
        case "sink.enqueue":
            guard let sink = sinks[sid], let b64 = params?["pcm_b64"] as? String, let pcm = Data(base64Encoded: b64) else {
                conn.fail(id: id, code: -32602, message: "bad enqueue")
                return
            }
            sink.enqueue(frame: params?["frame"] as? Int ?? 0, pcm: pcm)
            conn.respond(id: id, result: ["ok": true])
        case "sink.end", "sink.flush", "sink.pause", "sink.resume", "sink.rate", "sink.close":
            guard let sink = sinks[sid] else {
                conn.fail(id: id, code: -32602, message: "unknown stream \(sid)")
                return
            }
            switch method {
            case "sink.end": sink.end()
            case "sink.flush": sink.flush()
            case "sink.pause": sink.pause()
            case "sink.resume": sink.resume()
            case "sink.rate": sink.setRate(params?["value"] as? Double ?? 1)
            default:
                sink.close()
                sinks[sid] = nil
            }
            conn.respond(id: id, result: ["ok": true])
        default:
            conn.fail(id: id, code: -32601, message: "method not found: \(method)")
        }
    }

    // MARK: hotkeys and selection

    private static let actionOrder = ["speak_selection", "toggle", "stop", "back", "forward", "faster", "slower"]

    /// Fetch chords from the daemon, register them on the main thread, report back.
    private func loadHotkeys(_ conn: JsonRpcConnection) {
        conn.request("hotkeys.get") { [weak self] result in
            guard let self else { return }
            guard case .success(let value) = result, let obj = value as? [String: Any],
                  let map = obj["hotkeys"] as? [String: String] else {
                Log.error("hotkeys.get failed")
                return
            }
            self.skipSeconds = obj["skip_seconds"] as? Double ?? 10
            let bindings = HelperClient.actionOrder.map { (action: $0, chord: map[$0] ?? "") }
            DispatchQueue.main.async {
                if self.hotkeys == nil {
                    self.hotkeys = Hotkeys { [weak self] action in self?.pressed(action) }
                }
                let statuses = self.hotkeys?.register(bindings) ?? []
                for s in statuses where !s.ok { Log.warn("hotkey not registered", ["action": s.action, "chord": s.chord, "error": s.error ?? ""]) }
                let trusted = Selection.isTrusted(prompt: true)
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
        case "stop": send("stop")
        case "back": send("seek", ["by_seconds": -skipSeconds])
        case "forward": send("seek", ["by_seconds": skipSeconds])
        case "faster": send("rate.step", ["direction": 1])
        case "slower": send("rate.step", ["direction": -1])
        default: Log.warn("unknown hotkey action", ["action": action])
        }
    }

    private func send(_ method: String, _ params: [String: Any]? = nil) {
        queue.async { [weak self] in
            guard let conn = self?.connection else {
                Log.warn("hotkey ignored, daemon not connected", ["method": method])
                return
            }
            conn.request(method, params) { r in
                if case .failure(let e) = r { Log.info("hotkey rpc failed", ["method": method, "message": e.message]) }
            }
        }
    }

    private func dropAllSinks() {
        for (_, s) in sinks { s.close() }
        sinks.removeAll()
    }
}
