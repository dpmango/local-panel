import SwiftUI
import AppKit

struct PanelMenuView: View {
    @ObservedObject var store: PanelMenuStore
    @Environment(\.colorScheme) private var colorScheme
    @AppStorage("favoritesOnly") private var favoritesOnly = false
    @State private var expandedProjects = Set<String>()
    @State private var showAllIssues = false
    @State private var projectFilter: PanelProjectFilter = .active

    private var projects: [PanelProject] {
        (store.snapshot?.projects(for: projectFilter) ?? []).filter { !favoritesOnly || $0.favorite == true }
    }

    var body: some View {
        VStack(spacing: 0) {
            header.padding(.horizontal, 22).padding(.vertical, 16)
            Divider().padding(.horizontal, 22)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let notice = store.notice {
                        Label(notice, systemImage: "exclamationmark.circle")
                            .font(.callout).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                            .background(.primary.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
                    }
                    if store.fresh, !store.issues.isEmpty { issues }
                    if projects.isEmpty {
                        Text(store.snapshot == nil ? panelText("Подключаемся к локальной панели…") :
                             favoritesOnly ? panelText("Нет подходящих избранных проектов") :
                             projectFilter == .active ? panelText("Работающих проектов нет") : panelText("Проекты не найдены"))
                            .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(28)
                    }
                    ForEach(projects) { project in
                        DisclosureGroup(isExpanded: Binding(
                            get: { expandedProjects.contains(project.id) },
                            set: { if $0 { expandedProjects.insert(project.id) } else { expandedProjects.remove(project.id) } }
                        )) {
                            if let servers = project.externalServers, !servers.isEmpty {
                                PanelExternalServersView(servers: servers, fresh: store.fresh, now: store.now)
                                    .padding(.leading, 14).padding(.top, 4)
                            }
                            VStack(alignment: .leading, spacing: 0) {
                                Text(panelText("Компоненты")).font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.bottom, 4)
                                let primary = project.services.filter { !$0.secondary }
                                ForEach(Array(primary.enumerated()), id: \.element.id) { index, service in
                                    if index > 0 { Divider().padding(.bottom, primary[index - 1].workerTasks == nil ? 0 : 8) }
                                    PanelServiceView(service: service, fresh: store.fresh, now: store.now, host: store.snapshot?.host)
                                }
                                let secondary = project.services.filter(\.secondary)
                                if !secondary.isEmpty {
                                    DisclosureGroup(panelText("Другие остановленные компоненты: \(secondary.count)")) {
                                        ForEach(Array(secondary.enumerated()), id: \.element.id) { index, service in
                                            if index > 0 { Divider() }
                                            PanelServiceView(service: service, fresh: store.fresh, now: store.now, host: store.snapshot?.host)
                                        }
                                    }.disclosureGroupStyle(PanelDisclosureStyle(details: true)).font(.caption).padding(.top, 8)
                                }
                            }.padding(10).background(.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
                                .padding(.leading, 14).padding(.top, 4)
                        } label: {
                            projectLabel(project)
                        }
                        .disclosureGroupStyle(PanelDisclosureStyle())
                    }
                    Text(panelMenuLegend(store.snapshot?.menuScale ?? .standard))
                        .font(.caption).foregroundStyle(.secondary).padding(.top, 4)
                }.padding(.horizontal, 22).padding(.vertical, 12)
            }
            Divider().padding(.horizontal, 22)
            HStack {
                Button(panelText("Открыть панель"), systemImage: "arrow.up.right.square") {
                    NSWorkspace.shared.open(URL(string: "http://127.0.0.1:8480/")!)
                }
                .buttonStyle(.bordered)
                Spacer()
                Button(panelText("Выйти")) { NSApplication.shared.terminate(nil) }
                    .buttonStyle(.borderless).keyboardShortcut("q")
            }.font(.callout).padding(.horizontal, 22).padding(.vertical, 12)
        }
        .frame(width: 480, height: 640)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(panelText("Проекты")).font(.title3.weight(.semibold))
                    Text(panelText("Наблюдение: \(panelAge(store.snapshot?.scannedAt, now: store.now))"))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                HStack(spacing: 6) {
                    HStack(spacing: 1) {
                        headerButton(panelText("Работающие проекты"), icon: "play.circle", selected: projectFilter == .active) { projectFilter = .active }
                        headerButton(panelText("Все проекты, включая архив"), icon: "square.grid.2x2", selected: projectFilter == .all) { projectFilter = .all }
                        headerButton(panelText("Только избранные"), icon: favoritesOnly ? "star.fill" : "star", selected: favoritesOnly) { favoritesOnly.toggle() }
                    }
                    .padding(3)
                    .background(.primary.opacity(0.055), in: Capsule())
                    headerButton(panelText("Обновить сводку"), icon: "arrow.clockwise") { store.refresh() }
                        .disabled(store.refreshing).keyboardShortcut("r")
                }.accessibilityElement(children: .contain).accessibilityLabel(panelText("Фильтры проектов и обновление"))
            }
            HStack(spacing: 20) {
                let resources = store.resources
                metric(panelText("Работают"), store.fresh ? "\(resources?.runningCount ?? 0) / \(resources?.projectCount ?? 0)" : "—")
                Spacer()
                VStack(alignment: .trailing, spacing: 5) {
                    Text(resources?.incomplete == true ? panelText("CPU / RAM проектов Mac · неполные данные") : panelText("CPU / RAM проектов Mac"))
                        .font(.caption).foregroundStyle(.secondary)
                    PanelResources(cpu: resources?.cpuPercent ?? 0, memory: resources?.memoryBytes ?? 0,
                                   available: store.fresh && resources?.cpuPercent != nil, host: store.snapshot?.host,
                                   statusImage: panelMenuImage(resources: resources, fresh: store.fresh, dark: colorScheme == .dark),
                                   statusHelp: panelMenuLegend(resources?.menuScale ?? .standard))
                }
            }
        }
    }

    private func headerButton(_ title: String, icon: String, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 14, weight: .medium))
                .frame(width: 29, height: 29)
                .contentShape(Circle())
        }
        .buttonStyle(.borderless)
        .foregroundStyle(selected ? .primary : .secondary)
        .background(.primary.opacity(selected ? 0.14 : 0), in: Circle())
        .help(title).accessibilityLabel(title).accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var issues: some View {
        VStack(alignment: .leading, spacing: 7) {
            Label(panelText("Требуют внимания: \(store.issues.count)"), systemImage: "exclamationmark.triangle.fill")
                .font(.callout.weight(.semibold)).foregroundStyle(.orange)
            ForEach(showAllIssues ? store.issues : Array(store.issues.prefix(3))) { issue in
                Text(issue.message).font(.callout).textSelection(.enabled)
            }
            if store.issues.count > 3 {
                Button(showAllIssues ? panelText("Свернуть") : panelText("Показать все")) { showAllIssues.toggle() }.buttonStyle(.borderless)
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 12))
    }

    private func projectLabel(_ project: PanelProject) -> some View {
        HStack(spacing: 10) {
            PanelStatus(status: project.status, fresh: store.fresh, hasIssues: !(project.issues ?? []).isEmpty)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 5) {
                    Text(project.name).font(.body.weight(.semibold)).lineLimit(1)
                    if project.favorite == true { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.secondary) }
                }
                Text((store.fresh ? panelStatusName(project.status) : panelText("Последнее наблюдение"))
                    + (project.archived == true ? panelText(" · В архиве") : "")
                    + (project.hasExternalServers ? " · External" : ""))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                if project.hasExternalServers { Text("Mac").font(.caption2).foregroundStyle(.secondary) }
                PanelResources(cpu: project.cpuPercent, memory: project.memoryBytes,
                               available: store.fresh && project.status != "unknown" && project.isRunning, host: store.snapshot?.host)
            }
        }.padding(.leading, 2)
    }
}

private struct PanelDisclosureStyle: DisclosureGroupStyle {
    var details = false
    func makeBody(configuration: Configuration) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                configuration.isExpanded.toggle()
            } label: {
                HStack(spacing: 8) {
                    configuration.label.frame(maxWidth: .infinity, alignment: .leading)
                    if details {
                        Image(systemName: configuration.isExpanded ? "chevron.down" : "chevron.right")
                            .font(.caption2.weight(.semibold)).foregroundStyle(Color.accentColor)
                    }
                }
                    .padding(.vertical, details ? 8 : 7).padding(.horizontal, details ? 9 : 2)
                    .background(details ? Color.primary.opacity(0.045) : .clear, in: RoundedRectangle(cornerRadius: 8))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(configuration.isExpanded ? panelText("Развёрнуто") : panelText("Свёрнуто"))
            .accessibilityHint(configuration.isExpanded ? panelText("Свернуть подробности") : panelText("Раскрыть подробности"))
            if configuration.isExpanded {
                configuration.content.padding(.top, details ? 8 : 0).padding(.horizontal, details ? 9 : 0)
            }
        }
    }
}

private struct PanelResources: View {
    let cpu: Double
    let memory: Double
    let available: Bool
    let host: PanelHost?
    var statusImage: NSImage? = nil
    var statusHelp: String? = nil

    var body: some View {
        HStack(spacing: 7) {
            if let statusImage {
                Image(nsImage: statusImage).renderingMode(statusImage.isTemplate ? .template : .original)
                    .frame(width: 24, height: 24)
            } else {
                let cpuScale = PanelResourceScale(value: available ? cpu : nil, capacity: host.map { $0.cpuCount * 100 })
                let memoryScale = PanelResourceScale(value: available ? memory / 1_073_741_824 * 100 : nil,
                                                      capacity: host.map { $0.memoryBytes / 1_073_741_824 * 100 })
                ZStack {
                    panelResourceRing(cpuScale, diameter: 20)
                    panelResourceRing(memoryScale, diameter: 13)
                }.frame(width: 24, height: 24)
            }
            VStack(alignment: .trailing, spacing: 3) {
                Text(available ? panelCPU(cpu) : "—").foregroundStyle(.primary)
                Text(available ? panelMemory(memory) : "—").foregroundStyle(.secondary)
            }
        }.font(.caption.monospacedDigit()).fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(available ? "CPU \(panelCPU(cpu)), RAM \(panelMemory(memory))" : panelText("Нет текущих данных о нагрузке"))
            .help(statusHelp ?? panelText("Внешнее кольцо: CPU, 100% = одно ядро. Внутреннее: RAM, полный круг = 1 ГБ. Цвет зависит от ресурсов Mac."))
    }
}

private func panelResourceRing(_ scale: PanelResourceScale, diameter: CGFloat) -> some View {
    ZStack {
        Circle().stroke(.primary.opacity(0.1), lineWidth: 2)
        if scale.fraction > 0 {
            // HSL(…,60%,60%) панели переведён в HSB для SwiftUI.
            let color = scale.hue.map { Color(hue: $0 / 360, saturation: 0.48 / 0.84, brightness: 0.84) } ?? .secondary
            Circle().trim(from: 0, to: scale.fraction).stroke(color, lineWidth: 2).rotationEffect(.degrees(-90))
        }
    }.frame(width: diameter, height: diameter)
}

private struct PanelExternalServersView: View {
    let servers: [PanelExternalServer]
    let fresh: Bool
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("External").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            ForEach(servers) { server in
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(server.name).font(.callout.weight(.semibold))
                        if let url = server.dashboardURL {
                            Link(destination: url) {
                                Label("Grafana", systemImage: "arrow.up.right.square")
                            }.font(.caption)
                        }
                        Spacer(minLength: 4)
                        Text(serverStatus(server))
                            .font(.caption)
                            .foregroundStyle(fresh && server.status == "unavailable" ? Color.orange : Color.secondary)
                    }.padding(.bottom, 3)
                    if let metrics = server.hostMetrics {
                        let cpu = fresh ? metrics.cpuPercent : nil
                        let cores = fresh ? metrics.cpuCount.map { " (\($0) vCPU)" } ?? "" : ""
                        let used = fresh ? metrics.usedMemoryBytes.map(panelMemory) : nil
                        let total = fresh ? metrics.totalMemoryBytes.map(panelMemory) : nil
                        HStack(spacing: 8) {
                            Text("Prometheus · " + panelText("CPU за 5 мин") + cores + " \(cpu.map(panelCPU) ?? "—") · RAM \(used ?? "—") / \(total ?? "—")")
                                .font(.caption).foregroundStyle(.secondary)
                            Spacer(minLength: 0)
                            externalCPURing(cpu)
                        }.padding(.bottom, 5)
                    }
                    ForEach(server.units) { unit in
                        let available = fresh && server.status == "reachable"
                        Divider()
                        HStack(spacing: 8) {
                            PanelStatus(status: unit.status, fresh: available, hasIssues: false, service: true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(unit.name).font(.callout.weight(.medium)).help(unit.id)
                                HStack(spacing: 5) {
                                    Text(available ? panelStatusName(unit.status, service: true) : panelText("Нет данных"))
                                    if available, let pid = unit.pid { Text("· PID \(String(pid))") }
                                }.font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            if available {
                                VStack(alignment: .trailing, spacing: 2) {
                                    if let cpu = unit.cpuPercent { Text("CPU " + panelCPU(cpu)) }
                                    if let bytes = unit.workingSetBytes ?? unit.memoryBytes {
                                        Text(panelMemory(bytes) + " " + (unit.workingSetBytes == nil ? "cgroup RAM" : panelText("Рабочая память")))
                                    }
                                }.font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                                if let cpu = unit.cpuPercent { externalCPURing(cpu) }
                            }
                        }.padding(.vertical, 5)
                    }
                }
            }
        }.padding(10).background(.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
    }

    private func externalCPURing(_ cpu: Double?) -> some View {
        panelResourceRing(PanelResourceScale(value: cpu, capacity: 100), diameter: 20)
            .accessibilityHidden(true)
    }

    private func serverStatus(_ server: PanelExternalServer) -> String {
        guard fresh else { return panelText("Нет свежих данных") }
        switch server.status {
        case "checking": return panelText("Проверяем…")
        case "reachable":
            let label = panelText("SSH доступен")
            return server.checkedAt == nil ? label : label + " · " + panelAge(server.checkedAt, now: now)
        default: return panelText("Нет данных по SSH")
        }
    }
}

private struct PanelServiceView: View {
    let service: PanelService
    let fresh: Bool
    let now: Date
    let host: PanelHost?
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 8) {
                PanelStatus(status: service.status, fresh: fresh, hasIssues: !(service.issues ?? []).isEmpty, service: true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(service.name).font(.callout.weight(.medium))
                    HStack(spacing: 5) {
                        Text(fresh ? panelStatusName(service.status, service: true) : panelText("Последнее наблюдение"))
                        Text("· \(service.runtime)")
                        ForEach(service.endpoints, id: \.port) { endpoint in
                            if fresh, !service.pids.isEmpty, let url = service.browserURL(for: endpoint.port) {
                                Link(":\(String(endpoint.port))", destination: url)
                                    .foregroundStyle(Color.accentColor)
                                    .help(url.absoluteString)
                                    .accessibilityLabel(panelText("Открыть \(service.name) на порту \(String(endpoint.port))"))
                            } else { Text(":\(String(endpoint.port))") }
                        }
                    }.font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                PanelResources(cpu: service.cpuPercent, memory: service.memoryBytes,
                               available: fresh && service.status != "unknown" && !service.pids.isEmpty, host: host)
            }
            if fresh {
                ForEach(service.issues ?? []) { issue in
                    Text(issue.message).font(.caption).foregroundStyle(.orange).textSelection(.enabled)
                }
                if let activity = service.activity {
                    if ["stale", "unknown"].contains(activity.state), (service.issues ?? []).isEmpty {
                        Text(activity.detail).font(.caption).foregroundStyle(.orange)
                    }
                    if service.workerTasks == nil, let success = activity.lastSuccessAt {
                        Text(panelText("Последний успех: \(panelAge(success, now: now))")).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if let tasks = service.workerTasks {
                PanelWorkerView(tasks: tasks, fresh: fresh, now: now)
            }
        }.padding(.vertical, 6)
    }
}

private struct PanelWorkerView: View {
    let tasks: PanelWorkerTasks
    let fresh: Bool
    let now: Date
    @State private var expanded = false
    @State private var diagnosticsExpanded = false
    private var available: Bool { fresh && tasks.isFresh(at: now) }
    private var queueFresh: Bool { tasks.queue?.isFresh(at: now) == true }
    private var jobs: [PanelWorkerTask] {
        guard let longest = tasks.activeJobs.first(where: { $0.id == tasks.longestJobId }) else { return tasks.activeJobs }
        return [longest] + tasks.activeJobs.filter { $0.id != longest.id }
    }

    private var summary: String {
        guard available else {
            return tasks.state == "missing" ? panelText("Метрики ещё не опубликованы") :
                tasks.state == "unavailable" ? panelText("Метрики недоступны") : panelText("Нет свежих метрик")
        }
        let ready = queueFresh ? tasks.queue?.readyCount.map(String.init) ?? "—" : "—"
        let planned = queueFresh ? tasks.queue?.plannedCount.map(String.init) ?? "—" : "—"
        return panelText("В работе \(tasks.activeJobs.count) · Готовы \(ready) · Ждут условий \(planned)")
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 8) {
                if available {
                    if jobs.isEmpty {
                        Text(panelText("Сейчас ничего не выполняется")).font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(jobs) { job in
                        PanelJobView(job: job, longest: tasks.activeJobs.count > 1 && job.id == tasks.longestJobId, now: now)
                    }
                }
                DisclosureGroup(panelText("Ожидание и диагностика"), isExpanded: $diagnosticsExpanded) {
                    diagnostics
                }.disclosureGroupStyle(PanelDisclosureStyle(details: true)).font(.caption)
            }.padding(.leading, 4)
        } label: {
            HStack(spacing: 8) {
                Text(panelText("Задачи воркера")).font(.callout.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 0)
                Text(summary).font(.caption.monospacedDigit())
                    .foregroundStyle(available ? Color.secondary : .orange)
                    .lineLimit(1).minimumScaleFactor(0.85)
            }
        }.disclosureGroupStyle(PanelDisclosureStyle(details: true)).padding(.top, 6)
    }

    private var diagnostics: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let error = tasks.error { Text(error).font(.caption).foregroundStyle(.secondary) }
            if available {
                if let queue = tasks.queue, queueFresh {
                    if let oldest = queue.oldestReady {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(panelText("Дольше всех готова к запуску")).font(.caption.weight(.semibold))
                            Text(panelJobName(oldest.kind)).font(.caption)
                            Text("≈ \(panelDuration(oldest.waitSeconds)) · ID \(oldest.id.prefix(8))")
                                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                    if !queue.planned.isEmpty {
                        Text(panelText("Причины ожидания")).font(.caption.weight(.semibold))
                        ForEach(Array(queue.planned.enumerated()), id: \.offset) { _, item in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(panelReason(item.reason)) · \(item.count)").font(.caption)
                                Text(item.until == nil ? panelText("Срок не определён") : panelText("До \(panelMoment(item.until))"))
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Text(panelText("Очередь: \(panelAge(queue.sampledAt, now: now)). Ожидание — оценка на момент снимка."))
                        .font(.caption2).foregroundStyle(.secondary)
                } else {
                    Text(panelText("Очередь неизвестна: свежего снимка нет")).font(.caption).foregroundStyle(.secondary)
                }
                Text(panelText("Прогресс воркера: \(panelAge(tasks.lastProgressAt, now: now))"))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Text(panelText("Снимок задач: \(panelAge(tasks.sampledAt, now: now))"))
                .font(.caption2).foregroundStyle(.secondary)
        }
    }
}

private struct PanelJobView: View {
    let job: PanelWorkerTask
    let longest: Bool
    let now: Date
    @State private var expanded = false
    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 4) {
                Text(panelText("\(job.kind) · ID \(job.id.prefix(8)) · попытка \(job.attempt)"))
                    .font(.caption2).foregroundStyle(.secondary)
                Text(panelText("Последний прогресс: \(panelAge(job.lastProgressAt, now: now))"))
                    .font(.caption).foregroundStyle(.secondary)
                if job.progressKind == "started" {
                    Text(panelText("Пока подтверждено только начало")).font(.caption2).foregroundStyle(.secondary)
                }
                if let pause = job.pause {
                    Text(panelText("Плановая пауза: \(panelReason(pause.reason))"))
                        .font(.caption).foregroundStyle(.blue)
                    Text(panelText("До \(panelMoment(pause.until))\(panelDate(pause.until).map { $0 <= now } == true ? panelText(" · срок наступил") : "")"))
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }.frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        } label: {
            HStack(spacing: 6) {
                Text(panelJobName(job.kind)).font(.callout.weight(.medium)).lineLimit(1)
                if longest { Image(systemName: "timer").help(panelText("Самая долгая попытка")).foregroundStyle(.secondary) }
                if job.pause != nil { Image(systemName: "pause.circle").help(panelText("Плановая пауза")).foregroundStyle(.secondary) }
                Spacer()
                Text(panelDuration(panelDate(job.startedAt).map { now.timeIntervalSince($0) }))
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
        }.disclosureGroupStyle(PanelDisclosureStyle(details: true))
    }
}

private struct PanelStatus: View {
    let status: String
    let fresh: Bool
    let hasIssues: Bool
    var service = false
    private var color: Color {
        if !fresh || status == "unknown" || status == "inactive" { return .secondary }
        if status == "failed" { return .red }
        if status == "stopped" { return service ? .secondary : .red }
        if hasIssues || ["unavailable", "partial", "transitioning", "missing"].contains(status) { return .orange }
        return service && status == "listening" ? .secondary : .green
    }
    var body: some View {
        Image(systemName: "circle.fill").foregroundStyle(color).font(.system(size: 8))
            .frame(width: 12).accessibilityLabel(fresh ? panelStatusName(status, service: service) : panelText("Нет свежих данных"))
    }
}

private func panelStatusName(_ status: String, service: Bool = false) -> String {
    let names = service
        ? ["responding": panelText("HTTP доступен"), "listening": panelText("Порт открыт"), "running": panelText("Процесс работает"),
           "stopped": panelText("Выключен"), "unavailable": panelText("Не отвечает"), "unknown": panelText("Нет данных"),
           "active": panelText("Работает"), "inactive": panelText("Выключен"), "failed": panelText("Ошибка службы"),
           "transitioning": panelText("Состояние меняется"), "missing": panelText("Служба не найдена")]
        : ["running": panelText("Работает"), "partial": panelText("Требует внимания"), "stopped": panelText("Остановлен"), "unknown": panelText("Нет данных")]
    return names[status] ?? panelText("Нет данных")
}

private func metric(_ title: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.caption).foregroundStyle(.secondary)
        Text(value).font(.callout.weight(.semibold).monospacedDigit())
    }
}
