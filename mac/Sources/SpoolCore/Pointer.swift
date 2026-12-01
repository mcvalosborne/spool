import Foundation
import CoreGraphics
import CoreImage

/// Draws Spool's own pointer for recordings made without the system one.
/// The picture is cached per shape and size, since it rarely changes between frames.
final class PointerRenderer: @unchecked Sendable {
    private let lock = NSLock()
    private var cache: [String: (image: CIImage, hotspot: CGPoint)] = [:]

    /// The pointer with its tip (or centre) at `point`, in canvas coordinates.
    func image(shape: PointerShape, height: CGFloat, at point: CGPoint, alpha: CGFloat) -> CIImage? {
        guard alpha > 0.01, height >= 2 else { return nil }
        // Sizes are snapped to whole pixels so a slow zoom does not fill the cache.
        let h = max(4, height.rounded())
        let key = "\(shape.rawValue)-\(Int(h))"
        lock.lock()
        var entry = cache[key]
        if entry == nil {
            if cache.count > 64 { cache.removeAll() }
            entry = draw(shape: shape, height: h)
            cache[key] = entry
        }
        lock.unlock()
        guard let entry else { return nil }
        var image = entry.image.transformed(by: CGAffineTransform(translationX: point.x - entry.hotspot.x,
                                                                  y: point.y - entry.hotspot.y))
        if alpha < 0.99 {
            image = image.applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha),
            ])
        }
        return image
    }

    private func draw(shape: PointerShape, height h: CGFloat) -> (image: CIImage, hotspot: CGPoint)? {
        let margin = ceil(h * 0.35)
        let side = Int(h + margin * 2)
        guard let ctx = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: sRGBColorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let hotspot: CGPoint
        ctx.setShadow(offset: CGSize(width: 0, height: -h * 0.05), blur: h * 0.14,
                      color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.35))
        switch shape {
        case .arrow:
            // The classic arrow on a 0...1 grid, tip at the top-left, y pointing down.
            let points: [(CGFloat, CGFloat)] = [
                (0, 0), (0, 0.80), (0.19, 0.63), (0.31, 0.92), (0.43, 0.87), (0.31, 0.585), (0.565, 0.585),
            ]
            let path = CGMutablePath()
            for (i, p) in points.enumerated() {
                // Flip y: the bitmap's origin is bottom-left.
                let q = CGPoint(x: margin + p.0 * h, y: margin + h - p.1 * h)
                if i == 0 { path.move(to: q) } else { path.addLine(to: q) }
            }
            path.closeSubpath()
            ctx.setLineJoin(.round)
            ctx.addPath(path)
            ctx.setFillColor(CGColor(red: 0.07, green: 0.07, blue: 0.08, alpha: 1))
            ctx.fillPath()
            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.addPath(path)
            ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
            ctx.setLineWidth(max(1, h * 0.06))
            ctx.strokePath()
            hotspot = CGPoint(x: margin, y: margin + h)
        case .dot:
            let d = h * 0.62
            let rect = CGRect(x: (CGFloat(side) - d) / 2, y: (CGFloat(side) - d) / 2, width: d, height: d)
            ctx.setFillColor(CGColor(red: 0.07, green: 0.07, blue: 0.08, alpha: 0.9))
            ctx.fillEllipse(in: rect)
            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
            ctx.setLineWidth(max(1.5, h * 0.07))
            ctx.strokeEllipse(in: rect)
            hotspot = CGPoint(x: CGFloat(side) / 2, y: CGFloat(side) / 2)
        case .ring:
            let d = h * 0.9
            let rect = CGRect(x: (CGFloat(side) - d) / 2, y: (CGFloat(side) - d) / 2, width: d, height: d)
            ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.22))
            ctx.fillEllipse(in: rect)
            ctx.setShadow(offset: .zero, blur: 0, color: nil)
            ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.95))
            ctx.setLineWidth(max(1.5, h * 0.08))
            ctx.strokeEllipse(in: rect)
            ctx.setStrokeColor(CGColor(red: 0, green: 0, blue: 0, alpha: 0.45))
            ctx.setLineWidth(max(1, h * 0.03))
            ctx.strokeEllipse(in: rect.insetBy(dx: -h * 0.05, dy: -h * 0.05))
            hotspot = CGPoint(x: CGFloat(side) / 2, y: CGFloat(side) / 2)
        }
        guard let cg = ctx.makeImage() else { return nil }
        return (CIImage(cgImage: cg), hotspot)
    }
}
