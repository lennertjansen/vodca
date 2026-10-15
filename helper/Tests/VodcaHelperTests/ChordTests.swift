import Carbon
import XCTest
@testable import vodca_helper

final class ChordTests: XCTestCase {
    func testParsesModifiersAndKeys() throws {
        let c = try Chord.parse("ctrl+alt+cmd+s")
        XCTAssertEqual(c.keyCode, UInt32(kVK_ANSI_S))
        XCTAssertEqual(c.modifiers, UInt32(controlKey | optionKey | cmdKey))
        XCTAssertEqual(try Chord.parse("Ctrl + Shift + Left").keyCode, UInt32(kVK_LeftArrow))
        XCTAssertEqual(try Chord.parse("cmd+period").keyCode, UInt32(kVK_ANSI_Period))
        XCTAssertEqual(try Chord.parse("opt+f12").keyCode, UInt32(kVK_F12))
    }

    func testRejectsBadChords() {
        XCTAssertThrowsError(try Chord.parse("")) { XCTAssertEqual($0 as? Chord.ParseError, .empty) }
        XCTAssertThrowsError(try Chord.parse("s")) { XCTAssertEqual($0 as? Chord.ParseError, .noModifier) }
        XCTAssertThrowsError(try Chord.parse("hyper+s")) { XCTAssertEqual($0 as? Chord.ParseError, .unknownModifier("hyper")) }
        XCTAssertThrowsError(try Chord.parse("ctrl+banana")) { XCTAssertEqual($0 as? Chord.ParseError, .unknownKey("banana")) }
    }
}

final class SpeedHUDFormatTests: XCTestCase {
    func testFormat() {
        XCTAssertEqual(SpeedHUD.format(1), "1x")
        XCTAssertEqual(SpeedHUD.format(1.1), "1.1x")
        XCTAssertEqual(SpeedHUD.format(1.25), "1.25x")
        XCTAssertEqual(SpeedHUD.format(1.4), "1.4x")
    }
}
