import Foundation
import CoreImage
import CoreImage.CIFilterBuiltins

public let sRGBColorSpace = CGColorSpace(name: CGColorSpace.sRGB)!

public func ciColor(hex: String, alpha: Double = 1) -> CIColor {
    var s = hex.trimmingCharacters(in: .whitespaces)
    if s.hasPrefix("#") { s.removeFirst() }
    var v: UInt64 = 0
    Scanner(string: s).scanHexInt64(&v)
    let r = CGFloat((v >> 16) & 0xFF) / 255
    let g = CGFloat((v >> 8) & 0xFF) / 255
    let b = CGFloat(v & 0xFF) / 255
    return CIColor(red: r, green: g, blue: b, alpha: CGFloat(alpha), colorSpace: sRGBColorSpace) ?? CIColor(red: r, green: g, blue: b, alpha: CGFloat(alpha))
}

/// Small helpers for "#RRGGBB" strings.
public enum Hex {
    /// "#RRGGBB" in upper case, from "#rgb", "#rrggbb" or without the "#". Nil if it isn't a colour.
    public static func normalised(_ value: String) -> String? {
        var s = value.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        if s.count == 3 { s = s.map { "\($0)\($0)" }.joined() }
        guard s.count == 6, s.allSatisfy(\.isHexDigit) else { return nil }
        return "#" + s.uppercased()
    }

    /// `a` moved `amount` (0...1) of the way towards `b`.
    public static func mix(_ a: String, _ b: String, _ amount: Double) -> String {
        func rgb(_ h: String) -> (Double, Double, Double) {
            var v: UInt64 = 0
            Scanner(string: String((normalised(h) ?? "#000000").dropFirst())).scanHexInt64(&v)
            return (Double((v >> 16) & 0xFF), Double((v >> 8) & 0xFF), Double(v & 0xFF))
        }
        let (r1, g1, b1) = rgb(a), (r2, g2, b2) = rgb(b)
        let t = min(1, max(0, amount))
        func c(_ x: Double, _ y: Double) -> Int { Int((x + (y - x) * t).rounded()) }
        return String(format: "#%02X%02X%02X", c(r1, r2), c(g1, g2), c(b1, b2))
    }
}

/// A canvas background: a two-colour diagonal wash with a few large soft
/// blobs of colour on top. With motion on, the blobs drift slowly.
public struct BackgroundPreset: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    /// One colour = flat, two = diagonal gradient (top-left to bottom-right).
    public let base: [String]
    public let blobs: [String]

    public init(id: String, name: String, base: [String], blobs: [String]) {
        self.id = id
        self.name = name
        self.base = base
        self.blobs = blobs
    }

    /// The id a project stores when it uses colours from the share site's brand.
    public static let brandID = "brand"

    /// The background for `style`: the brand colours saved with the project, or a built-in preset.
    public static func forStyle(_ style: Style) -> BackgroundPreset {
        if style.backgroundID == brandID, let custom = style.customBackground, !custom.base.isEmpty {
            return BackgroundPreset(id: brandID, name: custom.name, base: custom.base, blobs: custom.blobs)
        }
        return preset(style.backgroundID)
    }

    /// A background built from a brand's accent and page colour. Nil without a usable accent.
    /// The page colour sets the mood (dark or light); the accent supplies the drifting colour.
    public static func brand(name: String, accent: String, background: String) -> BackgroundPreset? {
        guard let a = Hex.normalised(accent) else { return nil }
        let bg = Hex.normalised(background) ?? Hex.mix(a, "#0B0C10", 0.82)
        return BackgroundPreset(
            id: brandID,
            name: name.isEmpty ? "Your brand" : name,
            base: [bg, Hex.mix(bg, a, 0.4)],
            blobs: [a, Hex.mix(a, "#FFFFFF", 0.35), Hex.mix(a, bg, 0.5)]
        )
    }

    public static let all: [BackgroundPreset] = [
        .init(id: "aurora", name: "Aurora", base: ["#3B2BD9", "#FF6A9A"], blobs: ["#8A3FFC", "#4C63F0", "#FF8FB1"]),
        .init(id: "ember", name: "Ember", base: ["#FF7A3D", "#5B1E8C"], blobs: ["#E0325C", "#FFB347", "#8C2A6B"]),
        .init(id: "lagoon", name: "Lagoon", base: ["#0E7C86", "#B8E986"], blobs: ["#2BB5A0", "#1B4F8C", "#7FD8BE"]),
        .init(id: "dusk", name: "Dusk", base: ["#1B1F4B", "#F28B6B"], blobs: ["#6A4C93", "#C8553D", "#2E3A87"]),
        .init(id: "sky", name: "Sky", base: ["#4C8DFF", "#D9ECFF"], blobs: ["#7FB4FF", "#B6A4FF", "#FFFFFF"]),
        .init(id: "graphite", name: "Graphite", base: ["#2A2D34", "#0F1012"], blobs: ["#3A3F4A", "#1C1E24"]),
        .init(id: "paper", name: "Paper", base: ["#F4F1EA", "#E9E3D6"], blobs: ["#FFFFFF", "#E2D9C8"]),
        .init(id: "ink", name: "Ink", base: ["#0B0C10"], blobs: []),
    ]

    public static func preset(_ id: String) -> BackgroundPreset {
        all.first { $0.id == id } ?? all[0]
    }

    /// Builds the background for an output of `size` at time `t` seconds.
    public func image(size: CGSize, t: Double, motion: Bool) -> CIImage {
        let rect = CGRect(origin: .zero, size: size)
        var image: CIImage
        if base.count >= 2 {
            let g = CIFilter.linearGradient()
            g.point0 = CGPoint(x: 0, y: size.height)
            g.point1 = CGPoint(x: size.width, y: 0)
            g.color0 = ciColor(hex: base[0])
            g.color1 = ciColor(hex: base[1])
            image = (g.outputImage ?? CIImage(color: ciColor(hex: base[0]))).cropped(to: rect)
        } else {
            image = CIImage(color: ciColor(hex: base.first ?? "#000000")).cropped(to: rect)
        }
        guard !blobs.isEmpty else { return image }

        let time = motion ? t : 0
        let n = Double(blobs.count)
        let reach = Double(max(size.width, size.height))
        for (i, hex) in blobs.enumerated() {
            let k = Double(i)
            // Each blob circles the centre on its own slow ellipse. The speeds
            // are deliberately low: one lap takes about a minute.
            let phase = k * 2 * .pi / n + 0.7
            let speed = 0.09 + 0.035 * k
            let dir: Double = i % 2 == 0 ? 1 : -1
            let cx = Double(size.width) * (0.5 + 0.36 * cos(phase + dir * speed * time))
            let cy = Double(size.height) * (0.5 + 0.36 * sin(phase * 1.3 + speed * 1.2 * time))
            let r = CIFilter.radialGradient()
            r.center = CGPoint(x: cx, y: cy)
            r.radius0 = Float(reach * 0.05)
            r.radius1 = Float(reach * 0.55)
            r.color0 = ciColor(hex: hex, alpha: 0.8)
            r.color1 = ciColor(hex: hex, alpha: 0)
            if let blob = r.outputImage?.cropped(to: rect) {
                image = blob.composited(over: image)
            }
        }
        return image.cropped(to: rect)
    }
}
