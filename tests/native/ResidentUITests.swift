import XCTest

final class ResidentUITests: XCTestCase {
    func testEditedFieldSurvivesTwoFullReversals() throws {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.sinex.resident")
        func capture(_ name: String) {
            let image = XCTAttachment(data: XCUIScreen.main.screenshot().pngRepresentation, uniformTypeIdentifier: "public.png")
            image.name = name
            image.lifetime = .keepAlways
            add(image)
        }
        app.launch()
        defer { app.terminate() }
        let field = app.textFields["工单 0"]
        XCTAssertTrue(field.waitForExistence(timeout: 12))
        XCTAssertEqual(field.value as? String, "工单 0")
        field.tap()
        field.typeText("88\n")
        XCTAssertEqual(field.value as? String, "工单 088")
        app.buttons["Reverse"].tap()
        XCTAssertTrue(app.staticTexts["工单 9999"].waitForExistence(timeout: 12))
        XCTAssertFalse(field.exists)
        capture("resident-reversed")
        app.buttons["Reverse"].tap()
        XCTAssertTrue(field.waitForExistence(timeout: 12))
        XCTAssertEqual(field.value as? String, "工单 088")
        XCTAssertFalse(app.staticTexts["工单 9999"].exists)
        capture("resident-edited")
    }
}
