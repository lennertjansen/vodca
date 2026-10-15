import AppKit
import ApplicationServices
import Foundation

/// Spec 07 selection capture: Accessibility first, then a synthetic Cmd+C with the pasteboard restored.
/// Main thread only. `capture` calls back asynchronously because it waits for modifiers and the copy.
enum Selection {
    struct Result {
        let text: String
        let appBundleId: String?
        let method: String // "ax" | "copy"
    }

    static func isTrusted(prompt: Bool) -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        return AXIsProcessTrustedWithOptions([key: prompt] as CFDictionary)
    }

    static func capture(completion: @escaping (Result?) -> Void) {
        let app = NSWorkspace.shared.frontmostApplication
        let bundle = app?.bundleIdentifier
        if let pid = app?.processIdentifier, let text = axSelectedText(pid: pid) {
            completion(Result(text: text, appBundleId: bundle, method: "ax"))
            return
        }
        let pid = app?.processIdentifier
        waitForModifiersReleased(deadline: Date().addingTimeInterval(0.3)) {
            // Focus may have moved while the keys came up: never copy from an app other than the one asked.
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
                Log.info("selection abandoned, focus changed")
                completion(nil)
                return
            }
            copyViaPasteboard(pasteboard: .general, focusMoved: {
                NSWorkspace.shared.frontmostApplication?.processIdentifier != pid
            }) { text in
                guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    completion(nil)
                    return
                }
                completion(Result(text: text, appBundleId: bundle, method: "copy"))
            }
        }
    }

    static func axSelectedText(pid: pid_t) -> String? {
        let appEl = AXUIElementCreateApplication(pid)
        var focused: CFTypeRef?
        guard AXUIElementCopyAttributeValue(appEl, kAXFocusedUIElementAttribute as CFString, &focused) == .success,
              let el = focused else { return nil }
        var sel: CFTypeRef?
        // swiftlint:disable:next force_cast
        guard AXUIElementCopyAttributeValue(el as! AXUIElement, kAXSelectedTextAttribute as CFString, &sel) == .success,
              let s = sel as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return s
    }

    /// The hotkey's modifiers are usually still down; a Cmd+C posted now would arrive as ctrl+alt+cmd+C (S4).
    static func waitForModifiersReleased(deadline: Date, then: @escaping () -> Void) {
        let held: CGEventFlags = [.maskCommand, .maskControl, .maskAlternate, .maskShift]
        if CGEventSource.flagsState(.combinedSessionState).intersection(held).isEmpty || Date() >= deadline {
            then()
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(10)) {
            waitForModifiersReleased(deadline: deadline, then: then)
        }
    }

    /// One capture at a time, from modifier wait to restore (review 07, 3).
    private static var inFlight = false

    /// Real keyboard or mouse presses since `date`. hidSystemState sees only hardware input, never the
    /// synthetic Cmd+C, so any press here means the user may have written the clipboard themselves.
    static func hardwareInputSince(_ date: Date) -> Bool {
        let elapsed = Date().timeIntervalSince(date)
        let types: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown]
        return types.contains { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) < elapsed }
    }

    /// Snapshot every item and type, post Cmd+C, wait for the change, read the string, restore the snapshot.
    /// A change only counts as ours when no real input happened since the synthetic copy and focus did not
    /// move. Anything ambiguous is neither spoken nor overwritten (review 07, 1).
    static func copyViaPasteboard(
        pasteboard pb: NSPasteboard,
        timeout: TimeInterval = 0.4,
        post: () -> Void = postCommandC,
        userActed: @escaping (Date) -> Bool = hardwareInputSince,
        focusMoved: @escaping () -> Bool = { false },
        completion: @escaping (String?) -> Void
    ) {
        guard !inFlight else {
            Log.info("selection capture already running, ignored")
            completion(nil)
            return
        }
        inFlight = true
        let finish: (String?) -> Void = { text in
            inFlight = false
            completion(text)
        }
        let snapshot = PasteboardSnapshot.take(pb)
        let before = pb.changeCount
        let posted = Date()
        post()
        let deadline = posted.addingTimeInterval(timeout)
        func poll() {
            if pb.changeCount != before {
                if userActed(posted) || focusMoved() {
                    Log.info("clipboard changed by something else during capture, leaving it alone")
                    finish(nil)
                    return
                }
                let text = pb.string(forType: .string)
                snapshot.restore(to: pb)
                finish(text)
            } else if Date() >= deadline {
                finish(nil)
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(10), execute: poll)
            }
        }
        poll()
    }

    static func postCommandC() {
        let src = CGEventSource(stateID: .combinedSessionState)
        let c: CGKeyCode = 8
        guard let down = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: true),
              let up = CGEvent(keyboardEventSource: src, virtualKey: c, keyDown: false) else { return }
        down.flags = .maskCommand
        up.flags = .maskCommand
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }
}

/// Every item and every type on a pasteboard, so a restore is lossless.
struct PasteboardSnapshot {
    let items: [[NSPasteboard.PasteboardType: Data]]

    static let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")

    static func take(_ pb: NSPasteboard) -> PasteboardSnapshot {
        let items = (pb.pasteboardItems ?? []).map { item -> [NSPasteboard.PasteboardType: Data] in
            var d: [NSPasteboard.PasteboardType: Data] = [:]
            for t in item.types { if let data = item.data(forType: t) { d[t] = data } }
            return d
        }
        return PasteboardSnapshot(items: items)
    }

    /// Writes the snapshot back, marked transient so clipboard managers do not record the restore as a new copy.
    func restore(to pb: NSPasteboard) {
        pb.clearContents()
        guard !items.isEmpty else { return }
        let objects: [NSPasteboardItem] = items.map { d in
            let it = NSPasteboardItem()
            for (t, data) in d { it.setData(data, forType: t) }
            it.setData(Data(), forType: PasteboardSnapshot.transientType)
            return it
        }
        pb.writeObjects(objects)
    }
}
