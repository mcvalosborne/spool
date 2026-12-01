import SwiftUI
import SpoolCore

/// The strip under the preview: ruler, the clip with its trim handles, and
/// the zoom lane and, when there is a pointer track, the loupe lane. Everything is positioned on the screen recording's clock.
struct TimelineView: View {
    @ObservedObject var model: EditorModel
    @ObservedObject var playhead: Playhead

    private static let space = "timeline"
    private let rulerHeight: CGFloat = 20
    private let clipHeight: CGFloat = 44
    private let zoomHeight: CGFloat = 28
    private let gap: CGFloat = 8

    @State private var trimOrigin: Double?
    @State private var zoomOrigin: ZoomSegment?
    @State private var loupeOrigin: LoupeSegment?

    /// The loupe lane only appears when a loupe is possible or already there.
    private var showsLoupes: Bool { model.cursor != nil || !model.project.loupes.isEmpty }
    private var loupeLaneHeight: CGFloat { showsLoupes ? gap + zoomHeight : 0 }
    private var totalHeight: CGFloat { rulerHeight + clipHeight + gap + zoomHeight + loupeLaneHeight }

    var body: some View {
        GeometryReader { geo in
            let width = max(1, geo.size.width)
            let duration = max(model.project.duration, 0.001)
            let scale = width / duration

            ZStack(alignment: .topLeading) {
                ruler(width: width, duration: duration, scale: scale)
                clip(width: width, scale: scale)
                    .offset(y: rulerHeight)
                zoomLane(width: width, scale: scale)
                    .offset(y: rulerHeight + clipHeight + gap)
                if showsLoupes {
                    loupeLane(width: width, scale: scale)
                        .offset(y: rulerHeight + clipHeight + gap + zoomHeight + gap)
                }
                // Chapter starts, as small flags on the ruler.
                ForEach(model.project.chapters) { chapter in
                    RoundedRectangle(cornerRadius: 1.5)
                        .fill(Theme.accent)
                        .frame(width: 3, height: rulerHeight - 4)
                        .offset(x: min(max(0, chapter.time * scale - 1.5), width - 3), y: 2)
                        .help(chapter.title)
                        .accessibilityLabel("Chapter: \(chapter.title)")
                }
                Rectangle()
                    .fill(Theme.text)
                    .frame(width: 2, height: totalHeight)
                    .offset(x: min(max(0, playhead.time * scale - 1), width - 2))
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
            .coordinateSpace(name: Self.space)
        }
        .frame(height: totalHeight)
    }

    // MARK: Ruler

    private func ruler(width: CGFloat, duration: Double, scale: CGFloat) -> some View {
        let step = Self.tickStep(scale: scale)
        let count = Int(duration / step)
        return ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(0...max(0, count), id: \.self) { index in
                let x = Double(index) * step * scale
                if x <= width - 28 {
                    Text(formatTime(Double(index) * step))
                        .font(.system(size: 10).monospacedDigit())
                        .foregroundStyle(Theme.muted)
                        .offset(x: x + 3, y: 2)
                }
                Rectangle().fill(Theme.border).frame(width: 1, height: 6).offset(x: x, y: rulerHeight - 6)
            }
        }
        .frame(width: width, height: rulerHeight, alignment: .topLeading)
        .contentShape(Rectangle())
        .gesture(scrub(scale: scale))
        .accessibilityHidden(true)
    }

    private static func tickStep(scale: CGFloat) -> Double {
        let steps: [Double] = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
        return steps.first { $0 * scale >= 64 } ?? 3600
    }

    private func scrub(scale: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .named(Self.space))
            .onChanged { value in model.seek(to: value.location.x / scale) }
    }

    // MARK: Clip and trim

    private func clip(width: CGFloat, scale: CGFloat) -> some View {
        let project = model.project
        let startX = project.trimStart * scale
        let endX = project.effectiveTrimEnd * scale
        let handle: CGFloat = 10

        return ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 8)
                .fill(Theme.raised)
                .frame(width: width, height: clipHeight)
            // Kept part.
            RoundedRectangle(cornerRadius: 8)
                .fill(Theme.accent.opacity(0.22))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.accent, lineWidth: 1.5))
                .frame(width: max(handle * 2, endX - startX), height: clipHeight)
                .offset(x: startX)
            // Cut-out stretches.
            ForEach(Array(project.cuts.enumerated()), id: \.offset) { _, cut in
                let a = max(cut.start, project.trimStart)
                let b = min(cut.end, project.effectiveTrimEnd)
                if b > a {
                    Rectangle()
                        .fill(Theme.ground.opacity(0.85))
                        .frame(width: max(1, (b - a) * scale), height: clipHeight - 3)
                        .offset(x: a * scale, y: 1.5)
                        .allowsHitTesting(false)
                }
            }
            // Sped-up stretches: a blue band with its speed. Drag an end to adjust.
            ForEach(project.speeds) { range in
                let w = max(6, (range.end - range.start) * scale)
                ZStack {
                    Rectangle().fill(Color(red: 0.3, green: 0.55, blue: 1).opacity(0.38))
                    if w > 30 {
                        Text("\(range.rate == range.rate.rounded() ? String(Int(range.rate)) : String(format: "%.1f", range.rate))×")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: w, height: 16)
                .offset(x: range.start * scale, y: 3)
                .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
                    .onChanged { value in
                        let t = min(max(0, value.location.x / scale), project.duration)
                        // Whichever end is nearer the pointer moves.
                        let moveStart = abs(value.startLocation.x / scale - range.start) < abs(value.startLocation.x / scale - range.end)
                        model.updateSpeed(range.id) { r in
                            if moveStart { r.start = min(t, r.end - 0.5) } else { r.end = max(t, r.start + 0.5) }
                        }
                    })
                .help("Plays at \(Int(range.rate))×. Drag an end to adjust.")
            }
            // Camera layouts: a purple band along the bottom. Drag an end to adjust.
            ForEach(project.layouts) { segment in
                let w = max(6, (segment.end - segment.start) * scale)
                ZStack {
                    Rectangle().fill(Color(red: 0.66, green: 0.45, blue: 1).opacity(0.5))
                    if w > 44 {
                        Image(systemName: segment.layout == .cameraFull ? "person.crop.rectangle" : "rectangle.split.2x1")
                            .font(.system(size: 9, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: w, height: 14)
                .offset(x: segment.start * scale, y: clipHeight - 17)
                .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
                    .onChanged { value in
                        let t = min(max(0, value.location.x / scale), project.duration)
                        let from = value.startLocation.x / scale
                        let moveStart = abs(from - segment.start) < abs(from - segment.end)
                        model.updateLayout(segment.id) { s in
                            if moveStart { s.start = min(t, s.end - 1) } else { s.end = max(t, s.start + 1) }
                        }
                    })
                .help(segment.layout == .cameraFull ? "Camera full screen. Drag an end to adjust." : "Side by side. Drag an end to adjust.")
            }
            // Clicks, as small marks along the bottom.
            if let clicks = model.cursor?.clicks {
                ForEach(Array(clicks.enumerated()), id: \.offset) { _, click in
                    Circle().fill(Theme.text.opacity(0.7)).frame(width: 4, height: 4)
                        .offset(x: click.t * scale - 2, y: clipHeight - 10)
                }
                .allowsHitTesting(false)
            }
        }
        .frame(width: width, height: clipHeight, alignment: .topLeading)
        .contentShape(Rectangle())
        .gesture(scrub(scale: scale))
        .overlay(alignment: .topLeading) {
            trimHandle(label: "Trim start", x: startX, width: handle) { origin, delta in
                model.setTrimStart(origin + delta / scale)
            } origin: { model.project.trimStart }
        }
        .overlay(alignment: .topLeading) {
            trimHandle(label: "Trim end", x: max(startX + handle, endX - handle), width: handle) { origin, delta in
                model.setTrimEnd(origin + delta / scale)
            } origin: { model.project.effectiveTrimEnd }
        }
    }

    private func trimHandle(label: String, x: CGFloat, width: CGFloat,
                            change: @escaping (Double, CGFloat) -> Void,
                            origin: @escaping () -> Double) -> some View {
        RoundedRectangle(cornerRadius: 4)
            .fill(Theme.accent)
            .overlay(RoundedRectangle(cornerRadius: 1).fill(Theme.onAccent).frame(width: 2, height: 16))
            .frame(width: width, height: clipHeight)
            // A wider invisible area so the handle is easy to grab.
            .padding(.horizontal, 6)
            .contentShape(Rectangle())
            .offset(x: x - 6)
            .gesture(
                DragGesture(minimumDistance: 1, coordinateSpace: .named(Self.space))
                    .onChanged { value in
                        if trimOrigin == nil { trimOrigin = origin() }
                        change(trimOrigin ?? 0, value.translation.width)
                    }
                    .onEnded { _ in trimOrigin = nil }
            )
            .onHover { inside in
                if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() }
            }
            .help(label)
            .accessibilityLabel(label)
    }

    // MARK: Zooms

    private func zoomLane(width: CGFloat, scale: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 6)
                .fill(Theme.panel)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hairline))
                .frame(width: width, height: zoomHeight)
                .contentShape(Rectangle())
                .onTapGesture { model.selectedZoom = nil }
            if model.project.zooms.isEmpty {
                Text("No zooms yet")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .frame(width: width, height: zoomHeight)
                    .allowsHitTesting(false)
            }
            ForEach(model.project.zooms) { zoom in
                zoomBar(zoom, scale: scale)
            }
        }
        .frame(width: width, height: zoomHeight, alignment: .topLeading)
    }

    private func zoomBar(_ zoom: ZoomSegment, scale: CGFloat) -> some View {
        let selected = model.selectedZoom == zoom.id
        let barWidth = max(14, (zoom.end - zoom.start) * scale)
        let edge: CGFloat = 7

        return ZStack {
            RoundedRectangle(cornerRadius: 5)
                .fill(Theme.blue.opacity(selected ? 1 : 0.6))
                .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(selected ? Theme.text : .clear, lineWidth: 1.5))
            if barWidth > 58 {
                Text(String(format: "%@ %.1f×", zoom.auto ? "Auto" : "Zoom", zoom.scale))
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .allowsHitTesting(false)
            }
        }
        .frame(width: barWidth, height: zoomHeight - 6)
        .contentShape(Rectangle())
        .onTapGesture {
            model.selectedZoom = zoom.id
            model.seek(to: zoom.start + min(0.6, (zoom.end - zoom.start) / 2))
        }
        .gesture(zoomDrag(zoom, scale: scale) { origin, delta, bounds in
            let length = origin.end - origin.start
            let start = min(max(origin.start + delta, bounds.lowerBound), max(bounds.lowerBound, bounds.upperBound - length))
            return (start, start + length)
        })
        .overlay(alignment: .leading) {
            edgeHandle(width: edge).gesture(zoomDrag(zoom, scale: scale) { origin, delta, bounds in
                let start = min(max(origin.start + delta, bounds.lowerBound), origin.end - EditorModel.minimumZoom)
                return (start, origin.end)
            })
        }
        .overlay(alignment: .trailing) {
            edgeHandle(width: edge).gesture(zoomDrag(zoom, scale: scale) { origin, delta, bounds in
                let end = max(min(origin.end + delta, bounds.upperBound), origin.start + EditorModel.minimumZoom)
                return (origin.start, end)
            })
        }
        .offset(x: zoom.start * scale, y: 3)
        .accessibilityElement()
        .accessibilityLabel("Zoom from \(formatTime(zoom.start)) to \(formatTime(zoom.end))")
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func edgeHandle(width: CGFloat) -> some View {
        Color.clear
            .frame(width: width, height: zoomHeight - 6)
            .contentShape(Rectangle())
            .onHover { inside in
                if inside { NSCursor.resizeLeftRight.push() } else { NSCursor.pop() }
            }
    }

    /// One drag gesture for move / stretch-left / stretch-right. `apply`
    /// turns the starting segment and the drag distance (in seconds) into a
    /// new start and end, staying inside `bounds`.
    private func zoomDrag(_ zoom: ZoomSegment, scale: CGFloat,
                          apply: @escaping (ZoomSegment, Double, ClosedRange<Double>) -> (Double, Double)) -> some Gesture {
        DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
            .onChanged { value in
                if zoomOrigin?.id != zoom.id {
                    zoomOrigin = zoom
                    model.selectedZoom = zoom.id
                }
                guard let origin = zoomOrigin else { return }
                let bounds = model.zoomBounds(zoom.id)
                let (start, end) = apply(origin, value.translation.width / scale, bounds)
                guard end - start >= EditorModel.minimumZoom - 0.0001 else { return }
                model.updateZoom(zoom.id) {
                    $0.start = start
                    $0.end = end
                }
            }
            .onEnded { _ in zoomOrigin = nil }
    }

    // MARK: Loupes

    private static let loupeColor = Color(red: 0.24, green: 0.75, blue: 0.55)

    private func loupeLane(width: CGFloat, scale: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 6)
                .fill(Theme.panel)
                .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(Theme.hairline))
                .frame(width: width, height: zoomHeight)
                .contentShape(Rectangle())
                .onTapGesture { model.selectedLoupe = nil }
            if model.project.loupes.isEmpty {
                Text("No loupes yet")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .frame(width: width, height: zoomHeight)
                    .allowsHitTesting(false)
            }
            ForEach(model.project.loupes) { loupe in
                loupeBar(loupe, scale: scale)
            }
        }
        .frame(width: width, height: zoomHeight, alignment: .topLeading)
    }

    private func loupeBar(_ loupe: LoupeSegment, scale: CGFloat) -> some View {
        let selected = model.selectedLoupe == loupe.id
        let barWidth = max(14, (loupe.end - loupe.start) * scale)
        let edge: CGFloat = 7

        return ZStack {
            RoundedRectangle(cornerRadius: 5)
                .fill(Self.loupeColor.opacity(selected ? 1 : 0.6))
                .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(selected ? Theme.text : .clear, lineWidth: 1.5))
            if barWidth > 58 {
                Text(String(format: "Loupe %.1f×", loupe.magnification))
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .allowsHitTesting(false)
            }
        }
        .frame(width: barWidth, height: zoomHeight - 6)
        .contentShape(Rectangle())
        .onTapGesture {
            model.selectedLoupe = loupe.id
            model.seek(to: loupe.start + min(0.6, (loupe.end - loupe.start) / 2))
        }
        .gesture(loupeDrag(loupe, scale: scale) { origin, delta, bounds in
            let length = origin.end - origin.start
            let start = min(max(origin.start + delta, bounds.lowerBound), max(bounds.lowerBound, bounds.upperBound - length))
            return (start, start + length)
        })
        .overlay(alignment: .leading) {
            edgeHandle(width: edge).gesture(loupeDrag(loupe, scale: scale) { origin, delta, bounds in
                let start = min(max(origin.start + delta, bounds.lowerBound), origin.end - EditorModel.minimumZoom)
                return (start, origin.end)
            })
        }
        .overlay(alignment: .trailing) {
            edgeHandle(width: edge).gesture(loupeDrag(loupe, scale: scale) { origin, delta, bounds in
                let end = max(min(origin.end + delta, bounds.upperBound), origin.start + EditorModel.minimumZoom)
                return (origin.start, end)
            })
        }
        .offset(x: loupe.start * scale, y: 3)
        .accessibilityElement()
        .accessibilityLabel("Loupe from \(formatTime(loupe.start)) to \(formatTime(loupe.end))")
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    /// Move / stretch-left / stretch-right for a loupe, like `zoomDrag`.
    private func loupeDrag(_ loupe: LoupeSegment, scale: CGFloat,
                           apply: @escaping (LoupeSegment, Double, ClosedRange<Double>) -> (Double, Double)) -> some Gesture {
        DragGesture(minimumDistance: 2, coordinateSpace: .named(Self.space))
            .onChanged { value in
                if loupeOrigin?.id != loupe.id {
                    loupeOrigin = loupe
                    model.selectedLoupe = loupe.id
                }
                guard let origin = loupeOrigin else { return }
                let bounds = model.loupeBounds(loupe.id)
                let (start, end) = apply(origin, value.translation.width / scale, bounds)
                guard end - start >= EditorModel.minimumZoom - 0.0001 else { return }
                model.updateLoupe(loupe.id) {
                    $0.start = start
                    $0.end = end
                }
            }
            .onEnded { _ in loupeOrigin = nil }
    }
}
