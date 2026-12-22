import AppKit
import XCTest
@testable import vodca_helper

@MainActor
final class SetupOfferTests: XCTestCase {
    /// The alert comes up while I may be typing in another app: Return must not start anything.
    func testTypingReturnNeverActs() throws {
        for state in [FirstLaunch.State.needsSetup(cli: "/x/vodca"), .translocated] {
            let offer = try XCTUnwrap(FirstLaunch.offer(for: state))
            let alert = SetupOffer.alert(for: offer)
            XCTAssertEqual(alert.buttons.map(\.title), offer.buttons)
            XCTAssertFalse(alert.buttons.contains { $0.keyEquivalent == "\r" })
            XCTAssertEqual(alert.buttons.last?.keyEquivalent, "\u{1b}", "Escape is Later")
            XCTAssertTrue(alert.window.initialFirstResponder === alert.buttons.last)
        }
    }
}
