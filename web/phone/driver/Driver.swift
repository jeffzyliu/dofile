// The hands of the phone check (../check.ts): a UI test with no app of its own that does what check.ts asks, in Safari.
// Playwright cannot drive iOS Safari, and only a UI test can tap the glass and type on the on-screen keyboard. It reads
// command.json from the folder check.ts names, one command at a time, and answers in answer-<id>.txt.
import XCTest

final class Driver: XCTestCase {
  func testDrive() throws {
    let folder = URL(fileURLWithPath: ProcessInfo.processInfo.environment["PHONE_DIR"]!)
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    func answer(_ id: Int, _ text: String) throws {
      try text.write(to: folder.appendingPathComponent("answer-\(id).txt"), atomically: true, encoding: .utf8)
    }
    try answer(0, "ready")
    var last = 0
    while true {
      guard let data = try? Data(contentsOf: folder.appendingPathComponent("command.json")),
        let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
        let id = command["id"] as? Int, id != last
      else {
        usleep(50_000)
        continue
      }
      last = id
      switch command["do"] as? String {
      case "activate":
        safari.activate()
        try answer(id, "ok")
      case "tap":
        let at = CGVector(dx: command["x"] as! Double, dy: command["y"] as! Double)
        safari.coordinate(withNormalizedOffset: .zero).withOffset(at).tap()
        try answer(id, "ok")
      case "type":  // check.ts has seen a field with the focus: with none, typeText ends the whole test
        safari.typeText(command["text"] as! String)
        try answer(id, "ok")
      case "rotate":
        XCUIDevice.shared.orientation = command["text"] as! String == "landscape" ? .landscapeLeft : .portrait
        try answer(id, "ok")
      case "keyboard":  // its top edge on the screen, or "none"
        let keyboard = safari.keyboards.firstMatch
        try answer(id, keyboard.exists ? "\(keyboard.frame.minY)" : "none")
      case "quit":
        try answer(id, "ok")
        return
      default:
        try answer(id, "unknown command")
      }
    }
  }
}
