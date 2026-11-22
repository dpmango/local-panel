import AppKit
import SwiftUI
import Combine
import ServiceManagement

@MainActor final class PanelMenuDelegate: NSObject, NSApplicationDelegate {
    private let store = PanelMenuStore()
    private let popover = NSPopover()
    private var statusItem: NSStatusItem!
    private var updates: AnyCancellable?
    private var reopenObserver: NSObjectProtocol?
    private var appearanceObserver: NSKeyValueObservation?
    private var statusUpdateScheduled = false
    private var statusImageKey: String?
    private var statusTooltip: String?

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApplication.shared.setActivationPolicy(.accessory)
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.target = self
            button.action = #selector(togglePopover)
            button.setAccessibilityLabel("Local Panel")
            // Do not observe the status button: setting its image/title emits effectiveAppearance
            // KVO, so an observer on it re-enters updateStatus forever (measured at ~95% CPU).
            // The application's appearance changes only when macOS changes the theme.
            appearanceObserver = NSApplication.shared.observe(\.effectiveAppearance) { [weak self] _, _ in
                DispatchQueue.main.async { self?.scheduleStatusUpdate() }
            }
        }
        popover.behavior = .transient
        popover.animates = false
        popover.contentSize = NSSize(width: 480, height: 640)
        popover.contentViewController = NSHostingController(rootView: PanelMenuView(store: store))
        updates = store.objectWillChange.sink { [weak self] in self?.scheduleStatusUpdate() }
        reopenObserver = DistributedNotificationCenter.default().addObserver(
            forName: .init("local.local-panel.menu.show"), object: nil, queue: .main
        ) { [weak self] _ in Task { @MainActor in self?.showPopover() } }
        store.start()
        updateStatus()
    }

    // One refresh produces several @Published changes (scanning, snapshot, connection state, clock).
    // Coalesce them into one status-item update per run-loop turn.
    private func scheduleStatusUpdate() {
        guard !statusUpdateScheduled else { return }
        statusUpdateScheduled = true
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.statusUpdateScheduled = false
            self.updateStatus()
        }
    }

    private func updateStatus() {
        guard let button = statusItem.button else { return }
        let fresh = store.fresh
        let resources = store.resources
        let dark = button.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        let imageKey = panelStatusImageKey(resources: resources, fresh: fresh, dark: dark)
        if imageKey != statusImageKey {
            statusImageKey = imageKey
            button.image = panelMenuImage(resources: resources, fresh: fresh, dark: dark)
        }
        let issueCount = fresh ? store.issues.count : 0
        let count = issueCount > 0 ? " \(issueCount)" : ""
        let title = count + (fresh && resources?.incomplete != false ? " ?" : "")
        if button.title != title { button.title = title }
        let description = panelMenuTooltip(resources: resources, notice: store.notice, issueCount: issueCount)
        // Compare our own copy: AppKit may normalize toolTip, and re-setting it every second
        // also re-publishes the accessibility label.
        if statusTooltip != description {
            statusTooltip = description
            button.toolTip = description
            button.setAccessibilityLabel(description)
        }
    }

    @objc private func togglePopover() {
        if popover.isShown { popover.performClose(nil) } else { showPopover() }
    }

    private func showPopover() {
        guard let button = statusItem.button else { return }
        store.now = Date()
        store.refresh()
        NSApplication.shared.activate(ignoringOtherApps: true)
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        popover.contentViewController?.view.window?.makeKey()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showPopover()
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        store.stop()
        appearanceObserver?.invalidate()
        if let reopenObserver { DistributedNotificationCenter.default().removeObserver(reopenObserver) }
    }
}

@main struct PanelMenuApplication {
    @MainActor static func main() {
        let command = CommandLine.arguments.dropFirst().first
        if ["--enable-login", "--disable-login", "--login-status"].contains(command) {
            let service = SMAppService.mainApp
            do {
                if command == "--enable-login", service.status != .enabled, service.status != .requiresApproval {
                    try service.register()
                } else if command == "--disable-login", service.status == .enabled || service.status == .requiresApproval {
                    try service.unregister()
                }
                let status: String
                switch service.status {
                case .enabled: status = "enabled"
                case .notRegistered: status = "notRegistered"
                case .requiresApproval: status = "requiresApproval"
                case .notFound: status = "notFound"
                @unknown default: status = "unknown"
                }
                let data = try JSONSerialization.data(withJSONObject: ["status": status, "enabled": service.status == .enabled])
                print(String(decoding: data, as: UTF8.self))
            } catch {
                let data = try! JSONSerialization.data(withJSONObject: ["error": error.localizedDescription])
                print(String(decoding: data, as: UTF8.self))
                exit(1)
            }
            return
        }
        if NSRunningApplication.runningApplications(withBundleIdentifier: "local.local-panel.menu")
            .contains(where: { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }) {
            DistributedNotificationCenter.default().postNotificationName(.init("local.local-panel.menu.show"), object: nil)
            return
        }
        let delegate = PanelMenuDelegate()
        let app = NSApplication.shared
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
