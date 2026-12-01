import SwiftUI
import AppKit
import SpoolCore

extension Color {
    init(hex: String) {
        var s = hex
        if s.hasPrefix("#") { s.removeFirst() }
        var v: UInt64 = 0
        Scanner(string: s).scanHexInt64(&v)
        self.init(.sRGB, red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255,
                  blue: Double(v & 0xFF) / 255, opacity: 1)
    }
}

enum Theme {
    static let ground = Color(hex: "#0E0F11")
    static let panel = Color(hex: "#17181B")
    static let raised = Color(hex: "#1E2024")
    static let hairline = Color(hex: "#26282D")
    static let border = Color(hex: "#34373D")
    static let text = Color(hex: "#ECEDEE")
    static let muted = Color(hex: "#A4A7AD")
    static let accent = Color(hex: "#FF6A3D")
    static let onAccent = Color(hex: "#1A0B05")
    static let blue = Color(hex: "#4C63F0")
    static let green = Color(hex: "#3DBE8B")
    static let red = Color(hex: "#FF4D4D")
}

struct PrimaryButtonStyle: ButtonStyle {
    var color: Color = Theme.accent
    var foreground: Color = Theme.onAccent
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 14)
            .frame(minHeight: 32)
            .background(color.opacity(configuration.isPressed ? 0.8 : 1), in: RoundedRectangle(cornerRadius: 8))
            .opacity(enabled ? 1 : 0.45)
            .contentShape(RoundedRectangle(cornerRadius: 8))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .background(configuration.isPressed ? Theme.border : Theme.raised, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.border))
            .opacity(enabled ? 1 : 0.45)
            .contentShape(RoundedRectangle(cornerRadius: 8))
    }
}

/// A small swatch that approximates a background preset (the real thing is drawn by Core Image).
struct BackgroundSwatch: View {
    let preset: BackgroundPreset

    var body: some View {
        let colors = preset.base.map { Color(hex: $0) }
        ZStack {
            if colors.count >= 2 {
                LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
            } else {
                colors.first ?? .black
            }
            if let blob = preset.blobs.first {
                RadialGradient(colors: [Color(hex: blob).opacity(0.8), Color(hex: blob).opacity(0)],
                               center: .init(x: 0.75, y: 0.3), startRadius: 0, endRadius: 40)
            }
        }
    }
}

struct SectionHeader: View {
    let title: String
    var body: some View {
        Text(title)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Theme.text)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct LabeledSlider: View {
    let label: String
    @Binding var value: Double
    let range: ClosedRange<Double>
    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.system(size: 12)).foregroundStyle(Theme.muted)
            Slider(value: $value, in: range)
                .controlSize(.small)
                .tint(Theme.accent)
                .accessibilityLabel(label)
        }
    }
}

struct ToggleRow: View {
    let label: String
    @Binding var isOn: Bool
    var body: some View {
        Toggle(isOn: $isOn) {
            Text(label).font(.system(size: 12)).foregroundStyle(Theme.text)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .toggleStyle(.switch)
        .controlSize(.small)
        .tint(Theme.accent)
    }
}
