import XCTest

final class Connections: XCTestCase {
    func testStandaloneAndHome() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        app.buttons["Open standalone player"].tap()
        let url = app.textFields["Playlist URL"]
        url.tap()
        url.typeText("http://127.0.0.1:47829/test.m3u\n")
        app.buttons["Open playlist"].tap()
        let stream = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Audio check")).firstMatch
        XCTAssertTrue(stream.waitForExistence(timeout: 20))
        stream.tap()
        XCTAssertTrue(app.buttons["Done"].waitForExistence(timeout: 10))
        app.buttons["Done"].tap()
        app.buttons["Connections"].tap()
        app.buttons["Connect to Home"].tap()
        let home = app.textFields["Home address or full sign-in link"]
        home.tap()
        home.typeText("http://127.0.0.1:47829/\n")
        app.buttons["Open connection"].tap()
        XCTAssertTrue(app.webViews.staticTexts["Fixture household"].waitForExistence(timeout: 20))
        app.buttons["Connections"].tap()
        XCTAssertTrue(app.buttons["Open Home"].waitForExistence(timeout: 10))
    }
}
