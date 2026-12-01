import Foundation
import CoreImage
import CoreImage.CIFilterBuiltins
import CoreVideo
import Metal

/// Turns one screen frame + one camera frame into one finished frame.
/// The editor preview and the exporter both go through here, so what you see
/// while editing is what gets exported.
public final class FrameRenderer: @unchecked Sendable {
    public static let shared = FrameRenderer()

    public let context: CIContext
    private let outputColorSpace = CGColorSpace(name: CGColorSpace.itur_709) ?? sRGBColorSpace

    public init() {
        let options: [CIContextOption: Any] = [
            .workingColorSpace: sRGBColorSpace,
            .cacheIntermediates: false,
        ]
        if let device = MTLCreateSystemDefaultDevice() {
            context = CIContext(mtlDevice: device, options: options)
        } else {
            context = CIContext(options: options)
        }
    }

    // MARK: Layout

    /// Where the screen sits on the canvas before any zoom.
    public static func baseScreenRect(canvas: CGSize, screenAspect: Double, style: Style) -> CGRect {
        let short = min(canvas.width, canvas.height)
        let pad = CGFloat(style.padding) * short
        let avail = CGRect(origin: .zero, size: canvas).insetBy(dx: pad, dy: pad)
        guard avail.width > 0, avail.height > 0, screenAspect > 0 else {
            return CGRect(origin: .zero, size: canvas)
        }
        var w = avail.width
        var h = w / CGFloat(screenAspect)
        if h > avail.height {
            h = avail.height
            w = h * CGFloat(screenAspect)
        }
        return CGRect(x: (canvas.width - w) / 2, y: (canvas.height - h) / 2, width: w, height: h)
    }

    /// Applies a zoom to the base rect. The focus point is pulled toward the
    /// centre of the canvas as the zoom grows, so what you clicked ends up in view.
    public static func zoomedRect(base: CGRect, canvas: CGSize, zoom: ZoomState) -> CGRect {
        let s = CGFloat(max(1, zoom.scale))
        guard s > 1.0001 else { return base }
        let p = CGPoint(x: base.minX + zoom.focus.x * base.width,
                        y: base.maxY - zoom.focus.y * base.height)
        let c = CGPoint(x: canvas.width / 2, y: canvas.height / 2)
        let target = CGPoint(x: c.x + (p.x - c.x) / s, y: c.y + (p.y - c.y) / s)
        let origin = CGPoint(x: target.x + (base.minX - p.x) * s,
                             y: target.y + (base.minY - p.y) * s)
        return CGRect(x: origin.x, y: origin.y, width: base.width * s, height: base.height * s)
    }

    // MARK: Compose

    private let captionRenderer = CaptionRenderer()
    private let pointerRenderer = PointerRenderer()
    private let badgeRenderer = CaptionRenderer()

    public func compose(screen: CIImage?, camera: CIImage?, t: Double, project: Project,
                        cursor: CursorTrack?, size: CGSize, captions: [CaptionCue] = []) -> CIImage {
        let style = project.style
        let canvas = CGRect(origin: .zero, size: size)
        let short = min(size.width, size.height)

        var out = BackgroundPreset.preset(style.backgroundID)
            .image(size: size, t: t, motion: style.backgroundMotion)

        var zoom = zoomState(at: t, zooms: project.zooms, cursor: cursor)

        // A camera layout only applies when there is both a screen and a camera to arrange.
        let hasBoth = screen != nil && camera != nil
        let active = hasBoth ? project.layout(at: t) : nil
        let layoutAmount = CGFloat(active?.amount ?? 0)
        if layoutAmount > 0 {
            // Zooms relax while the layout is in, so the screen stays inside its half.
            zoom.scale = 1 + (zoom.scale - 1) * Double(1 - layoutAmount)
            zoom.amount *= Double(1 - layoutAmount)
        }
        let split = Self.splitRects(canvas: size, style: style)
        // Drawn after the camera so the bubble never covers it.
        var loupeImage: CIImage?

        if let screen, screen.extent.width > 1, screen.extent.height > 1 {
            let aspect = Double(screen.extent.width / screen.extent.height)
            let home = Self.baseScreenRect(canvas: size, screenAspect: aspect, style: style)
            var base = home
            var screenAlpha: CGFloat = 1
            if let active {
                switch active.layout {
                case .sideBySide:
                    base = Self.lerp(home, Self.fit(aspect: aspect, in: split.screen), layoutAmount)
                case .cameraFull:
                    screenAlpha = 1 - layoutAmount
                }
            }
            let rect = Self.zoomedRect(base: base, canvas: size, zoom: zoom)
            let radius = CGFloat(style.cornerRadius) * short * (rect.width / max(1, base.width))

            if style.shadow > 0.01, screenAlpha > 0.01 {
                out = faded(shadow(for: rect, radius: radius, strength: style.shadow, short: short)
                    .cropped(to: canvas), screenAlpha)
                    .composited(over: out)
            }

            let zoomFactor = rect.width / max(1, base.width)
            /// The screen with its clicks and pointer, filling `target`. The loupe
            /// draws it a second time, larger, so its content stays sharp.
            func screenLayer(in target: CGRect, unitScale: CGFloat) -> CIImage {
                var layer = place(screen, in: target)
                if style.clickHighlight, let cursor {
                    layer = clickEffects(on: layer, cursor: cursor, t: t, rect: target, style: style,
                                         unit: Double(short) * Double(unitScale))
                }
                if project.drawsPointer, let cursor {
                    let p = style.pointerSmooth ? cursor.smoothedPosition(at: t, window: 0.09) : cursor.position(at: t)
                    var alpha: CGFloat = 1
                    if style.pointerHideWhenIdle {
                        alpha = CGFloat(1 - min(1, max(0, (cursor.stillFor(at: t) - 3) / 0.35)))
                    }
                    // Off the recorded display or window: hide it rather than pin it to the edge.
                    alpha *= CGFloat(1 - min(1, cursor.outside(at: t) / 0.02))
                    if let p, alpha > 0.01 {
                        let at = CGPoint(x: target.minX + p.x * target.width, y: target.maxY - p.y * target.height)
                        // About the size the system pointer is on a normal display, times the chosen size.
                        let height = target.height * 0.024 * CGFloat(style.pointerSize)
                        if let pointer = pointerRenderer.image(shape: style.pointerShape, height: height, at: at, alpha: alpha) {
                            layer = pointer.composited(over: layer)
                        }
                    }
                }
                return layer
            }

            let layer = screenLayer(in: rect, unitScale: zoomFactor)

            if let cursor, let shown = project.loupe(at: t), screenAlpha > 0.01,
               let p = cursor.smoothedPosition(at: t, window: Self.loupeSmoothing) {
                loupeImage = loupe(segment: shown.segment, amount: shown.amount, pointer: p, screenRect: rect, canvas: size,
                                   alpha: screenAlpha) { target, factor in
                    screenLayer(in: target, unitScale: zoomFactor * factor)
                }
            }

            if screenAlpha > 0.01 {
                out = faded(masked(layer, to: rect, radius: radius).cropped(to: canvas), screenAlpha).composited(over: out)
            }
        }

        if let camera, style.cameraShape != .hidden || layoutAmount > 0, camera.extent.width > 1, camera.extent.height > 1 {
            let hasScreen = screen != nil
            if hasScreen {
                var target: CGRect?
                if let active {
                    switch active.layout {
                    case .sideBySide: target = split.camera
                    case .cameraFull: target = split.full
                    }
                }
                // A hidden bubble has nowhere to grow from, so the camera fades in instead.
                let alpha: CGFloat = style.cameraShape == .hidden ? layoutAmount : 1
                out = faded(cameraLayer(camera, style: style, zoom: zoom, canvas: size, target: target, amount: layoutAmount),
                            alpha).composited(over: out)
            } else {
                // Camera-only recording: the camera takes the screen's place.
                let aspect = Double(camera.extent.width / camera.extent.height)
                let rect = Self.baseScreenRect(canvas: size, screenAspect: aspect, style: style)
                let radius = CGFloat(style.cornerRadius) * short
                if style.shadow > 0.01 {
                    out = shadow(for: rect, radius: radius, strength: style.shadow, short: short)
                        .cropped(to: canvas).composited(over: out)
                }
                var cam = camera
                if style.cameraMirror { cam = mirrored(cam) }
                out = masked(place(cam, in: rect), to: rect, radius: radius).composited(over: out)
            }
        }

        if let loupeImage {
            out = loupeImage.composited(over: out)
        }

        let rate = project.rate(at: t)
        if rate > 1.01, style.speedBadge {
            let label = rate == rate.rounded() ? "\(Int(rate))× speed" : String(format: "%.1f× speed", rate)
            if let badge = badgeRenderer.image(text: label, canvas: size, badge: true) {
                out = badge.composited(over: out)
            }
        }

        if style.captionsBurnIn, let cue = Captions.cue(at: t, in: captions),
           let pill = captionRenderer.image(text: cue.text, canvas: size) {
            out = pill.composited(over: out)
        }

        return out.cropped(to: canvas)
    }

    /// Renders a composed frame into a pixel buffer (BGRA).
    public func render(_ image: CIImage, to buffer: CVPixelBuffer) {
        let bounds = CGRect(x: 0, y: 0, width: CVPixelBufferGetWidth(buffer), height: CVPixelBufferGetHeight(buffer))
        context.render(image, to: buffer, bounds: bounds, colorSpace: outputColorSpace)
    }

    public func cgImage(_ image: CIImage, size: CGSize) -> CGImage? {
        context.createCGImage(image, from: CGRect(origin: .zero, size: size), format: .RGBA8, colorSpace: sRGBColorSpace)
    }

    // MARK: Loupe

    /// Seconds either side of a frame the loupe averages the pointer over. Enough
    /// to take out hand tremor, little enough that the pointer stays near the middle.
    static let loupeSmoothing = 0.15

    /// A round magnifier centred on `pointer` (0...1 on the screen recording).
    /// `content` draws the screen filling a given rect, `factor` times its usual size.
    /// It grows and fades in with `amount`, and is kept inside the frame.
    private func loupe(segment: LoupeSegment, amount: Double, pointer: CGPoint, screenRect: CGRect,
                       canvas: CGSize, alpha: CGFloat,
                       content: (CGRect, CGFloat) -> CIImage) -> CIImage? {
        let a = CGFloat(amount)
        let short = min(canvas.width, canvas.height)
        let fullDiameter = CGFloat(min(0.8, max(0.05, segment.size))) * short
        let radius = fullDiameter / 2 * (0.6 + 0.4 * a)
        guard radius > 2 else { return nil }
        let m = 1 + (CGFloat(min(6, max(1, segment.magnification))) - 1) * a

        // The spot under the pointer, on the canvas.
        let p = CGPoint(x: screenRect.minX + pointer.x * screenRect.width,
                        y: screenRect.maxY - pointer.y * screenRect.height)
        // The lens sits over the pointer, but slides along the edge rather than leaving the frame.
        let border = max(2, fullDiameter * 0.018)
        let margin = border + short * 0.012
        let lo = radius + margin
        let c = CGPoint(x: canvas.width > 2 * lo ? min(max(p.x, lo), canvas.width - lo) : canvas.width / 2,
                        y: canvas.height > 2 * lo ? min(max(p.y, lo), canvas.height - lo) : canvas.height / 2)
        let lens = CGRect(x: c.x - radius, y: c.y - radius, width: radius * 2, height: radius * 2)

        // The screen drawn `m` times larger, placed so the spot under the pointer lands in the lens's middle.
        let big = CGRect(x: c.x + (screenRect.minX - p.x) * m, y: c.y + (screenRect.minY - p.y) * m,
                         width: screenRect.width * m, height: screenRect.height * m)
        // Parts of the lens past the screen's edge show a plain backing, not the background.
        var inside = roundedRect(lens, radius: radius, color: CIColor(red: 0.12, green: 0.13, blue: 0.15, alpha: 1))
        inside = masked(content(big, m), to: big.intersection(lens.insetBy(dx: -1, dy: -1)), radius: 0)
            .composited(over: inside)

        // Same look as the camera bubble: soft shadow and a thin light rim.
        let outer = lens.insetBy(dx: -border, dy: -border)
        let outerRadius = radius + border
        var out = shadow(for: outer, radius: outerRadius, strength: 0.6, short: short * 0.8)
        out = roundedRect(outer, radius: outerRadius, color: CIColor(red: 1, green: 1, blue: 1, alpha: 0.94)).composited(over: out)
        out = masked(inside, to: lens, radius: radius).composited(over: out)
        return faded(out.cropped(to: CGRect(origin: .zero, size: canvas)), alpha * CGFloat(min(1, amount * 1.4)))
    }

    // MARK: Clicks

    /// Draws every click still in its half second of life. `unit` is the output's
    /// shorter side scaled by the zoom, so effects grow with the picture.
    private func clickEffects(on input: CIImage, cursor: CursorTrack, t: Double, rect: CGRect,
                              style: Style, unit: Double) -> CIImage {
        var layer = input
        let life = style.clickEffect == .spotlight ? 0.7 : 0.5
        let (cr, cg, cb) = style.clickColor.rgb
        for click in cursor.clicks where t >= click.t && t < click.t + life {
            let u = (t - click.t) / life
            let fade = 1 - u
            let center = CGPoint(x: rect.minX + CGFloat(click.x) * rect.width,
                                 y: rect.maxY - CGFloat(click.y) * rect.height)
            func gradient(_ r0: Double, _ r1: Double, _ c0: CIColor, _ c1: CIColor) -> CIImage? {
                let g = CIFilter.radialGradient()
                g.center = center
                g.radius0 = Float(r0)
                g.radius1 = Float(r1)
                g.color0 = c0
                g.color1 = c1
                return g.outputImage?.cropped(to: rect)
            }
            let clear = CIColor(red: cr, green: cg, blue: cb, alpha: 0)
            switch style.clickEffect {
            case .ring:
                let r = (0.014 + 0.032 * u) * unit
                let width = max(2, r * 0.16)
                // A light ring alone vanishes on white pages; a dark edge either side reads on any content.
                if let dark = annulus(center, inner: r - width * 1.6, outer: r + width * 0.6, feather: width * 0.5,
                                      color: CIColor(red: 0, green: 0, blue: 0, alpha: 0.3 * fade)) {
                    layer = dark.cropped(to: rect).composited(over: layer)
                }
                if let ring = annulus(center, inner: r - width, outer: r, feather: width * 0.3,
                                      color: CIColor(red: cr, green: cg, blue: cb, alpha: 0.95 * fade)) {
                    layer = ring.cropped(to: rect).composited(over: layer)
                }
            case .pulse:
                let r = (0.014 + 0.034 * u) * unit
                if let halo = gradient(r * 0.9, r * 1.2, CIColor(red: 0, green: 0, blue: 0, alpha: 0.18 * fade),
                                       CIColor(red: 0, green: 0, blue: 0, alpha: 0)) {
                    layer = halo.composited(over: layer)
                }
                if let disc = gradient(0, r, CIColor(red: cr, green: cg, blue: cb, alpha: 0.42 * fade),
                                       CIColor(red: cr, green: cg, blue: cb, alpha: 0.12 * fade)) {
                    // The gradient filter fills everything past radius1 with color1; clip it to the disc.
                    let clip = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
                    let mask = CIFilter.radialGradient()
                    mask.center = center
                    mask.radius0 = Float(r * 0.96)
                    mask.radius1 = Float(r)
                    mask.color0 = .white
                    mask.color1 = .clear
                    let blend = CIFilter.blendWithAlphaMask()
                    blend.inputImage = disc.cropped(to: clip)
                    blend.backgroundImage = CIImage.empty()
                    blend.maskImage = mask.outputImage?.cropped(to: clip)
                    if let out = blend.outputImage { layer = out.composited(over: layer) }
                }
            case .spotlight:
                // Dim everything except a soft circle; ease in fast and out slowly.
                let strength = 0.4 * min(1, u / 0.15) * min(1, (1 - u) / 0.4)
                let r = 0.11 * unit
                if let dim = gradient(r, r * 1.5, CIColor(red: 0, green: 0, blue: 0, alpha: 0),
                                      CIColor(red: 0, green: 0, blue: 0, alpha: strength)) {
                    layer = dim.composited(over: layer)
                }
            }
        }
        return layer
    }

    /// A flat ring between two radii, with soft edges.
    private func annulus(_ center: CGPoint, inner: Double, outer: Double, feather: Double, color: CIColor) -> CIImage? {
        let box = CGRect(x: center.x - outer - 2, y: center.y - outer - 2, width: outer * 2 + 4, height: outer * 2 + 4)
        let disc = CIFilter.radialGradient()
        disc.center = center
        disc.radius0 = Float(max(0, outer - feather))
        disc.radius1 = Float(outer)
        disc.color0 = color
        disc.color1 = CIColor(red: color.red, green: color.green, blue: color.blue, alpha: 0)
        let hole = CIFilter.radialGradient()
        hole.center = center
        hole.radius0 = Float(max(0, inner - feather))
        hole.radius1 = Float(max(0.1, inner))
        hole.color0 = .clear
        hole.color1 = .white
        let blend = CIFilter.blendWithAlphaMask()
        blend.inputImage = disc.outputImage?.cropped(to: box)
        blend.backgroundImage = CIImage.empty()
        blend.maskImage = hole.outputImage?.cropped(to: box)
        return blend.outputImage?.cropped(to: box)
    }

    // MARK: Pieces

    /// Scales `image` to fill `rect` exactly. Lanczos keeps small text sharp
    /// when a Retina capture is scaled down.
    private func place(_ image: CIImage, in rect: CGRect) -> CIImage {
        let src = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
        let sx = rect.width / src.extent.width
        let sy = rect.height / src.extent.height
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = src.clampedToExtent()
        f.scale = Float(sy)
        f.aspectRatio = Float(sx / sy)
        let scaled = (f.outputImage ?? src).cropped(to: CGRect(x: 0, y: 0, width: rect.width, height: rect.height))
        return scaled.transformed(by: CGAffineTransform(translationX: rect.minX, y: rect.minY))
    }

    private func roundedRect(_ rect: CGRect, radius: CGFloat, color: CIColor) -> CIImage {
        let f = CIFilter.roundedRectangleGenerator()
        f.extent = rect
        f.radius = Float(max(0, min(radius, min(rect.width, rect.height) / 2)))
        f.color = color
        return f.outputImage ?? CIImage(color: color).cropped(to: rect)
    }

    private func masked(_ image: CIImage, to rect: CGRect, radius: CGFloat) -> CIImage {
        guard radius > 0.5 else { return image.cropped(to: rect) }
        let f = CIFilter.blendWithAlphaMask()
        f.inputImage = image.cropped(to: rect)
        f.backgroundImage = CIImage.empty()
        f.maskImage = roundedRect(rect, radius: radius, color: .white)
        return f.outputImage ?? image.cropped(to: rect)
    }

    private func shadow(for rect: CGRect, radius: CGFloat, strength: Double, short: CGFloat) -> CIImage {
        let blur = Double(short) * (0.012 + 0.03 * strength)
        let drop = short * CGFloat(0.006 + 0.016 * strength)
        let alpha = CGFloat(0.25 + 0.3 * strength)
        let shape = roundedRect(rect.offsetBy(dx: 0, dy: -drop), radius: radius,
                                color: CIColor(red: 0, green: 0, blue: 0, alpha: alpha))
        return shape.applyingGaussianBlur(sigma: blur)
    }

    private func mirrored(_ image: CIImage) -> CIImage {
        let e = image.extent
        return image.transformed(by: CGAffineTransform(scaleX: -1, y: 1)
            .translatedBy(x: -(e.minX * 2 + e.width), y: 0))
    }

    /// The camera as the usual bubble, or sliding toward `target` (a layout's camera area) by `amount`.
    private func cameraLayer(_ camera: CIImage, style: Style, zoom: ZoomState, canvas: CGSize,
                             target: CGRect?, amount: CGFloat) -> CIImage {
        let short = min(canvas.width, canvas.height)
        var side = CGFloat(style.cameraSize) * short
        if style.cameraShrinkOnZoom { side *= CGFloat(1 - 0.28 * zoom.amount) }
        let margin = short * 0.04
        let x: CGFloat
        let y: CGFloat
        switch style.cameraCorner {
        case .bottomLeft: x = margin; y = margin
        case .bottomRight: x = canvas.width - margin - side; y = margin
        case .topLeft: x = margin; y = canvas.height - margin - side
        case .topRight: x = canvas.width - margin - side; y = canvas.height - margin - side
        }
        let bubble = CGRect(x: x, y: y, width: side, height: side)
        let bubbleRadius = style.cameraShape == .rounded ? side * 0.22 : side / 2
        let a = target == nil ? 0 : amount
        let rect = target.map { Self.lerp(bubble, $0, a) } ?? bubble
        let radius = bubbleRadius + (CGFloat(style.cornerRadius) * short - bubbleRadius) * a

        // Centre-crop the camera to the shape it has to fill.
        let e = camera.extent
        let wanted = rect.width / max(1, rect.height)
        var crop = e
        if e.width / e.height > wanted {
            crop = CGRect(x: e.midX - e.height * wanted / 2, y: e.minY, width: e.height * wanted, height: e.height)
        } else {
            crop = CGRect(x: e.minX, y: e.midY - e.width / wanted / 2, width: e.width, height: e.width / wanted)
        }
        var cam = camera.cropped(to: crop)
        if style.cameraMirror { cam = mirrored(cam) }

        // The white rim belongs to the bubble; it thins away as the camera grows.
        let border = max(2, side * 0.018) * (1 - a)
        let outer = rect.insetBy(dx: -border, dy: -border)
        let outerRadius = radius + border
        var out = shadow(for: outer, radius: outerRadius, strength: 0.55 + 0.05 * Double(a), short: short * (0.7 + 0.3 * a))
        if border > 0.3 {
            out = roundedRect(outer, radius: outerRadius, color: CIColor(red: 1, green: 1, blue: 1, alpha: 0.94)).composited(over: out)
        }
        out = masked(place(cam, in: rect), to: rect, radius: radius).composited(over: out)
        return out.cropped(to: CGRect(origin: .zero, size: canvas))
    }

    private func faded(_ image: CIImage, _ alpha: CGFloat) -> CIImage {
        guard alpha < 0.995 else { return image }
        return image.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: max(0, alpha))])
    }

    // MARK: Layouts

    static func lerp(_ a: CGRect, _ b: CGRect, _ t: CGFloat) -> CGRect {
        CGRect(x: a.minX + (b.minX - a.minX) * t, y: a.minY + (b.minY - a.minY) * t,
               width: a.width + (b.width - a.width) * t, height: a.height + (b.height - a.height) * t)
    }

    /// The largest rect of `aspect` centred in `box`.
    static func fit(aspect: Double, in box: CGRect) -> CGRect {
        var w = box.width
        var h = w / CGFloat(aspect)
        if h > box.height {
            h = box.height
            w = h * CGFloat(aspect)
        }
        return CGRect(x: box.midX - w / 2, y: box.midY - h / 2, width: w, height: h)
    }

    /// Where things go in the camera layouts: the whole padded frame, and the two
    /// areas of side by side (left and right on wide canvases, stacked on tall ones).
    static func splitRects(canvas: CGSize, style: Style) -> (full: CGRect, screen: CGRect, camera: CGRect) {
        let short = min(canvas.width, canvas.height)
        let pad = max(CGFloat(style.padding) * short, short * 0.03)
        let full = CGRect(origin: .zero, size: canvas).insetBy(dx: pad, dy: pad)
        let gap = short * 0.03
        if canvas.width >= canvas.height {
            let cameraWidth = (full.width - gap) * 0.32
            let screen = CGRect(x: full.minX, y: full.minY, width: full.width - gap - cameraWidth, height: full.height)
            let cameraHeight = min(full.height, cameraWidth * 1.25)
            let camera = CGRect(x: full.maxX - cameraWidth, y: full.midY - cameraHeight / 2,
                                width: cameraWidth, height: cameraHeight)
            return (full, screen, camera)
        }
        let cameraHeight = (full.height - gap) * 0.36
        let screen = CGRect(x: full.minX, y: full.minY + cameraHeight + gap, width: full.width,
                            height: full.height - gap - cameraHeight)
        let camera = CGRect(x: full.minX, y: full.minY, width: full.width, height: cameraHeight)
        return (full, screen, camera)
    }
}
