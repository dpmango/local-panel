import Foundation

func panelResolveLanguage(_ preferences: [String]) -> String {
    let supported = ["en", "ru", "zh-CN", "de", "es", "fr", "ja", "pt-BR"]
    for preference in preferences {
        let tag = preference.replacingOccurrences(of: "_", with: "-").lowercased()
        if let exact = supported.first(where: { $0.lowercased() == tag }) { return exact }
        if let base = supported.first(where: { $0.split(separator: "-").first?.lowercased() == tag.split(separator: "-").first?.lowercased() }) { return base }
    }
    return "en"
}
let panelLanguage = panelResolveLanguage(Locale.preferredLanguages)
private func panelCatalog(_ language: String) -> [String: String] {
    guard let url = Bundle.main.url(forResource: "system-" + language, withExtension: "json"),
          let data = try? Data(contentsOf: url),
          let values = try? JSONDecoder().decode([String: String].self, from: data) else { return [:] }
    return values
}
private let panelEnglish = panelCatalog("en")
private let panelTranslations = panelCatalog(panelLanguage)
private let panelPlaceholder = try! NSRegularExpression(pattern: #"\{(\w+)\}"#)
private let panelTemplates: [(String, NSRegularExpression, [String])] = panelEnglish.keys.filter { $0.contains("{") }.sorted {
    $0.count > $1.count
}.compactMap { key in
    let source = key as NSString
    let matches = panelPlaceholder.matches(in: key, range: NSRange(location: 0, length: source.length))
    guard !matches.isEmpty else { return nil }
    var pattern = "^", cursor = 0, names: [String] = []
    for match in matches {
        pattern += NSRegularExpression.escapedPattern(for: source.substring(with: NSRange(location: cursor, length: match.range.location - cursor))) + "([\\s\\S]*?)"
        names.append(source.substring(with: match.range(at: 1)))
        cursor = match.range.location + match.range.length
    }
    pattern += NSRegularExpression.escapedPattern(for: source.substring(from: cursor)) + "$"
    return (key, try! NSRegularExpression(pattern: pattern), names)
}

func panelInterpolate(_ value: String, parameters: [String: String]) -> String {
    let source = value as NSString
    let result = NSMutableString(string: value)
    for match in panelPlaceholder.matches(in: value, range: NSRange(location: 0, length: source.length)).reversed() {
        let name = source.substring(with: match.range(at: 1))
        if let replacement = parameters[name] { result.replaceCharacters(in: match.range, with: replacement) }
    }
    return result as String
}

func panelText(_ message: String) -> String {
    if panelLanguage == "ru" { return message }
    if let exact = panelTranslations[message] ?? panelEnglish[message] { return exact }
    let source = message as NSString
    for (key, pattern, names) in panelTemplates {
        guard let match = pattern.firstMatch(in: message, range: NSRange(location: 0, length: source.length)) else { continue }
        let parameters = Dictionary(uniqueKeysWithValues: names.enumerated().map { index, name in
            (name, source.substring(with: match.range(at: index + 1)))
        })
        return panelInterpolate(panelTranslations[key] ?? panelEnglish[key] ?? key, parameters: parameters)
    }
    return message
}


struct PanelSnapshot: Decodable {
    let scannedAt: String?
    let intervalMs: Double
    let error: String?
    let projects: [PanelProject]
    let projectOrder: [String]?
    let host: PanelHost?
    let menuScale: PanelMenuScale?

    func isFresh(at now: Date) -> Bool {
        guard error == nil, let stamp = panelDate(scannedAt) else { return false }
        let age = now.timeIntervalSince(stamp)
        return age >= -5 && age < max(15, intervalMs * 3 / 1000)
    }

    private var orderedProjects: [PanelProject] {
        let order = projectOrder ?? []
        // firstIndex(of:) inside the comparator made sorting quadratic; the map keeps it O(n log n).
        var position: [String: Int] = [:]
        for (index, id) in order.enumerated() where position[id] == nil { position[id] = index }
        return projects.filter { $0.hidden != true }.sorted {
            let a = position[$0.id] ?? order.count
            let b = position[$1.id] ?? order.count
            return a == b ? $0.name.localizedStandardCompare($1.name) == .orderedAscending : a < b
        }
    }

    var visibleProjects: [PanelProject] { orderedProjects.filter { $0.archived != true } }
    func projects(for filter: PanelProjectFilter) -> [PanelProject] {
        filter == .active ? visibleProjects.filter { $0.isRunning || $0.hasExternalServers } : orderedProjects
    }

    var issues: [PanelIssue] { visibleProjects.flatMap { $0.issues ?? [] } }
    var resources: PanelResourceSummary {
        PanelResourceSummary(projects: visibleProjects, host: host, menuScale: menuScale ?? .standard)
    }
}

struct PanelMenuScale: Decodable {
    let cpuPercent: Double
    let memoryGiB: Double

    static let standard = PanelMenuScale(cpuPercent: 100, memoryGiB: 1)
}

struct PanelResourceSummary {
    let host: PanelHost?
    let menuScale: PanelMenuScale
    let projectCount: Int
    let knownCount: Int
    let runningCount: Int
    let cpuPercent: Double?
    let memoryBytes: Double?
    let cpuFraction: Double?
    let memoryFraction: Double?

    init(projects: [PanelProject], host: PanelHost?, menuScale: PanelMenuScale = .standard) {
        self.host = host
        self.menuScale = menuScale
        let known = projects.filter { $0.status != "unknown" }
        let running = known.filter(\.isRunning)
        projectCount = projects.count
        knownCount = known.count
        runningCount = running.count
        cpuPercent = known.isEmpty ? nil : running.reduce(0) { $0 + $1.cpuPercent }
        memoryBytes = known.isEmpty ? nil : running.reduce(0) { $0 + $1.memoryBytes }
        if let cpuPercent, let host, host.cpuCount > 0 {
            cpuFraction = max(0, cpuPercent / (host.cpuCount * 100))
        } else { cpuFraction = nil }
        if let memoryBytes, let host, host.memoryBytes > 0 {
            memoryFraction = max(0, memoryBytes / host.memoryBytes)
        } else { memoryFraction = nil }
    }

    var incomplete: Bool { knownCount < projectCount || cpuFraction == nil || memoryFraction == nil }
}

enum PanelProjectFilter: String, CaseIterable {
    case active, all
    var title: String { self == .active ? panelText("Работающие") : panelText("Все, включая архив") }
}

struct PanelHost: Decodable {
    let cpuCount: Double
    let memoryBytes: Double
}

struct PanelResourceScale {
    enum OverflowZone { case green, yellow, red }

    let fraction: Double
    let hue: Double?
    let overflowFraction: Double
    let overflowZone: OverflowZone?

    init(value: Double?, capacity: Double?, fullScale: Double = 100) {
        fraction = min(1, max(0, (value ?? 0) / fullScale))
        guard let value, let capacity, capacity > 0 else {
            hue = nil
            overflowFraction = 0
            overflowZone = nil
            return
        }
        let green = min(fullScale, capacity / 8), yellow = capacity * 3 / 8, red = capacity * 3 / 4
        if value > fullScale {
            overflowFraction = value >= red ? 1 : (value - fullScale) / (red - fullScale)
            overflowZone = value >= red ? .red : value >= yellow ? .yellow : .green
        } else {
            overflowFraction = 0
            overflowZone = nil
        }
        if value <= green { hue = 120 }
        else if value <= yellow { hue = (120 - 60 * (value - green) / (yellow - green)).rounded() }
        else { hue = (60 - 60 * min(1, (value - yellow) / (red - yellow))).rounded() }
    }
}

struct PanelIssue: Decodable, Identifiable {
    let id: String
    let message: String
    let level: String
}

struct PanelProject: Decodable, Identifiable {
    let id: String
    let name: String
    let status: String
    let cpuPercent: Double
    let memoryBytes: Double
    let services: [PanelService]
    let externalServers: [PanelExternalServer]?
    let favorite: Bool?
    let hidden: Bool?
    let archived: Bool?
    let issues: [PanelIssue]?

    var isRunning: Bool { services.contains { !$0.pids.isEmpty } }
    var hasExternalServers: Bool { externalServers?.isEmpty == false }
}

struct PanelExternalServer: Decodable, Identifiable {
    let id: String
    let name: String
    let status: String
    let checkedAt: String?
    let dashboardUrl: String?
    let hostMetrics: PanelExternalHostMetrics?
    let units: [PanelExternalUnit]

    var dashboardURL: URL? {
        guard let dashboardUrl, let components = URLComponents(string: dashboardUrl),
              components.scheme == "http", components.host == "127.0.0.1",
              components.user == nil, components.password == nil, components.query == nil,
              components.fragment == nil else { return nil }
        return components.url
    }
}

struct PanelExternalHostMetrics: Decodable {
    let cpuCount: Int?
    let cpuPercent: Double?
    let usedMemoryBytes: Double?
    let totalMemoryBytes: Double?
}

struct PanelExternalUnit: Decodable, Identifiable {
    let id: String
    let name: String
    let status: String
    let pid: Int?
    let memoryBytes: Double?
    let workingSetBytes: Double?
    let cpuPercent: Double?
}

struct PanelService: Decodable, Identifiable {
    let id: String
    let name: String
    let runtime: String
    let status: String
    let pids: [Int]
    let cpuPercent: Double
    let memoryBytes: Double
    let endpoints: [PanelEndpoint]
    let url: String?
    let expected: String?
    let activity: PanelActivity?
    let issues: [PanelIssue]?
    let workerTasks: PanelWorkerTasks?

    var secondary: Bool {
        pids.isEmpty && expected == "manual" && workerTasks == nil && (issues ?? []).isEmpty
    }

    func browserURL(for port: Int) -> URL? {
        guard (1...65535).contains(port), endpoints.contains(where: { $0.port == port }),
              let url, let components = URLComponents(string: url),
              let scheme = components.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = components.host?.lowercased(), ["127.0.0.1", "localhost", "::1", "[::1]"].contains(host),
              components.user == nil, components.password == nil,
              (components.port ?? (scheme == "https" ? 443 : 80)) == port else { return nil }
        return components.url
    }
}

struct PanelEndpoint: Decodable { let port: Int }
struct PanelActivity: Decodable {
    let state: String
    let lastSuccessAt: String?
    let detail: String
}

struct PanelWorkerTasks: Decodable {
    let state: String
    let sampledAt: String?
    let error: String?
    let activeJobs: [PanelWorkerTask]
    let longestJobId: String?
    let lastProgressAt: String?
    let queue: PanelQueue?

    func isFresh(at now: Date) -> Bool {
        state == "available" && freshSample(sampledAt, at: now, limit: 30)
    }
}

struct PanelWorkerTask: Decodable, Identifiable {
    let id: String
    let kind: String
    let attempt: Int
    let startedAt: String?
    let lastProgressAt: String?
    let progressKind: String?
    let pause: PanelPause?
}

struct PanelPause: Decodable {
    let reason: String
    let until: String
}

struct PanelQueue: Decodable {
    let state: String
    let sampledAt: String
    let readyCount: Int?
    let plannedCount: Int?
    let oldestReady: PanelOldestJob?
    let planned: [PanelPlannedWait]

    func isFresh(at now: Date) -> Bool {
        state == "available" && freshSample(sampledAt, at: now, limit: 60)
    }
}

struct PanelOldestJob: Decodable {
    let id: String
    let kind: String
    let readySince: String
    let waitSeconds: Double
}

struct PanelPlannedWait: Decodable {
    let reason: String
    let count: Int
    let until: String?
}

// Every age label and freshness check asks for the same few ISO timestamps once per second.
// ISO8601DateFormatter parsing costs far more than a dictionary lookup.
private let panelDateCacheLock = NSLock()
private var panelDateCache: [String: Date] = [:]

func panelDate(_ value: String?) -> Date? {
    guard let value else { return nil }
    panelDateCacheLock.lock()
    defer { panelDateCacheLock.unlock() }
    if let cached = panelDateCache[value] { return cached }
    guard let date = fractionalISO.date(from: value) ?? plainISO.date(from: value) else { return nil }
    if panelDateCache.count >= 256 { panelDateCache.removeAll(keepingCapacity: true) }
    panelDateCache[value] = date
    return date
}

private let fractionalISO: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
}()
private let plainISO = ISO8601DateFormatter()

private func freshSample(_ stamp: String?, at now: Date, limit: TimeInterval) -> Bool {
    guard let date = panelDate(stamp) else { return false }
    let age = now.timeIntervalSince(date)
    return age >= -5 && age <= limit
}

func panelDuration(_ seconds: Double?) -> String {
    guard let seconds, seconds.isFinite else { return panelText("нет данных") }
    let value = max(0, Int(seconds))
    if value < 60 { return panelText("\(value) с") }
    if value < 3600 { return panelText("\(value / 60) мин \(value % 60) с") }
    return panelText("\(value / 3600) ч \(value % 3600 / 60) мин")
}

func panelAge(_ stamp: String?, now: Date) -> String {
    guard let date = panelDate(stamp) else { return panelText("нет данных") }
    return panelText("\(panelDuration(now.timeIntervalSince(date))) назад")
}

func panelMoment(_ stamp: String?) -> String {
    guard let date = panelDate(stamp) else { return panelText("срок не определён") }
    return date.formatted(.dateTime.locale(Locale(identifier: panelLanguage)).day().month().hour().minute())
}

func panelCPU(_ value: Double) -> String {
    value.formatted(.number.locale(Locale(identifier: panelLanguage)).precision(.fractionLength(0...1))) + "%"
}

func panelMemory(_ bytes: Double) -> String {
    if bytes < 1_073_741_824 { return panelText("\(Int((bytes / 1_048_576).rounded())) МБ") }
    return (bytes / 1_073_741_824).formatted(.number.locale(Locale(identifier: panelLanguage)).precision(.fractionLength(0...1))) + panelText(" ГБ")
}

func panelJobName(_ code: String) -> String {
    ["source.collect": panelText("Сбор"), "source.survey": panelText("Обзор источника"),
     "source.resolve": panelText("Подготовка источника"), "source.discover": panelText("Поиск источников"),
     "source.preview": panelText("Предпросмотр источника"), "intent.classify": panelText("Анализ"),
     "intent.classify_batch": panelText("Анализ"), "inbox.receive": panelText("Получение входящих"),
     "inbox.dialogs.sync": panelText("Синхронизация диалогов"), "inbox.history.sync": panelText("Синхронизация истории"),
     "account.check": panelText("Проверка аккаунта"), "account.updates.connect": panelText("Подключение обновлений")][code] ?? code
}

func panelReason(_ code: String) -> String {
    ["scheduled": panelText("Запланировано на позже"), "app_paused": panelText("Пауза приложения"),
     "account_busy": panelText("Аккаунт занят"), "source_pause": panelText("Межисточниковая пауза"),
     "work_window": panelText("Ожидание рабочего окна"), "retry_backoff": panelText("Пауза перед повтором"),
     "telegram_limit": panelText("Ограничение Telegram"), "recovery_wait": panelText("Восстановление связи"),
     "onboarding_priority": panelText("Приоритет подготовки аккаунта"), "model_capacity": panelText("Ожидание слота модели"),
     "comment_page": panelText("Пауза между страницами"), "network_retry": panelText("Повтор сетевого запроса"),
     "planned_wait": panelText("Плановое ожидание")][code] ?? code
}
