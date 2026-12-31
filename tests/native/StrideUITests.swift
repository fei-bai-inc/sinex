import XCTest

final class StrideUITests: XCTestCase {
    private func capture(_ name: String) {
        let data = XCUIScreen.main.screenshot().pngRepresentation
        let file = XCTAttachment(data: data, uniformTypeIdentifier: "public.png")
        file.name = "stride-" + name
        file.lifetime = .keepAlways
        add(file)
    }

    func testRestyleAndPortableControls() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.sinex.stride")
        app.launch()
        let units = app.buttons["Change units"]
        guard units.waitForExistence(timeout: 8) else {
            XCTFail("Missing unit button. " + app.debugDescription)
            return
        }
        XCTAssertEqual(units.frame.width, 65, accuracy: 1)
        XCTAssertTrue(app.staticTexts["36.4 km"].exists)
        XCTAssertTrue(app.staticTexts["84 activities"].exists)
        XCTAssertTrue(app.staticTexts["12.1 km"].exists)
        capture("home")
        units.tap()
        XCTAssertTrue(app.staticTexts["22.6 mi"].waitForExistence(timeout: 4))
        XCTAssertTrue(app.staticTexts["7.5 mi"].exists)
        capture("units")
        let field = app.textFields["Search runs"]
        XCTAssertTrue(field.exists)
        field.tap()
        field.typeText("tempo")
        XCTAssertTrue(app.staticTexts["28 activities"].waitForExistence(timeout: 4))
        XCTAssertEqual(field.value as? String, "tempo")
        XCTAssertTrue(app.staticTexts["Market square"].exists)
        XCTAssertFalse(app.staticTexts["Beacon trail"].exists)
        capture("filter")
        app.terminate()
        app.launch()
        XCTAssertTrue(units.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["84 activities"].exists)
        app.swipeUp()
        XCTAssertFalse(app.staticTexts["Training log"].exists)
        XCTAssertTrue(app.staticTexts.count > 8)
        app.terminate()
    }
}
