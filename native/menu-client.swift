import AppKit
import Combine

final class PanelRedirectPolicy: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor final class PanelMenuStore: ObservableObject {
    @Published var snapshot: PanelSnapshot?
    @Published var now = Date()
    @Published var connectionError: String?
    @Published var refreshing = false
    @Published var awaitingObservation = true
    private var timer: Timer?
    private var timerSeconds: Double?
    private var request: Task<Void, Never>?
    private var observers: [NSObjectProtocol] = []
    private var sleeping = false
    private let redirectPolicy = PanelRedirectPolicy()
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 4
        configuration.timeoutIntervalForResource = 5
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: configuration, delegate: redirectPolicy, delegateQueue: nil)
    }()

    var fresh: Bool { !awaitingObservation && connectionError == nil && snapshot?.isFresh(at: now) == true }
    var projects: [PanelProject] { snapshot?.visibleProjects ?? [] }
    var issues: [PanelIssue] { snapshot?.issues ?? [] }
    var resources: PanelResourceSummary? { snapshot?.resources }

    var notice: String? {
        if let connectionError { return connectionError }
        if awaitingObservation { return panelText("Ожидаем свежее наблюдение") }
        if snapshot?.error != nil { return panelText("Ошибка сбора. Показано последнее наблюдение") }
        if !fresh { return panelText("Данные устарели. Текущее состояние неизвестно") }
        return nil
    }

    func start() {
        guard timer == nil else { return }
        let center = NSWorkspace.shared.notificationCenter
        observers.append(center.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                self?.sleeping = true
                self?.awaitingObservation = true
                self?.request?.cancel()
            }
        })
        observers.append(center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in
                self?.sleeping = false
                self?.now = Date()
                self?.refresh()
            }
        })
        updateTimer(intervalMs: 5000)
        refresh()
    }

    private func updateTimer(intervalMs: Double) {
        let seconds = [1000.0, 2000, 5000, 10000, 30000].contains(intervalMs) ? intervalMs / 1000 : 5
        // Timer.timeInterval is not guaranteed to keep the requested value; track it ourselves
        // so the 1 s refresh is not re-created on every response.
        guard timerSeconds != seconds else { return }
        timerSeconds = seconds
        timer?.invalidate()
        let timer = Timer(timeInterval: seconds, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.now = Date(); self?.refresh() }
        }
        timer.tolerance = min(0.5, seconds / 10)
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func refresh() {
        guard request == nil, !sleeping else { return }
        if !refreshing { refreshing = true }
        request = Task { [weak self] in
            guard let self else { return }
            defer {
                self.request = nil
                if self.refreshing { self.refreshing = false }
            }
            do {
                var request = URLRequest(url: URL(string: "http://127.0.0.1:8480/api/snapshot")!)
                request.setValue(panelLanguage, forHTTPHeaderField: "Accept-Language")
                let (data, response) = try await session.data(for: request)
                try Task.checkCancellation()
                guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                    setConnectionError(panelText("Панель не вернула снимок. Повторим подключение"))
                    return
                }
                snapshot = try JSONDecoder().decode(PanelSnapshot.self, from: data)
                updateTimer(intervalMs: snapshot!.intervalMs)
                if connectionError != nil { connectionError = nil }
                if awaitingObservation { awaitingObservation = false }
            } catch is CancellationError {
            } catch let error as URLError where error.code == .cancelled {
            } catch is DecodingError {
                setConnectionError(panelText("Формат данных панели изменился. Обновите приложение"))
            } catch {
                setConnectionError(panelText("Нет связи с Local Panel. Повторим подключение"))
            }
        }
    }

    private func setConnectionError(_ message: String) {
        if connectionError != message { connectionError = message }
    }

    func stop() {
        timer?.invalidate(); timer = nil; timerSeconds = nil
        request?.cancel()
        session.invalidateAndCancel()
        for observer in observers { NSWorkspace.shared.notificationCenter.removeObserver(observer) }
        observers.removeAll()
    }
}
