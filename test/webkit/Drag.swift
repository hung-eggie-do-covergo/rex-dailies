// Real finger drags on the page that is open in the test app. The page itself watches whether anything moves.
import XCTest

final class Drag: XCTestCase {
    func testDrags() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication(bundleIdentifier: "test.dailies.harness")
        XCTAssert(app.wait(for: .runningForeground, timeout: 20))
        let use = app.webViews.buttons["Use this take"].firstMatch
        XCTAssert(use.waitForExistence(timeout: 90), "no take")
        sleep(3)
        let web = app.webViews.firstMatch, size = web.frame.size, button = use.frame
        XCTAssert(size.width > size.height, "not on its side")
        let at = { (x: CGFloat, y: CGFloat) in web.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)) }
        // On the panel's own top line, on the recorder's words, just above its last button, and on the draft's controls.
        let left = size.width - 372, places = [(left + 120, 118.0), (left + 180, button.minY - web.frame.minY - 150), (left + 180, button.minY - web.frame.minY - 14), (180, size.height * 0.62)]
        for (x, y) in places {
            for (dx, dy) in [(0.0, -170.0), (0, 170), (-150, 0), (110, 0), (-110, -110), (60, 140)] {
                at(x, y).press(forDuration: 0.02, thenDragTo: at(min(size.width - 6, max(6, x + dx)), min(size.height - 30, max(60, y + dy))), withVelocity: .fast, thenHoldForDuration: 0.05)
            }
        }
    }
}
