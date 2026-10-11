import CStretch
import Foundation

/// Pitch-preserving time stretch over s16le mono PCM. ratio 1.5 = 1.5x faster = fewer output frames.
final class Stretcher {
    private let handle: OpaquePointer
    let sampleRate: Int
    private var inBuf: [Float] = []
    private var outBuf: [Float] = []

    init(sampleRate: Int) {
        self.sampleRate = sampleRate
        handle = cstretch_create(Int32(sampleRate))
    }

    deinit { cstretch_destroy(handle) }

    var inputLatency: Int { Int(cstretch_input_latency(handle)) }
    var outputLatency: Int { Int(cstretch_output_latency(handle)) }

    func reset() { cstretch_reset(handle) }

    /// Returns stretched PCM for one chunk. Output frame count = input / ratio, rounded.
    func process(_ pcm: Data, ratio: Double) -> Data {
        let inFrames = pcm.count / 2
        guard inFrames > 0 else { return Data() }
        let outFrames = max(1, Int((Double(inFrames) / ratio).rounded()))
        if inBuf.count < inFrames { inBuf = [Float](repeating: 0, count: inFrames) }
        if outBuf.count < outFrames { outBuf = [Float](repeating: 0, count: outFrames) }
        pcm.withUnsafeBytes { raw in
            let s16 = raw.bindMemory(to: Int16.self)
            for i in 0..<inFrames { inBuf[i] = Float(s16[i]) / 32768 }
        }
        inBuf.withUnsafeBufferPointer { ip in
            outBuf.withUnsafeMutableBufferPointer { op in
                cstretch_process(handle, ip.baseAddress, Int32(inFrames), op.baseAddress, Int32(outFrames))
            }
        }
        return toPcm(count: outFrames)
    }

    /// Drains the stretcher's tail after the last input.
    func flushTail(ratio: Double) -> Data {
        let outFrames = max(1, Int((Double(outputLatency) / ratio).rounded()))
        if outBuf.count < outFrames { outBuf = [Float](repeating: 0, count: outFrames) }
        outBuf.withUnsafeMutableBufferPointer { op in
            cstretch_flush(handle, op.baseAddress, Int32(outFrames))
        }
        return toPcm(count: outFrames)
    }

    private func toPcm(count: Int) -> Data {
        var out = Data(count: count * 2)
        out.withUnsafeMutableBytes { raw in
            let s16 = raw.bindMemory(to: Int16.self)
            for i in 0..<count {
                let v = max(-1, min(1, outBuf[i]))
                s16[i] = Int16(v * 32767)
            }
        }
        return out
    }
}
