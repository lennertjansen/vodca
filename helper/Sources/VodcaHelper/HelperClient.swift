import Foundation

/// Connects to the daemon, registers as the sink, dispatches sink.* requests. Reconnects forever.
final class HelperClient {
    let paths: Paths
    let version: String
    let queue = DispatchQueue(label: "dev.vodca.helper.client")
    private var connection: JsonRpcConnection?
    private var sinks: [String: AudioSink] = [:]
    private var backoff: Double = 1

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

    private func dropAllSinks() {
        for (_, s) in sinks { s.close() }
        sinks.removeAll()
    }
}
