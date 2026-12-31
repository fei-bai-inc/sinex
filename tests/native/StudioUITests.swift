import XCTest

final class StudioUITests: XCTestCase {
    private func capture(_ name: String) {
        let data = XCUIScreen.main.screenshot().pngRepresentation
        let file = XCTAttachment(data: data, uniformTypeIdentifier: "public.png")
        file.name = name
        file.lifetime = .keepAlways
        add(file)
    }

    func testNativeAccessibilityAndInput() {
        continueAfterFailure = false
        let app = XCUIApplication(bundleIdentifier: "dev.sinex.studio")
        app.launch()
        let increment = app.buttons["Increment"]
        if app.buttons["EN"].waitForExistence(timeout: 1) { app.buttons["EN"].tap() }
        guard increment.waitForExistence(timeout: 8) else {
            XCTFail("Missing increment control. " + app.debugDescription)
            return
        }
        XCTAssertEqual(increment.frame.minX, 46, accuracy: 1)
        XCTAssertTrue(app.staticTexts["0"].exists)
        capture("sinex-english")
        increment.tap()
        XCTAssertTrue(app.staticTexts["1"].waitForExistence(timeout: 3))
        let second = app.buttons["Switch the theme"]
        XCTAssertFalse(second.isSelected)
        second.tap()
        XCTAssertTrue(app.staticTexts["2 / 3"].waitForExistence(timeout: 3))
        XCTAssertTrue(second.isSelected)
        app.buttons["Dark"].tap()
        XCTAssertTrue(app.buttons["Light"].waitForExistence(timeout: 3))
        // The host interpolates the color change for 160 ms.
        RunLoop.current.run(until: Date().addingTimeInterval(0.25))
        capture("sinex-dark")
        app.buttons["Light"].tap()
        app.buttons["Reset"].tap()
        second.tap()
        XCTAssertTrue(app.staticTexts["0"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["1 / 3"].waitForExistence(timeout: 3))
        XCTAssertFalse(second.isSelected)
        let editor = app.textFields["New task"]
        XCTAssertTrue(editor.waitForExistence(timeout: 3))
        let add = app.buttons["Add"]
        XCTAssertFalse(add.isEnabled)
        editor.tap()
        editor.typeText("Entry")
        XCTAssertTrue(add.isEnabled)
        XCTAssertEqual(editor.value as? String, "Entry")
        capture("sinex-edit")
        let title = "Entry for the mobile and desktop layout review with different font sizes and accessible controls"
        editor.typeText(String(title.dropFirst(5)))
        XCTAssertEqual(editor.value as? String, title)
        editor.typeText("\n")
        XCTAssertTrue(app.staticTexts["1 / 4"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons[title].exists)
        XCTAssertEqual(app.buttons[title].frame.height, 63, accuracy: 1)
        XCTAssertFalse(add.isEnabled)
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 4))
        capture("sinex-wrap")
        XCTAssertTrue(app.buttons["中文"].waitForExistence(timeout: 3))
        app.buttons["中文"].tap()
        XCTAssertTrue(app.staticTexts["今日任务"].waitForExistence(timeout: 3))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.staticTexts["今日任务"].waitForExistence(timeout: 5))
        capture("sinex-chinese")
        app.buttons["EN"].tap()
        XCTAssertTrue(increment.waitForExistence(timeout: 3))
        app.buttons["Explore 100,000 rows"].tap()
        XCTAssertTrue(app.staticTexts["Record 1"].waitForExistence(timeout: 3))
        capture("sinex-list")
        app.swipeUp()
        XCTAssertFalse(app.staticTexts["Record 1"].exists)
        capture("sinex-scroll")
        app.terminate()
    }
}
