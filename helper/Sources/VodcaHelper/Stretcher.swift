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

    /// Output frames between an input sample going in and coming out: input latency at the ratio plus output latency.
    func delayOutputFrames(ratio: Double) -> Int {
        Int((Double(inputLatency) / ratio + Double(outputLatency)).rounded(.up))
    }

    /// Drains everything still inside the stretcher after the last input, at the same ratio.
    func flushTail(ratio: Double) -> Data {
        let outFrames = max(1, delayOutputFrames(ratio: ratio))
        if outBuf.count < outFrames { outBuf = [Float](repeating: 0, count: outFrames) }
        outBuf.withUnsafeMutableBufferPointer { op in
            cstretch_flush(handle, op.baseAddress, Int32(outFrames), Float(ratio))
        }
        return toPcm(count: outFrames)
    }

    /// Source frame audible at `outputFrame` output frames after a reset at `origin`.
    static func sourceFrame(origin: Int, outputFrame: Int, ratio: Double, delay: Int) -> Int {
        guard ratio != 1 else { return origin + outputFrame }
        return origin + Int((Double(max(0, outputFrame - delay)) * ratio).rounded())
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
