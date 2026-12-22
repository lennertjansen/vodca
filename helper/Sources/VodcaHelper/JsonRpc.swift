import Foundation
import Network

/// Newline-delimited JSON-RPC 2.0 over a Unix socket, Network.framework underneath.
/// All callbacks run on `queue`.
final class JsonRpcConnection {
    typealias Params = [String: Any]
    typealias RequestHandler = (_ id: Any, _ method: String, _ params: Params?) -> Void
    typealias NotificationHandler = (_ method: String, _ params: Params?) -> Void

    let queue: DispatchQueue
    private let connection: NWConnection
    private var buffer = Data()
    private var nextId = 1
    private var pending: [Int: (Result<Any?, RpcFailure>) -> Void] = [:]
    private(set) var isOpen = false

    var onRequest: RequestHandler?
    var onNotification: NotificationHandler?
    var onClose: (() -> Void)?

    struct RpcFailure: Error {
        let code: Int
        let message: String
    }

    init(socketPath: String, queue: DispatchQueue) {
        self.queue = queue
        connection = NWConnection(to: .unix(path: socketPath), using: .tcp)
    }

    func start(onReady: @escaping () -> Void) {
        connection.stateUpdateHandler = { [weak self] state in
            guard let self else { return }
            switch state {
            case .ready:
                self.isOpen = true
                self.receive()
                onReady()
            case .failed(let err):
                Log.debug("connection failed", ["error": "\(err)"])
                self.closed()
            case .cancelled:
                self.closed()
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    func cancel() {
        connection.cancel()
    }

    func request(_ method: String, _ params: Params? = nil, completion: @escaping (Result<Any?, RpcFailure>) -> Void) {
        guard isOpen else {
            completion(.failure(RpcFailure(code: -1, message: "connection not open")))
            return
        }
        let id = nextId
        nextId += 1
        var msg: [String: Any] = ["jsonrpc": "2.0", "id": id, "method": method]
        if let params { msg["params"] = params }
        guard send(msg) else {
            completion(.failure(RpcFailure(code: -1, message: "could not encode request")))
            return
        }
        pending[id] = completion
    }

    func notify(_ method: String, _ params: Params? = nil) {
        var msg: [String: Any] = ["jsonrpc": "2.0", "method": method]
        if let params { msg["params"] = params }
        _ = send(msg)
    }

    func respond(id: Any, result: Any) {
        _ = send(["jsonrpc": "2.0", "id": id, "result": result])
    }

    func fail(id: Any, code: Int, message: String) {
        _ = send(["jsonrpc": "2.0", "id": id, "error": ["code": code, "message": message]])
    }

    @discardableResult
    private func send(_ obj: [String: Any]) -> Bool {
        guard isOpen, var data = try? JSONSerialization.data(withJSONObject: obj) else { return false }
        data.append(0x0A)
        connection.send(content: data, completion: .contentProcessed { _ in })
        return true
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            if let data, !data.isEmpty {
                self.buffer.append(data)
                self.drainLines()
            }
            if isComplete || error != nil {
                self.closed()
                return
            }
            self.receive()
        }
    }

    private func drainLines() {
        while let nl = buffer.firstIndex(of: 0x0A) {
            let line = buffer.subdata(in: buffer.startIndex..<nl)
            buffer.removeSubrange(buffer.startIndex...nl)
            if line.isEmpty { continue }
            handle(line: line)
        }
        if buffer.count > 1 << 20 {
            Log.error("line too long, dropping connection")
            cancel()
        }
    }

    private func handle(line: Data) {
        guard let obj = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else {
            Log.warn("unparseable line")
            return
        }
        if let method = obj["method"] as? String {
            let params = obj["params"] as? Params
            if let id = obj["id"], !(id is NSNull) {
                onRequest?(id, method, params)
            } else {
                onNotification?(method, params)
            }
            return
        }
        guard let id = obj["id"] as? Int, let completion = pending.removeValue(forKey: id) else { return }
        if let err = obj["error"] as? [String: Any] {
            completion(.failure(RpcFailure(code: err["code"] as? Int ?? -1, message: err["message"] as? String ?? "error")))
        } else {
            completion(.success(obj["result"]))
        }
    }

    private func closed() {
        guard isOpen || !pending.isEmpty else {
            onClose?()
            onClose = nil
            return
        }
        isOpen = false
        for (_, completion) in pending { completion(.failure(RpcFailure(code: -1, message: "connection closed"))) }
        pending.removeAll()
        onClose?()
        onClose = nil
    }
}
