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

/// A canvas background: a two-colour diagonal wash with a few large soft
/// blobs of colour on top. With motion on, the blobs drift slowly.
public struct BackgroundPreset: Identifiable, Equatable, Sendable {
    public let id: String
    public let name: String
    /// One colour = flat, two = diagonal gradient (top-left to bottom-right).
    public let base: [String]
    public let blobs: [String]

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
