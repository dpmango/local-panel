import AppKit

func panelMenuLegend(_ scale: PanelMenuScale) -> String {
    let format = FloatingPointFormatStyle<Double>.number.locale(Locale(identifier: panelLanguage))
        .precision(.significantDigits(1...16))
    let cpu = scale.cpuPercent.formatted(format)
    let memory = scale.memoryGiB.formatted(format)
    return panelText("Полные внешние дуги: CPU \(cpu)%, RAM \(memory) ГиБ. Внутренние дуги показывают превышение.")
}

private func panelStatusScales(resources: PanelResourceSummary?, fresh: Bool) ->
    (cpu: PanelResourceScale, memory: PanelResourceScale, missing: Bool) {
    let cpu = fresh ? resources?.cpuPercent : nil
    let memory = fresh ? resources?.memoryBytes.map { $0 / 1_073_741_824 } : nil
    let scale = resources?.menuScale ?? .standard
    return (
        PanelResourceScale(value: cpu, capacity: resources?.host.map { $0.cpuCount * 100 }, fullScale: scale.cpuPercent),
        PanelResourceScale(value: memory, capacity: resources?.host.map { $0.memoryBytes / 1_073_741_824 }, fullScale: scale.memoryGiB),
        cpu == nil && memory == nil
    )
}

func panelMenuImage(resources: PanelResourceSummary?, fresh: Bool, dark: Bool) -> NSImage {
    let (cpu, memory, missing) = panelStatusScales(resources: resources, fresh: fresh)
    let scales = [cpu, memory]
    let colored = scales.contains { $0.overflowZone != nil }
    let ink = colored ? panelMenuColor(dark ? 0xF0F3FA : 0x222936) : NSColor.black
    let track = ink.withAlphaComponent(dark ? 0.33 : 0.35)
    let image = NSImage(size: NSSize(width: 20, height: 20), flipped: false) { _ in
        for (index, scale) in scales.enumerated() {
            let top = index == 0
            panelMenuArc(top: top, radius: 7.7, fraction: 1, color: track, width: 1.4)
            let color: NSColor
            switch scale.overflowZone {
            case .green: color = panelMenuColor(dark ? 0x77DBA6 : 0x167044)
            case .yellow: color = panelMenuColor(dark ? 0xFFD263 : 0x8C5700)
            case .red: color = panelMenuColor(dark ? 0xFF8890 : 0xB62635)
            case nil: color = ink
            }
            panelMenuArc(top: top, radius: 7.7, fraction: scale.fraction, color: color, width: 2)
            panelMenuArc(top: top, radius: 4.75, fraction: scale.overflowFraction, color: color, width: 1.55)
        }
        if missing {
            let dash = NSBezierPath()
            dash.move(to: NSPoint(x: 7.5, y: 10))
            dash.line(to: NSPoint(x: 12.5, y: 10))
            dash.lineWidth = 1.35
            dash.lineCapStyle = .round
            ink.setStroke()
            dash.stroke()
        }
        return true
    }
    image.isTemplate = !colored
    return image
}

// Cheap identity of everything that changes the menu-bar drawing. Redrawing the status item is
// one of the most expensive things this app does per second, so identical geometry is skipped.
func panelStatusImageKey(resources: PanelResourceSummary?, fresh: Bool, dark: Bool) -> String {
    let (cpuScale, memoryScale, missing) = panelStatusScales(resources: resources, fresh: fresh)
    func step(_ value: Double) -> Int { Int((value * 200).rounded()) }
    func zone(_ value: PanelResourceScale.OverflowZone?) -> String {
        switch value {
        case .green: return "g"
        case .yellow: return "y"
        case .red: return "r"
        case nil: return "-"
        }
    }
    return [fresh ? "1" : "0", dark ? "d" : "l", missing ? "-" : "+",
            String(step(cpuScale.fraction)), String(step(cpuScale.overflowFraction)), zone(cpuScale.overflowZone),
            String(step(memoryScale.fraction)), String(step(memoryScale.overflowFraction)), zone(memoryScale.overflowZone)]
        .joined(separator: ":")
}

private func panelMenuArc(top: Bool, radius: CGFloat, fraction: Double, color: NSColor, width: CGFloat) {
    guard fraction > 0 else { return }
    let start: CGFloat = top ? 165 : 195
    let sweep = CGFloat(fraction) * (top ? -150 : 150)
    let arc = NSBezierPath()
    arc.appendArc(withCenter: NSPoint(x: 10, y: 10), radius: radius, startAngle: start,
                  endAngle: start + sweep, clockwise: top)
    arc.lineWidth = width
    arc.lineCapStyle = .round
    color.setStroke()
    arc.stroke()
}

private func panelMenuColor(_ rgb: Int) -> NSColor {
    NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
            blue: CGFloat(rgb & 255) / 255, alpha: 1)
}

func panelMenuTooltip(resources: PanelResourceSummary?, notice: String?, issueCount: Int) -> String {
    if let notice { return "Local Panel — \(notice)" }
    guard let resources else { return panelText("Local Panel — нагрузка неизвестна") }
    let cpu = resources.cpuPercent.map(panelCPU) ?? panelText("нет данных")
    let memory = resources.memoryBytes.map(panelMemory) ?? panelText("нет данных")
    let cpuShare = resources.cpuFraction.map { panelCPU($0 * 100) } ?? panelText("нет данных")
    let memoryShare = resources.memoryFraction.map { panelCPU($0 * 100) } ?? panelText("нет данных")
    let legend = panelMenuLegend(resources.menuScale)
    return panelText("Local Panel — нагрузка проектов\nСверху CPU: \(cpu) · \(cpuShare) всех CPU Mac\nСнизу RAM (RSS): \(memory) · \(memoryShare) памяти Mac\n\(legend)\nУчтено проектов: \(resources.knownCount) из \(resources.projectCount). Проблем: \(issueCount).\nRSS может повторно учитывать общие страницы памяти.")
}
