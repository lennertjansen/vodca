import Foundation

/// Typed form of the daemon's sink requests (spec 03). Mirrors `sinkMethods` in packages/client;
/// both sides are tested against fixtures/protocol.
enum SinkCommand: Equatable {
    case open(streamId: String, sampleRate: Int)
    case enqueue(streamId: String, frame: Int, pcm: Data)
    case end(streamId: String)
    case flush(streamId: String)
    case pause(streamId: String)
    case resume(streamId: String)
    case rate(streamId: String, value: Double)
    case close(streamId: String)

    struct Invalid: Error, CustomStringConvertible {
        let description: String
    }

    var streamId: String {
        switch self {
        case .open(let s, _), .enqueue(let s, _, _), .end(let s), .flush(let s), .pause(let s), .resume(let s),
             .rate(let s, _), .close(let s):
            return s
        }
    }

    init(method: String, params: [String: Any]?) throws {
        guard let p = params, let sid = p["stream_id"] as? String, !sid.isEmpty else {
            throw Invalid(description: "\(method): stream_id required")
        }
        func int(_ k: String) throws -> Int {
            guard let n = p[k] as? NSNumber, n.doubleValue == n.doubleValue.rounded() else {
                throw Invalid(description: "\(method): \(k) must be an integer")
            }
            return n.intValue
        }
        switch method {
        case "sink.open":
            let rate = try int("sample_rate")
            guard rate == 24000, try int("channels") == 1 else { throw Invalid(description: "sink.open: only 24000 Hz mono") }
            self = .open(streamId: sid, sampleRate: rate)
        case "sink.enqueue":
            let frame = try int("frame")
            guard frame >= 0 else { throw Invalid(description: "sink.enqueue: frame must be >= 0") }
            guard let b64 = p["pcm_b64"] as? String, let pcm = Data(base64Encoded: b64), !pcm.isEmpty else {
                throw Invalid(description: "sink.enqueue: pcm_b64 must be base64 audio")
            }
            self = .enqueue(streamId: sid, frame: frame, pcm: pcm)
        case "sink.end": self = .end(streamId: sid)
        case "sink.flush": self = .flush(streamId: sid)
        case "sink.pause": self = .pause(streamId: sid)
        case "sink.resume": self = .resume(streamId: sid)
        case "sink.rate":
            guard let v = (p["value"] as? NSNumber)?.doubleValue, v >= 0.5, v <= 3 else {
                throw Invalid(description: "sink.rate: value must be 0.5 to 3")
            }
            self = .rate(streamId: sid, value: v)
        case "sink.close": self = .close(streamId: sid)
        default: throw Invalid(description: "unknown sink method \(method)")
        }
    }
}
