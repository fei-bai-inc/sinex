import XCTest

final class WorkflowUITests: XCTestCase {
    func testLinksModalBackAndRecovery() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.sinex.workflow")
        let first = try XCTUnwrap(URL(string: "sinexwork://app/order/42"))
        let second = try XCTUnwrap(URL(string: "sinexwork://app/order/43"))
        func visible(_ label: String) {
            XCTAssertTrue(app.staticTexts[label].waitForExistence(timeout: 6), label)
        }
        func swipe(_ fraction: CGFloat) {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.003, dy: 0.6))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: fraction, dy: 0.6))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.15)
        }
        app.open(first)
        visible("Order 42")
        // XCUIApplication.open launches a new process. Re-enter the running scene via Launch Services.
        XCUIDevice.shared.system.open(first)
        visible("Order 42")
        XCUIDevice.shared.system.open(second)
        visible("Order 43")
        swipe(0.85)
        visible("Order 42")
        swipe(0.85)
        visible("Orders")
        app.buttons["Open 42"].tap()
        app.buttons["Edit"].tap()
        let draft = app.textFields["Draft"]
        XCTAssertTrue(draft.waitForExistence(timeout: 4))
        draft.tap()
        draft.typeText("Dispatch")
        app.buttons["Review"].tap()
        app.buttons["Confirm"].tap()
        visible("Confirm submission")
        XCTAssertFalse(draft.exists)
        XCTAssertFalse(app.buttons["Review"].exists)
        swipe(0.1)
        visible("Confirm submission")
        swipe(0.85)
        visible("Review draft")
        swipe(0.85)
        visible("Edit order")
        app.buttons["Keep draft"].tap()
        visible("Draft saved")
        app.terminate()
        app.launch()
        visible("Edit order")
        XCTAssertEqual(draft.value as? String, "Dispatch")
        let image = XCTAttachment(data: XCUIScreen.main.screenshot().pngRepresentation, uniformTypeIdentifier: "public.png")
        image.name = "workflow-restored"
        image.lifetime = .keepAlways
        add(image)
        swipe(0.85)
        visible("Order 42")
        swipe(0.85)
        visible("Orders")
        app.terminate()
    }
}
