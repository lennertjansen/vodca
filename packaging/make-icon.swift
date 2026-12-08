// Draws the VoDCA app icon and writes packaging/AppIcon.icns.
// usage: swift packaging/make-icon.swift [preview.png]
//   preview.png  also write the 1024 px rendering there, to look at it
import AppKit

let size: CGFloat = 1024
let image = NSImage(size: NSSize(width: size, height: size))
image.lockFocus()
// macOS icon grid: an 824 pt rounded square centred on the 1024 canvas.
let inset: CGFloat = 100
let rect = NSRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset)
let shape = NSBezierPath(roundedRect: rect, xRadius: 185, yRadius: 185)
NSGraphicsContext.current?.saveGraphicsState()
let shadow = NSShadow()
shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
shadow.shadowOffset = NSSize(width: 0, height: -12)
shadow.shadowBlurRadius = 28
shadow.set()
NSGradient(colors: [NSColor(calibratedRed: 0.11, green: 0.12, blue: 0.20, alpha: 1),
                    NSColor(calibratedRed: 0.05, green: 0.05, blue: 0.09, alpha: 1)])!
    .draw(in: shape, angle: -90)
NSGraphicsContext.current?.restoreGraphicsState()
// The mark, drawn by hand (no SF Symbol: Apple does not allow those in app icons): six rounded
// bars, vertically centred, rising to the third bar and falling away more slowly, like a word being
// spoken. One accent gradient runs across all of them.
let heights: [CGFloat] = [150, 310, 440, 350, 220, 110]
let barWidth: CGFloat = 64
let gap: CGFloat = 44
let markWidth = CGFloat(heights.count) * barWidth + CGFloat(heights.count - 1) * gap
let left = (size - markWidth) / 2
let bars = NSBezierPath()
for (i, height) in heights.enumerated() {
    let bar = NSRect(x: left + CGFloat(i) * (barWidth + gap), y: (size - height) / 2,
                     width: barWidth, height: height)
    bars.append(NSBezierPath(roundedRect: bar, xRadius: barWidth / 2, yRadius: barWidth / 2))
}
NSGradient(colors: [NSColor(calibratedRed: 0.40, green: 0.85, blue: 1.00, alpha: 1),
                    NSColor(calibratedRed: 0.55, green: 0.45, blue: 1.00, alpha: 1)])!
    .draw(in: bars, angle: 0)
image.unlockFocus()

let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
let iconset = FileManager.default.temporaryDirectory.appendingPathComponent("AppIcon.iconset")
try? FileManager.default.removeItem(at: iconset)
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
for (points, scales) in [(16, [1, 2]), (32, [1, 2]), (128, [1, 2]), (256, [1, 2]), (512, [1, 2])] {
    for scale in scales {
        let px = points * scale
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
                                   samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                   bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        image.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
        NSGraphicsContext.restoreGraphicsState()
        let name = scale == 1 ? "icon_\(points)x\(points).png" : "icon_\(points)x\(points)@2x.png"
        try rep.representation(using: .png, properties: [:])!.write(to: iconset.appendingPathComponent(name))
    }
}
let icns = root.appendingPathComponent("AppIcon.icns")
let p = Process()
p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
p.arguments = ["-c", "icns", iconset.path, "-o", icns.path]
try p.run()
p.waitUntilExit()
guard p.terminationStatus == 0 else { exit(1) }
print(icns.path)
if CommandLine.arguments.count > 1 {
    let preview = URL(fileURLWithPath: CommandLine.arguments[1])
    try? FileManager.default.removeItem(at: preview)
    try FileManager.default.copyItem(at: iconset.appendingPathComponent("icon_512x512@2x.png"), to: preview)
}
