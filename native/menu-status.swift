import AppKit

func panelMenuImage(resources: PanelResourceSummary?, fresh: Bool) -> NSImage {
    let cpu = fresh ? resources?.cpuPercent : nil
    let memory = fresh ? resources?.memoryBytes.map { $0 / 1_073_741_824 * 100 } : nil
    let scales = [cpu.map { PanelResourceScale(value: $0, capacity: resources?.host.map { $0.cpuCount * 100 }) },
                  memory.map { PanelResourceScale(value: $0, capacity: resources?.host.map { $0.memoryBytes / 1_073_741_824 * 100 }) }]
    let image = NSImage(size: NSSize(width: 42, height: 20), flipped: false) { _ in
        for (index, scale) in scales.enumerated() {
            let center = NSPoint(x: index == 0 ? 10 : 32, y: 10)
            for (level, fraction) in (scale?.monochromeRings ?? [0]).enumerated() {
                if level > 0 && fraction == 0 { continue }
                let radius = 8 - CGFloat(level) * 2.8
                let track = NSBezierPath(ovalIn: NSRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2))
                NSColor.black.withAlphaComponent(0.3).setStroke()
                track.lineWidth = 1.2
                track.stroke()
                if fraction > 0 {
                    let arc = fraction >= 1 ? track : NSBezierPath()
                    if fraction < 1 {
                        arc.appendArc(withCenter: center, radius: radius, startAngle: 90,
                                      endAngle: 90 - CGFloat(fraction * 360), clockwise: true)
                    }
                    NSColor.black.setStroke()
                    arc.lineWidth = 1.5
                    arc.stroke()
                }
            }
            if scale == nil {
                let dash = NSBezierPath()
                dash.move(to: NSPoint(x: center.x - 4, y: 10))
                dash.line(to: NSPoint(x: center.x + 4, y: 10))
                dash.lineWidth = 1.6
                NSColor.black.setStroke()
                dash.stroke()
            }
        }
        return true
    }
    image.isTemplate = true
    return image
}

func panelMenuTooltip(resources: PanelResourceSummary?, notice: String?, issueCount: Int) -> String {
    if let notice { return "Local Panel — \(notice)" }
    guard let resources else { return panelText("Local Panel — нагрузка неизвестна") }
    let cpu = resources.cpuPercent.map(panelCPU) ?? panelText("нет данных")
    let memory = resources.memoryBytes.map(panelMemory) ?? panelText("нет данных")
    let cpuShare = resources.cpuFraction.map { panelCPU($0 * 100) } ?? panelText("нет данных")
    let memoryShare = resources.memoryFraction.map { panelCPU($0 * 100) } ?? panelText("нет данных")
    return panelText("Local Panel — нагрузка проектов\nСлева CPU: \(cpu) · \(cpuShare) всех CPU Mac\nСправа RAM (RSS): \(memory) · \(memoryShare) памяти Mac\nВнешнее кольцо: одно ядро / 1 ГБ. Среднее: до жёлтого порога панели. Внутреннее: до красного.\nУчтено проектов: \(resources.knownCount) из \(resources.projectCount). Проблем: \(issueCount).\nRSS может повторно учитывать общие страницы памяти.")
}
