import AppKit
import UserNotifications

func finish(_ result: [String: Any], code: Int32 = 0) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([10]))
    exit(code)
}

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
let center = UNUserNotificationCenter.current()
let arguments = Array(CommandLine.arguments.dropFirst())

func send() {
    let content = UNMutableNotificationContent()
    content.title = arguments[0]
    content.body = arguments[1]
    let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
    center.add(request) { error in
        if let error = error { finish(["error": error.localizedDescription], code: 1) }
        finish(["submitted": true])
    }
}

guard arguments == ["--status"] || arguments == ["--authorize"] || arguments.count == 2 else {
    finish(["error": "Expected title and body, --status or --authorize"], code: 2)
}

center.getNotificationSettings { settings in
    if arguments == ["--status"] {
        finish(["authorization": settings.authorizationStatus.rawValue, "alerts": settings.alertSetting.rawValue])
    }
    if arguments == ["--authorize"] {
        center.requestAuthorization(options: [.alert]) { granted, error in
            if let error = error { finish(["error": error.localizedDescription], code: 1) }
            finish(["authorized": granted], code: granted ? 0 : 3)
        }
    } else if settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional {
        send()
    } else {
        finish(["error": "Allow notifications for Local Panel in System Settings"], code: 3)
    }
}
RunLoop.main.run()
