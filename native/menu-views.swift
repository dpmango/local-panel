import SwiftUI
import AppKit

struct PanelMenuView: View {
    @ObservedObject var store: PanelMenuStore
    @AppStorage("favoritesOnly") private var favoritesOnly = false
    @State private var expandedProjects = Set<String>()
    @State private var showAllIssues = false
    @State private var projectFilter: PanelProjectFilter = .active

    private var projects: [PanelProject] {
        (store.snapshot?.projects(for: projectFilter) ?? []).filter { !favoritesOnly || $0.favorite == true }
    }

    var body: some View {
        VStack(spacing: 0) {
            header.padding(20)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let notice = store.notice {
                        Label(notice, systemImage: "exclamationmark.circle")
                            .font(.callout).foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                            .background(Color.secondary.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
                    }
                    if store.fresh, !store.issues.isEmpty { issues }
                    if projects.isEmpty {
                        Text(store.snapshot == nil ? "Подключаемся к локальной панели…" :
                             favoritesOnly ? "Нет подходящих избранных проектов" :
                             projectFilter == .active ? "Работающих проектов нет" : "Проекты не найдены")
                            .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(28)
                    }
                    ForEach(projects) { project in
                        DisclosureGroup(isExpanded: Binding(
                            get: { expandedProjects.contains(project.id) },
                            set: { if $0 { expandedProjects.insert(project.id) } else { expandedProjects.remove(project.id) } }
                        )) {
                            VStack(alignment: .leading, spacing: 0) {
                                Text("Компоненты").font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.bottom, 4)
                                let primary = project.services.filter { !$0.secondary }
                                ForEach(Array(primary.enumerated()), id: \.element.id) { index, service in
                                    if index > 0 { Divider().padding(.bottom, primary[index - 1].workerTasks == nil ? 0 : 8) }
                                    PanelServiceView(service: service, fresh: store.fresh, now: store.now, host: store.snapshot?.host)
                                }
                                let secondary = project.services.filter(\.secondary)
                                if !secondary.isEmpty {
                                    DisclosureGroup("Другие остановленные компоненты: \(secondary.count)") {
                                        ForEach(Array(secondary.enumerated()), id: \.element.id) { index, service in
                                            if index > 0 { Divider() }
                                            PanelServiceView(service: service, fresh: store.fresh, now: store.now, host: store.snapshot?.host)
                                        }
                                    }.disclosureGroupStyle(PanelDisclosureStyle(details: true)).font(.caption).padding(.top, 8)
                                }
                            }.padding(10).background(.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 10))
                                .padding(.leading, 14).padding(.top, 4)
                        } label: {
                            projectLabel(project)
                        }
                        .disclosureGroupStyle(PanelDisclosureStyle())
                    }
                    Text("В значке: внешнее кольцо — 1 ядро / 1 ГБ, внутренние — рост до жёлтого и красного уровней панели. RAM — RSS.")
                        .font(.caption).foregroundStyle(.secondary)
                }.padding(.horizontal, 20).padding(.bottom, 16)
            }
            HStack {
                Button("Открыть панель", systemImage: "arrow.up.right.square") {
                    NSWorkspace.shared.open(URL(string: "http://127.0.0.1:8480/")!)
                }
                Spacer()
                Button("Выйти") { NSApplication.shared.terminate(nil) }.keyboardShortcut("q")
            }.buttonStyle(.borderless).font(.callout).padding(18)
        }
        .frame(width: 480, height: 640)
        .modifier(PanelGlassSurface())
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Проекты").font(.title3.weight(.semibold))
                    Text("Наблюдение: \(panelAge(store.snapshot?.scannedAt, now: store.now))")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                HStack(spacing: 4) {
                    headerButton("Работающие проекты", icon: "play.circle", selected: projectFilter == .active) { projectFilter = .active }
                    headerButton("Все проекты, включая архив", icon: "square.grid.2x2", selected: projectFilter == .all) { projectFilter = .all }
                    headerButton("Только избранные", icon: favoritesOnly ? "star.fill" : "star", selected: favoritesOnly) { favoritesOnly.toggle() }
                    headerButton("Обновить сводку", icon: "arrow.clockwise") { store.refresh() }
                        .disabled(store.refreshing).keyboardShortcut("r")
                }.accessibilityElement(children: .contain).accessibilityLabel("Фильтры проектов и обновление")
            }
            HStack(spacing: 20) {
                let resources = store.resources
                metric("Работают", store.fresh ? "\(resources?.runningCount ?? 0) / \(resources?.projectCount ?? 0)" : "—")
                Spacer()
                VStack(alignment: .trailing, spacing: 5) {
                    Text(resources?.incomplete == true ? "CPU / RAM · неполные данные" : "CPU / RAM проектов")
                        .font(.caption).foregroundStyle(.secondary)
                    PanelResources(cpu: resources?.cpuPercent ?? 0, memory: resources?.memoryBytes ?? 0,
                                   available: store.fresh && resources?.cpuPercent != nil, host: store.snapshot?.host)
                }
            }
        }
    }

    private func headerButton(_ title: String, icon: String, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: icon).font(.system(size: 14)).frame(width: 28, height: 28) }
            .buttonStyle(.borderless)
            .foregroundStyle(selected ? Color.accentColor : .secondary)
            .background(selected ? Color.accentColor.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 7))
            .help(title).accessibilityLabel(title).accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var issues: some View {
        VStack(alignment: .leading, spacing: 7) {
            Label("Требуют внимания: \(store.issues.count)", systemImage: "exclamationmark.triangle.fill")
                .font(.callout.weight(.semibold)).foregroundStyle(.orange)
            ForEach(showAllIssues ? store.issues : Array(store.issues.prefix(3))) { issue in
                Text(issue.message).font(.callout).textSelection(.enabled)
            }
            if store.issues.count > 3 {
                Button(showAllIssues ? "Свернуть" : "Показать все") { showAllIssues.toggle() }.buttonStyle(.borderless)
            }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
            .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
    }

    private func projectLabel(_ project: PanelProject) -> some View {
        HStack(spacing: 10) {
            PanelStatus(status: project.status, fresh: store.fresh, hasIssues: !(project.issues ?? []).isEmpty)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 5) {
                    Text(project.name).font(.body.weight(.semibold)).lineLimit(1)
                    if project.favorite == true { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.secondary) }
                }
                Text((store.fresh ? panelStatusName(project.status) : "Последнее наблюдение") + (project.archived == true ? " · В архиве" : ""))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 8)
            PanelResources(cpu: project.cpuPercent, memory: project.memoryBytes,
                           available: store.fresh && project.status != "unknown" && project.isRunning, host: store.snapshot?.host)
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
            .accessibilityValue(configuration.isExpanded ? "Развёрнуто" : "Свёрнуто")
            .accessibilityHint(configuration.isExpanded ? "Свернуть подробности" : "Раскрыть подробности")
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
    var body: some View {
        HStack(spacing: 7) {
            let cpuScale = PanelResourceScale(value: available ? cpu : nil, capacity: host.map { $0.cpuCount * 100 })
            let memoryScale = PanelResourceScale(value: available ? memory / 1_073_741_824 * 100 : nil,
                                                capacity: host.map { $0.memoryBytes / 1_073_741_824 * 100 })
            ZStack {
                ring(cpuScale, diameter: 20)
                ring(memoryScale, diameter: 13)
            }.frame(width: 24, height: 24)
            VStack(alignment: .trailing, spacing: 3) {
                Text(available ? panelCPU(cpu) : "—").foregroundStyle(.primary)
                Text(available ? panelMemory(memory) : "—").foregroundStyle(.secondary)
            }
        }.font(.caption.monospacedDigit()).fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(available ? "CPU \(panelCPU(cpu)), RAM \(panelMemory(memory))" : "Нет текущих данных о нагрузке")
            .help("Внешнее кольцо: CPU, 100% = одно ядро. Внутреннее: RAM, полный круг = 1 ГБ RSS. Цвет зависит от ресурсов Mac.")
    }

    private func ring(_ scale: PanelResourceScale, diameter: CGFloat) -> some View {
        ZStack {
            Circle().stroke(.primary.opacity(0.1), lineWidth: 2)
            if scale.fraction > 0 {
                // HSL(…,60%,60%) панели переведён в HSB для SwiftUI.
                let color = scale.hue.map { Color(hue: $0 / 360, saturation: 0.48 / 0.84, brightness: 0.84) } ?? .secondary
                Circle().trim(from: 0, to: scale.fraction).stroke(color, lineWidth: 2).rotationEffect(.degrees(-90))
            }
        }.frame(width: diameter, height: diameter)
    }
}

private struct PanelGlassSurface: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @ViewBuilder func body(content: Content) -> some View {
        if reduceTransparency {
            content.background(Color(nsColor: .windowBackgroundColor))
        } else if #available(macOS 26.0, *) {
            content.glassEffect(.regular, in: RoundedRectangle(cornerRadius: 24))
        } else {
            content.background(.regularMaterial)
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
                        Text(fresh ? panelStatusName(service.status, service: true) : "Последнее наблюдение")
                        Text("· \(service.runtime)")
                        ForEach(service.endpoints, id: \.port) { endpoint in
                            if fresh, !service.pids.isEmpty, let url = service.browserURL(for: endpoint.port) {
                                Link(":\(String(endpoint.port))", destination: url)
                                    .foregroundStyle(Color.accentColor)
                                    .help(url.absoluteString)
                                    .accessibilityLabel("Открыть \(service.name) на порту \(String(endpoint.port))")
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
                        Text("Последний успех: \(panelAge(success, now: now))").font(.caption).foregroundStyle(.secondary)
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
            return tasks.state == "missing" ? "Метрики ещё не опубликованы" :
                tasks.state == "unavailable" ? "Метрики недоступны" : "Нет свежих метрик"
        }
        let ready = queueFresh ? tasks.queue?.readyCount.map(String.init) ?? "—" : "—"
        let planned = queueFresh ? tasks.queue?.plannedCount.map(String.init) ?? "—" : "—"
        return "В работе \(tasks.activeJobs.count) · Готовы \(ready) · Ждут условий \(planned)"
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 8) {
                if available {
                    if jobs.isEmpty {
                        Text("Сейчас ничего не выполняется").font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(jobs) { job in
                        PanelJobView(job: job, longest: tasks.activeJobs.count > 1 && job.id == tasks.longestJobId, now: now)
                    }
                }
                DisclosureGroup("Ожидание и диагностика", isExpanded: $diagnosticsExpanded) {
                    diagnostics
                }.disclosureGroupStyle(PanelDisclosureStyle(details: true)).font(.caption)
            }.padding(.leading, 4)
        } label: {
            HStack(spacing: 8) {
                Text("Задачи воркера").font(.callout.weight(.semibold)).lineLimit(1)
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
                            Text("Дольше всех готова к запуску").font(.caption.weight(.semibold))
                            Text(panelJobName(oldest.kind)).font(.caption)
                            Text("≈ \(panelDuration(oldest.waitSeconds)) · ID \(oldest.id.prefix(8))")
                                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                    if !queue.planned.isEmpty {
                        Text("Причины ожидания").font(.caption.weight(.semibold))
                        ForEach(Array(queue.planned.enumerated()), id: \.offset) { _, item in
                            VStack(alignment: .leading, spacing: 2) {
                                Text("\(panelReason(item.reason)) · \(item.count)").font(.caption)
                                Text(item.until == nil ? "Срок не определён" : "До \(panelMoment(item.until))")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Text("Очередь: \(panelAge(queue.sampledAt, now: now)). Ожидание — оценка на момент снимка.")
                        .font(.caption2).foregroundStyle(.secondary)
                } else {
                    Text("Очередь неизвестна: свежего снимка нет").font(.caption).foregroundStyle(.secondary)
                }
                Text("Прогресс воркера: \(panelAge(tasks.lastProgressAt, now: now))")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Text("Снимок задач: \(panelAge(tasks.sampledAt, now: now))")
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
                Text("\(job.kind) · ID \(job.id.prefix(8)) · попытка \(job.attempt)")
                    .font(.caption2).foregroundStyle(.secondary)
                Text("Последний прогресс: \(panelAge(job.lastProgressAt, now: now))")
                    .font(.caption).foregroundStyle(.secondary)
                if job.progressKind == "started" {
                    Text("Пока подтверждено только начало").font(.caption2).foregroundStyle(.secondary)
                }
                if let pause = job.pause {
                    Text("Плановая пауза: \(panelReason(pause.reason))")
                        .font(.caption).foregroundStyle(.blue)
                    Text("До \(panelMoment(pause.until))\(panelDate(pause.until).map { $0 <= now } == true ? " · срок наступил" : "")")
                        .font(.caption2).foregroundStyle(.secondary)
                }
            }.frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
        } label: {
            HStack(spacing: 6) {
                Text(panelJobName(job.kind)).font(.callout.weight(.medium)).lineLimit(1)
                if longest { Image(systemName: "timer").help("Самая долгая попытка").foregroundStyle(.secondary) }
                if job.pause != nil { Image(systemName: "pause.circle").help("Плановая пауза").foregroundStyle(.secondary) }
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
        if !fresh || status == "unknown" { return .secondary }
        if status == "stopped" { return service ? .secondary : .red }
        if hasIssues || status == "unavailable" || status == "partial" { return .orange }
        return service && status == "listening" ? .secondary : .green
    }
    var body: some View {
        Image(systemName: "circle.fill").foregroundStyle(color).font(.system(size: 8))
            .frame(width: 12).accessibilityLabel(fresh ? panelStatusName(status, service: service) : "Нет свежих данных")
    }
}

private func panelStatusName(_ status: String, service: Bool = false) -> String {
    let names = service
        ? ["responding": "HTTP доступен", "listening": "Порт открыт", "running": "Процесс работает",
           "stopped": "Выключен", "unavailable": "Не отвечает", "unknown": "Нет данных"]
        : ["running": "Работает", "partial": "Требует внимания", "stopped": "Остановлен", "unknown": "Нет данных"]
    return names[status] ?? "Нет данных"
}

private func metric(_ title: String, _ value: String) -> some View {
    VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.caption).foregroundStyle(.secondary)
        Text(value).font(.callout.weight(.semibold).monospacedDigit())
    }
}
