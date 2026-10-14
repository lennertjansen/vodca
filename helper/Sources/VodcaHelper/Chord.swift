import Carbon
import Foundation

/// A parsed hotkey like "ctrl+alt+cmd+s". Modifiers are Carbon masks, key is a virtual key code.
struct Chord: Equatable {
    let keyCode: UInt32
    let modifiers: UInt32
    let text: String

    enum ParseError: Error, Equatable, CustomStringConvertible {
        case empty
        case unknownKey(String)
        case unknownModifier(String)
        case noModifier

        var description: String {
            switch self {
            case .empty: return "empty chord"
            case .unknownKey(let k): return "unknown key \(k)"
            case .unknownModifier(let m): return "unknown modifier \(m)"
            case .noModifier: return "a chord needs at least one modifier"
            }
        }
    }

    static func parse(_ raw: String) throws -> Chord {
        let parts = raw.lowercased().split(separator: "+").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard let keyName = parts.last else { throw ParseError.empty }
        var mods: UInt32 = 0
        for m in parts.dropLast() {
            switch m {
            case "ctrl", "control", "⌃": mods |= UInt32(controlKey)
            case "alt", "opt", "option", "⌥": mods |= UInt32(optionKey)
            case "cmd", "command", "⌘": mods |= UInt32(cmdKey)
            case "shift", "⇧": mods |= UInt32(shiftKey)
            default: throw ParseError.unknownModifier(m)
            }
        }
        guard mods != 0 else { throw ParseError.noModifier }
        guard let code = keyCodes[keyName] else { throw ParseError.unknownKey(keyName) }
        return Chord(keyCode: code, modifiers: mods, text: raw)
    }

    private static let keyCodes: [String: UInt32] = {
        var m: [String: UInt32] = [
            "a": UInt32(kVK_ANSI_A), "b": UInt32(kVK_ANSI_B), "c": UInt32(kVK_ANSI_C), "d": UInt32(kVK_ANSI_D),
            "e": UInt32(kVK_ANSI_E), "f": UInt32(kVK_ANSI_F), "g": UInt32(kVK_ANSI_G), "h": UInt32(kVK_ANSI_H),
            "i": UInt32(kVK_ANSI_I), "j": UInt32(kVK_ANSI_J), "k": UInt32(kVK_ANSI_K), "l": UInt32(kVK_ANSI_L),
            "m": UInt32(kVK_ANSI_M), "n": UInt32(kVK_ANSI_N), "o": UInt32(kVK_ANSI_O), "p": UInt32(kVK_ANSI_P),
            "q": UInt32(kVK_ANSI_Q), "r": UInt32(kVK_ANSI_R), "s": UInt32(kVK_ANSI_S), "t": UInt32(kVK_ANSI_T),
            "u": UInt32(kVK_ANSI_U), "v": UInt32(kVK_ANSI_V), "w": UInt32(kVK_ANSI_W), "x": UInt32(kVK_ANSI_X),
            "y": UInt32(kVK_ANSI_Y), "z": UInt32(kVK_ANSI_Z),
            "0": UInt32(kVK_ANSI_0), "1": UInt32(kVK_ANSI_1), "2": UInt32(kVK_ANSI_2), "3": UInt32(kVK_ANSI_3),
            "4": UInt32(kVK_ANSI_4), "5": UInt32(kVK_ANSI_5), "6": UInt32(kVK_ANSI_6), "7": UInt32(kVK_ANSI_7),
            "8": UInt32(kVK_ANSI_8), "9": UInt32(kVK_ANSI_9),
            "space": UInt32(kVK_Space), "return": UInt32(kVK_Return), "enter": UInt32(kVK_Return),
            "escape": UInt32(kVK_Escape), "esc": UInt32(kVK_Escape), "tab": UInt32(kVK_Tab),
            "left": UInt32(kVK_LeftArrow), "right": UInt32(kVK_RightArrow), "up": UInt32(kVK_UpArrow), "down": UInt32(kVK_DownArrow),
            "period": UInt32(kVK_ANSI_Period), ".": UInt32(kVK_ANSI_Period),
            "comma": UInt32(kVK_ANSI_Comma), ",": UInt32(kVK_ANSI_Comma),
            "slash": UInt32(kVK_ANSI_Slash), "/": UInt32(kVK_ANSI_Slash),
            "semicolon": UInt32(kVK_ANSI_Semicolon), "quote": UInt32(kVK_ANSI_Quote),
            "minus": UInt32(kVK_ANSI_Minus), "equal": UInt32(kVK_ANSI_Equal),
            "leftbracket": UInt32(kVK_ANSI_LeftBracket), "rightbracket": UInt32(kVK_ANSI_RightBracket),
        ]
        let fkeys: [UInt32] = [UInt32(kVK_F1), UInt32(kVK_F2), UInt32(kVK_F3), UInt32(kVK_F4), UInt32(kVK_F5), UInt32(kVK_F6),
                               UInt32(kVK_F7), UInt32(kVK_F8), UInt32(kVK_F9), UInt32(kVK_F10), UInt32(kVK_F11), UInt32(kVK_F12)]
        for (i, code) in fkeys.enumerated() { m["f\(i + 1)"] = code }
        return m
    }()
}
