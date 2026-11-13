import Foundation

struct PanelSnapshot: Decodable {
    let scannedAt: String?
    let intervalMs: Double
    let error: String?
    let projects: [PanelProject]
    let projectOrder: [String]?
    let host: PanelHost?

    func isFresh(at now: Date) -> Bool {
        guard error == nil, let stamp = panelDate(scannedAt) else { return false }
        let age = now.timeIntervalSince(stamp)
        return age >= -5 && age < max(15, intervalMs * 3 / 1000)
    }

    private var orderedProjects: [PanelProject] {
        let order = projectOrder ?? []
        return projects.filter { $0.hidden != true }.sorted {
            let a = order.firstIndex(of: $0.id) ?? order.count
            let b = order.firstIndex(of: $1.id) ?? order.count
            return a == b ? $0.name.localizedStandardCompare($1.name) == .orderedAscending : a < b
        }
    }

    var visibleProjects: [PanelProject] { orderedProjects.filter { $0.archived != true } }
    func projects(for filter: PanelProjectFilter) -> [PanelProject] {
        filter == .active ? visibleProjects.filter(\.isRunning) : orderedProjects
    }

    var issues: [PanelIssue] { visibleProjects.flatMap { $0.issues ?? [] } }
    var resources: PanelResourceSummary { PanelResourceSummary(projects: visibleProjects, host: host) }
}

struct PanelResourceSummary {
    let host: PanelHost?
    let projectCount: Int
    let knownCount: Int
    let runningCount: Int
    let cpuPercent: Double?
    let memoryBytes: Double?
    let cpuFraction: Double?
    let memoryFraction: Double?

    init(projects: [PanelProject], host: PanelHost?) {
        self.host = host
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
    var title: String { self == .active ? "Работающие" : "Все, включая архив" }
}

struct PanelHost: Decodable {
    let cpuCount: Double
    let memoryBytes: Double
}

struct PanelResourceScale {
    let fraction: Double
    let hue: Double?

    var monochromeRings: [Double] {
        [fraction, min(1, max(0, (120 - (hue ?? 120)) / 60)), min(1, max(0, (60 - (hue ?? 120)) / 60))]
    }

    init(value: Double?, capacity: Double?) {
        fraction = min(1, max(0, (value ?? 0) / 100))
        guard let value, let capacity, capacity > 0 else { hue = nil; return }
        let green = min(100, capacity / 8), yellow = capacity * 3 / 8, red = capacity * 3 / 4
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
    let favorite: Bool?
    let hidden: Bool?
    let archived: Bool?
    let issues: [PanelIssue]?

    var isRunning: Bool { services.contains { !$0.pids.isEmpty } }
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

func panelDate(_ value: String?) -> Date? {
    guard let value else { return nil }
    return fractionalISO.date(from: value) ?? plainISO.date(from: value)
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
    guard let seconds, seconds.isFinite else { return "нет данных" }
    let value = max(0, Int(seconds))
    if value < 60 { return "\(value) с" }
    if value < 3600 { return "\(value / 60) мин \(value % 60) с" }
    return "\(value / 3600) ч \(value % 3600 / 60) мин"
}

func panelAge(_ stamp: String?, now: Date) -> String {
    guard let date = panelDate(stamp) else { return "нет данных" }
    return "\(panelDuration(now.timeIntervalSince(date))) назад"
}

func panelMoment(_ stamp: String?) -> String {
    guard let date = panelDate(stamp) else { return "срок не определён" }
    return date.formatted(.dateTime.locale(Locale(identifier: "ru_RU")).day().month().hour().minute())
}

func panelCPU(_ value: Double) -> String {
    value.formatted(.number.locale(Locale(identifier: "ru_RU")).precision(.fractionLength(0...1))) + "%"
}

func panelMemory(_ bytes: Double) -> String {
    if bytes < 1_073_741_824 { return "\(Int((bytes / 1_048_576).rounded())) МБ" }
    return (bytes / 1_073_741_824).formatted(.number.locale(Locale(identifier: "ru_RU")).precision(.fractionLength(0...1))) + " ГБ"
}

func panelJobName(_ code: String) -> String {
    ["source.collect": "Сбор сообщений и комментариев", "source.survey": "Обзор источника",
     "source.resolve": "Подготовка источника", "source.discover": "Поиск источников",
     "source.preview": "Предпросмотр источника", "intent.classify": "Анализ сообщения",
     "intent.classify_batch": "Анализ сообщений", "inbox.receive": "Получение входящих",
     "inbox.dialogs.sync": "Синхронизация диалогов", "inbox.history.sync": "Синхронизация истории",
     "account.check": "Проверка аккаунта", "account.updates.connect": "Подключение обновлений"][code] ?? code
}

func panelReason(_ code: String) -> String {
    ["scheduled": "Запланировано на позже", "app_paused": "Пауза приложения",
     "account_busy": "Аккаунт занят", "source_pause": "Межисточниковая пауза",
     "work_window": "Ожидание рабочего окна", "retry_backoff": "Пауза перед повтором",
     "telegram_limit": "Ограничение Telegram", "recovery_wait": "Восстановление связи",
     "onboarding_priority": "Приоритет подготовки аккаунта", "model_capacity": "Ожидание слота модели",
     "comment_page": "Пауза между страницами", "network_retry": "Повтор сетевого запроса",
     "planned_wait": "Плановое ожидание"][code] ?? code
}
