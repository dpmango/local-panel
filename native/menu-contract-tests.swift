import Foundation

@main struct MenuContractTests {
    static func main() throws {
        try require(panelInterpolate("Open {0} on port {1}", parameters: ["0": "API {1} 🍵", "1": "3000"]) == "Open API {1} 🍵 on port 3000", "interpolation preserves placeholders inside names")
        let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
        let snapshots = try JSONDecoder().decode([String: PanelSnapshot].self, from: data)
        let now = panelDate("2026-11-13T09:00:00.000Z")!
        let fresh = snapshots["fresh"]!
        try require(fresh.isFresh(at: now), "fresh snapshot")
        try require(fresh.visibleProjects.map(\.id) == ["idle", "active"], "registry order; hidden/archive excluded")
        try require(fresh.projects(for: .active).map(\.id) == ["active"], "default scope contains running non-archive projects")
        try require(fresh.projects(for: .all).map(\.id) == ["idle", "active", "archive"], "all scope includes stopped/archive but preserves hidden/order")
        try require(snapshots["partial"]!.projects(for: .active).count == 1, "partial project with a PID remains active")
        try require(fresh.host?.cpuCount == 8 && fresh.host?.memoryBytes == 17_179_869_184, "host capacities decoded")
        try require(fresh.issues.count == 1, "hidden/archive issues excluded")
        let total = fresh.resources
        try require(total.cpuPercent == 230 && total.memoryBytes == 1_500_000_000 && total.runningCount == 1,
                    "monitor excludes hidden/archive and stopped process load")
        let external = snapshots["external"]!
        let linked = external.projects(for: .active).first { $0.id == "linked" }
        try require(linked != nil && linked?.isRunning == false, "external-only project stays visible without a local PID")
        let servers = linked?.externalServers ?? []
        try require(servers.count == 2 && servers[0].status == "reachable" && panelDate(servers[0].checkedAt) == now &&
                    servers[0].units.first?.pid == 987 && servers[0].units.first?.memoryBytes == 9_000_000_000 &&
                    servers[0].hostMetrics?.cpuCount == 4 && servers[0].hostMetrics?.cpuPercent == 90 &&
                    servers[0].hostMetrics?.usedMemoryBytes == 3_000_000_000 &&
                    servers[0].units.first?.workingSetBytes == 100_000_000 && servers[0].units.first?.cpuPercent == 10,
                    "external status, observation time, PID and memory decode from the API")
        try require(servers[1].status == "unavailable" && servers[1].units.first?.status == "unknown" &&
                    servers[1].units.first?.pid == nil && servers[1].units.first?.memoryBytes == nil,
                    "unavailable external server has no readings")
        try require(servers[0].dashboardURL?.absoluteString == "http://127.0.0.1:3300/d/example/example" &&
                    servers[1].dashboardURL == nil, "Grafana opens the configured local dashboard")
        try require(external.resources.cpuPercent == total.cpuPercent && external.resources.memoryBytes == total.memoryBytes &&
                    external.resources.runningCount == total.runningCount, "remote processes do not change Mac totals")
        try require(abs(total.cpuFraction! - 0.2875) < 0.000001 &&
                    total.memoryFraction == 1_500_000_000 / 17_179_869_184, "tooltip shares normalize CPU across all cores and RAM against host")
        let unknown = snapshots["unknown"]!.resources
        try require(unknown.cpuPercent == nil && unknown.memoryBytes == nil && unknown.incomplete, "unknown cannot look like zero load")
        let coverage = snapshots["coverage"]!.resources
        try require(coverage.cpuPercent == 230 && coverage.incomplete && coverage.knownCount == 1 && coverage.projectCount == 2,
                    "partial coverage keeps known load and remains marked incomplete")
        let excess = snapshots["excess"]!.resources
        try require(excess.cpuFraction == 1.5 && excess.memoryFraction! > 1, "tooltip preserves readings above diagram capacity")
        let project = fresh.visibleProjects[1]
        try require(project.cpuPercent == 230 && project.memoryBytes == 1_500_000_000, "raw CPU/RSS preserved")
        let worker = project.services[0].workerTasks!
        try require(worker.isFresh(at: now) && worker.queue!.isFresh(at: now), "independent worker/queue freshness")
        try require(worker.activeJobs.count == 8 && worker.activeJobs[0].pause?.reason == "comment_page", "all attempts and planned pause")
        try require(worker.queue?.oldestReady?.waitSeconds == 120, "queue wait remains sampled estimate")
        try require(!fresh.isFresh(at: now.addingTimeInterval(15)), "snapshot expires without a response")
        let tooltip = panelMenuTooltip(resources: total, notice: nil, issueCount: 1)
        try require(tooltip.contains("230%") && tooltip.contains("RSS"), "tooltip includes exact CPU and RAM metrics")
        try require(panelMenuTooltip(resources: total, notice: "Stale sample", issueCount: 1) == "Local Panel — Stale sample",
                    "stale tooltip hides the last recorded values")
        try require(!panelMenuImage(resources: total, fresh: true, dark: true).isTemplate &&
                    panelMenuImage(resources: total, fresh: false, dark: true).isTemplate,
                    "fresh overflow keeps its colors and stale state uses system tint")
        let statusKey = panelStatusImageKey(resources: total, fresh: true, dark: true)
        try require(statusKey == panelStatusImageKey(resources: total, fresh: true, dark: true),
                    "identical status geometry reuses one key")
        try require(statusKey != panelStatusImageKey(resources: total, fresh: false, dark: true),
                    "stale status uses a distinct key")
        try require(statusKey != panelStatusImageKey(resources: total, fresh: true, dark: false),
                    "appearance changes the status key")
        let adjusted = snapshots["customScale"]!.resources
        try require(adjusted.menuScale.cpuPercent == 400 && adjusted.menuScale.memoryGiB == 2.5,
                    "decode the persisted scale in the native snapshot")
        try require(statusKey != panelStatusImageKey(resources: adjusted, fresh: true, dark: true) &&
                    panelMenuImage(resources: adjusted, fresh: true, dark: true).isTemplate,
                    "same readings use the configured arcs and invalidate the cached image")
        try require(panelMenuTooltip(resources: adjusted, notice: nil, issueCount: 0).contains("400%"),
                    "tooltip refreshes with the configured CPU scale")
        let emptyResources = PanelResourceSummary(projects: [], host: fresh.host)
        let stoppedResources = PanelResourceSummary(projects: [fresh.visibleProjects[0]], host: fresh.host)
        try require(emptyResources.cpuPercent == nil && stoppedResources.cpuPercent == 0 &&
                    panelStatusImageKey(resources: emptyResources, fresh: true, dark: true) !=
                    panelStatusImageKey(resources: stoppedResources, fresh: true, dark: true),
                    "known zero load removes the unknown dash")
        try require(!worker.isFresh(at: now.addingTimeInterval(31)), "worker expires independently")
        try require(!worker.queue!.isFresh(at: now.addingTimeInterval(61)), "queue expires independently")
        for key in ["stale", "future", "collectorError", "starting"] {
            try require(!snapshots[key]!.isFresh(at: now), "\(key) cannot look healthy")
        }
        let staleQueue = snapshots["staleQueue"]!.projects[0].services[0].workerTasks!
        try require(staleQueue.isFresh(at: now) && !staleQueue.queue!.isFresh(at: now), "live worker with stale queue")
        let legacy = snapshots["legacy"]!
        try require(legacy.resources.menuScale.cpuPercent == 100 && legacy.resources.menuScale.memoryGiB == 1,
                    "older server snapshots keep the original scales")
        try require(legacy.isFresh(at: now) && legacy.projects[0].services[0].workerTasks == nil, "optional API extensions")
        try require(legacy.projects[0].externalServers == nil, "older snapshots omit external servers")
        try require(legacy.host == nil, "older snapshots without host remain readable")
        try require(legacy.resources.cpuPercent == 230 && legacy.resources.cpuFraction == nil && legacy.resources.incomplete,
                    "missing host keeps raw load without a fabricated share")
        try require(PanelResourceScale(value: 50, capacity: 800).fraction == 0.5, "CPU fills at one core")
        try require(PanelResourceScale(value: 25, capacity: 100).fraction == 0.25 &&
                    PanelResourceScale(value: 100, capacity: 100).fraction == 1, "external CPU ring uses total VPS capacity")
        try require(PanelResourceScale(value: 300, capacity: 800).fraction == 1, "multicore geometry caps without changing raw CPU")
        try require(PanelResourceScale(value: 100, capacity: 800).hue == 120 &&
                    PanelResourceScale(value: 300, capacity: 800).hue == 60 &&
                    PanelResourceScale(value: 450, capacity: 800).hue == 30 &&
                    PanelResourceScale(value: 600, capacity: 800).hue == 0, "same HSL thresholds and interpolation as panel")
        try require(PanelResourceScale(value: 600, capacity: 1600).hue == 60, "RAM yellow at 6 GiB on a 16 GiB host")
        try require(PanelResourceScale(value: 75, capacity: 200).hue == 60, "colors adapt to a smaller host")
        try require(PanelResourceScale(value: nil, capacity: 800).fraction == 0 &&
                    PanelResourceScale(value: nil, capacity: 800).hue == nil, "unavailable data has empty neutral rings")
        try require(PanelResourceScale(value: 50, capacity: nil).fraction == 0.5 &&
                    PanelResourceScale(value: 50, capacity: nil).hue == nil, "missing capacity keeps known fill with neutral color")
        let base = PanelResourceScale(value: 100, capacity: 800)
        let green = PanelResourceScale(value: 200, capacity: 800)
        let yellow = PanelResourceScale(value: 300, capacity: 800)
        let red = PanelResourceScale(value: 600, capacity: 800)
        try require(base.fraction == 1 && base.overflowFraction == 0 && base.overflowZone == nil,
                    "one core fills the outer arc without changing its color")
        try require(green.overflowFraction == 0.2 && green.overflowZone == .green &&
                    yellow.overflowFraction == 0.4 && yellow.overflowZone == .yellow &&
                    red.overflowFraction == 1 && red.overflowZone == .red, "overflow arc grows from base to red")
        try require(PanelResourceScale(value: 600, capacity: 1600).overflowZone == .yellow &&
                    PanelResourceScale(value: 1200, capacity: 1600).overflowZone == .red, "RAM uses host-aware thresholds")
        let noCapacity = PanelResourceScale(value: 200, capacity: nil)
        try require(noCapacity.fraction == 1 && noCapacity.overflowFraction == 0 && noCapacity.overflowZone == nil,
                    "missing host keeps the base scale without inventing warning levels")
        try require(PanelResourceScale(value: 100, capacity: 800, fullScale: 200).fraction == 0.5 &&
                    PanelResourceScale(value: 2, capacity: 16, fullScale: 4).fraction == 0.5,
                    "custom CPU and RAM thresholds set the outer-arc fractions")
        let aboveRed = PanelResourceScale(value: 750, capacity: 800, fullScale: 700)
        try require(aboveRed.overflowFraction == 1 && aboveRed.overflowZone == .red,
                    "overflow is already red when the configured full scale exceeds the red threshold")
        let web = snapshots["web"]!.projects[0].services[0]
        try require(web.browserURL(for: 3048)?.absoluteString == "http://127.0.0.1:3048/dashboard", "frontend port preserves its configured local destination")
        try require(web.browserURL(for: 9999) == nil, "unregistered port is not opened")
        try require(snapshots["webIPv6"]!.projects[0].services[0].browserURL(for: 3048) != nil, "IPv6 loopback web destination")
        for key in ["webRemote", "webCredentials", "webFile", "webWrongPort", "webRelative", "webMissingURL"] {
            try require(snapshots[key]!.projects[0].services[0].browserURL(for: 3048) == nil, "reject unsafe or unrelated destination: \(key)")
        }
        let processTasks = snapshots["processTasks"]!.projects[0].services
        try require(processTasks.map(\.name) == ["Тесты · Bun", "Lint · ESLint", "Проверка типов · TypeScript", "Сборка · Vite"],
                    "process task names reach the native summary unchanged")
        try require(Set(processTasks.map(\.id)).count == 4 && processTasks.allSatisfy { $0.pids.count == 1 },
                    "process task groups retain separate identities and PIDs")
        do {
            _ = try JSONDecoder().decode(PanelSnapshot.self, from: Data("{\"projects\":false}".utf8))
            throw NSError(domain: "MenuContract", code: 1, userInfo: [NSLocalizedDescriptionKey: "invalid API accepted"])
        } catch is DecodingError {}
        print("Native API contract: passed")
    }

    static func require(_ value: Bool, _ message: String) throws {
        if !value { throw NSError(domain: "MenuContract", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
    }
}
