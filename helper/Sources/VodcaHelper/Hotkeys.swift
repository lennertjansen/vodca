import Carbon
import Foundation

/// Global hotkeys via Carbon RegisterEventHotKey. No permission needed. Main thread only.
final class Hotkeys {
    struct Status {
        let action: String
        let chord: String
        let ok: Bool
        let error: String?
    }

    private static var shared: Hotkeys?
    private var refs: [EventHotKeyRef] = []
    private var actions: [UInt32: String] = [:]
    private var handlerRef: EventHandlerRef?
    /// Called with the action and whether the chord went down (true) or came up (false).
    private let onEvent: (String, Bool) -> Void

    init(onEvent: @escaping (_ action: String, _ pressed: Bool) -> Void) {
        self.onEvent = onEvent
        Hotkeys.shared = self
        var specs = [
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased)),
        ]
        InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var id = EventHotKeyID()
            GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                              MemoryLayout<EventHotKeyID>.size, nil, &id)
            let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
            if let h = Hotkeys.shared, let action = h.actions[id.id] { h.onEvent(action, pressed) }
            return noErr
        }, 2, &specs, nil, &handlerRef)
    }

    /// Replaces all registrations. Empty chords are skipped and reported as disabled.
    func register(_ bindings: [(action: String, chord: String)]) -> [Status] {
        unregisterAll()
        var statuses: [Status] = []
        for (index, b) in bindings.enumerated() {
            if b.chord.trimmingCharacters(in: .whitespaces).isEmpty {
                statuses.append(Status(action: b.action, chord: "", ok: true, error: nil))
                continue
            }
            do {
                let chord = try Chord.parse(b.chord)
                var ref: EventHotKeyRef?
                let id = EventHotKeyID(signature: OSType(0x564F_4443), id: UInt32(index + 1)) // "VODC"
                let status = RegisterEventHotKey(chord.keyCode, chord.modifiers, id, GetApplicationEventTarget(), 0, &ref)
                if status == noErr, let ref {
                    refs.append(ref)
                    actions[id.id] = b.action
                    statuses.append(Status(action: b.action, chord: b.chord, ok: true, error: nil))
                } else {
                    let msg = status == eventHotKeyExistsErr ? "already taken by another app" : "RegisterEventHotKey failed (\(status))"
                    statuses.append(Status(action: b.action, chord: b.chord, ok: false, error: msg))
                }
            } catch {
                statuses.append(Status(action: b.action, chord: b.chord, ok: false, error: "\(error)"))
            }
        }
        return statuses
    }

    func unregisterAll() {
        for r in refs { UnregisterEventHotKey(r) }
        refs.removeAll()
        actions.removeAll()
    }
}
