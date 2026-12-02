import Foundation
import CoreGraphics

// MARK: - Style

public enum CameraShape: String, Codable, CaseIterable, Sendable {
    case circle, rounded, hidden
}

public enum Corner: String, Codable, CaseIterable, Sendable {
    case bottomLeft, bottomRight, topLeft, topRight
}

/// What a click looks like in the finished video.
public enum ClickEffect: String, Codable, CaseIterable, Sendable {
    /// A thin ring that grows and fades.
    case ring
    /// A soft filled disc that swells and fades.
    case pulse
    /// The rest of the screen dims for a moment around the click.
    case spotlight
}

public enum ClickColor: String, Codable, CaseIterable, Sendable {
    case white, orange, yellow, blue

    var rgb: (Double, Double, Double) {
        switch self {
        case .white: return (1, 1, 1)
        case .orange: return (1, 0.42, 0.24)
        case .yellow: return (1, 0.84, 0.2)
        case .blue: return (0.3, 0.55, 1)
        }
    }
}

/// The pointer Spool draws when the recording was made without the system one.
public enum PointerShape: String, Codable, CaseIterable, Sendable {
    case arrow, dot, ring
}

public enum CanvasAspect: String, Codable, CaseIterable, Sendable {
    case wide = "16:9"
    case classic = "4:3"
    case square = "1:1"
    case tall = "9:16"
    case native = "Match screen"

    /// Width divided by height. `native` falls back to the screen's own aspect.
    public func ratio(screenAspect: Double) -> Double {
        switch self {
        case .wide: return 16.0 / 9.0
        case .classic: return 4.0 / 3.0
        case .square: return 1.0
        case .tall: return 9.0 / 16.0
        case .native: return screenAspect
        }
    }
}

/// Background colours saved inside a project, so a brand background still looks the same
/// after the brand changes on the share site.
public struct CustomBackground: Codable, Equatable, Sendable {
    public var name: String
    public var base: [String]
    public var blobs: [String]

    public init(name: String, base: [String], blobs: [String]) {
        self.name = name
        self.base = base
        self.blobs = blobs
    }
}

/// Everything that controls how a frame looks. All sizes are fractions of the
/// output so a project renders the same at 720p and at 4K.
public struct Style: Codable, Equatable, Sendable {
    public var backgroundID: String = "aurora"
    public var backgroundMotion: Bool = true
    /// The colours behind `backgroundID == "brand"`.
    public var customBackground: CustomBackground?
    /// Gap around the screen, as a fraction of the output's shorter side.
    public var padding: Double = 0.07
    /// Corner radius of the screen, as a fraction of the output's shorter side.
    public var cornerRadius: Double = 0.022
    /// 0 = no shadow, 1 = heaviest.
    public var shadow: Double = 0.6
    public var aspect: CanvasAspect = .wide
    public var cameraShape: CameraShape = .circle
    /// Camera bubble size as a fraction of the output's shorter side.
    public var cameraSize: Double = 0.22
    public var cameraCorner: Corner = .bottomLeft
    public var cameraMirror: Bool = true
    public var cameraShrinkOnZoom: Bool = true
    public var clickHighlight: Bool = true
    public var clickEffect: ClickEffect = .ring
    public var clickColor: ClickColor = .white
    public var pointerShape: PointerShape = .arrow
    /// 1 = the size it was on screen; up to 3.
    public var pointerSize: Double = 1.4
    /// Fade the pointer out after it has been still for three seconds.
    public var pointerHideWhenIdle: Bool = false
    /// Glide over small jitters instead of copying every twitch of the hand.
    public var pointerSmooth: Bool = true
    /// Show a small "3× speed" label while a sped-up stretch plays.
    public var speedBadge: Bool = true
    /// Draw the transcript into the video as captions.
    public var captionsBurnIn: Bool = false

    public init() {}

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Style()
        backgroundID = try c.decodeIfPresent(String.self, forKey: .backgroundID) ?? d.backgroundID
        backgroundMotion = try c.decodeIfPresent(Bool.self, forKey: .backgroundMotion) ?? d.backgroundMotion
        customBackground = try c.decodeIfPresent(CustomBackground.self, forKey: .customBackground)
        padding = try c.decodeIfPresent(Double.self, forKey: .padding) ?? d.padding
        cornerRadius = try c.decodeIfPresent(Double.self, forKey: .cornerRadius) ?? d.cornerRadius
        shadow = try c.decodeIfPresent(Double.self, forKey: .shadow) ?? d.shadow
        aspect = try c.decodeIfPresent(CanvasAspect.self, forKey: .aspect) ?? d.aspect
        cameraShape = try c.decodeIfPresent(CameraShape.self, forKey: .cameraShape) ?? d.cameraShape
        cameraSize = try c.decodeIfPresent(Double.self, forKey: .cameraSize) ?? d.cameraSize
        cameraCorner = try c.decodeIfPresent(Corner.self, forKey: .cameraCorner) ?? d.cameraCorner
        cameraMirror = try c.decodeIfPresent(Bool.self, forKey: .cameraMirror) ?? d.cameraMirror
        cameraShrinkOnZoom = try c.decodeIfPresent(Bool.self, forKey: .cameraShrinkOnZoom) ?? d.cameraShrinkOnZoom
        clickHighlight = try c.decodeIfPresent(Bool.self, forKey: .clickHighlight) ?? d.clickHighlight
        captionsBurnIn = try c.decodeIfPresent(Bool.self, forKey: .captionsBurnIn) ?? d.captionsBurnIn
        speedBadge = try c.decodeIfPresent(Bool.self, forKey: .speedBadge) ?? d.speedBadge
        clickEffect = try c.decodeIfPresent(ClickEffect.self, forKey: .clickEffect) ?? d.clickEffect
        clickColor = try c.decodeIfPresent(ClickColor.self, forKey: .clickColor) ?? d.clickColor
        pointerShape = try c.decodeIfPresent(PointerShape.self, forKey: .pointerShape) ?? d.pointerShape
        pointerSize = try c.decodeIfPresent(Double.self, forKey: .pointerSize) ?? d.pointerSize
        pointerHideWhenIdle = try c.decodeIfPresent(Bool.self, forKey: .pointerHideWhenIdle) ?? d.pointerHideWhenIdle
        pointerSmooth = try c.decodeIfPresent(Bool.self, forKey: .pointerSmooth) ?? d.pointerSmooth
    }
}

extension Style {
    private static let defaultKey = "spool.defaultStyle"

    /// The look new recordings and imports start with: the one saved with
    /// "Save as default" in the editor, or Spool's own if none was saved.
    public static var savedDefault: Style {
        guard let data = UserDefaults.standard.data(forKey: defaultKey),
              let style = try? JSONDecoder().decode(Style.self, from: data) else { return Style() }
        return style
    }

    public static func saveAsDefault(_ style: Style) {
        if let data = try? JSONEncoder().encode(style) { UserDefaults.standard.set(data, forKey: defaultKey) }
    }

    /// Back to Spool's built-in look for new recordings.
    public static func clearSavedDefault() {
        UserDefaults.standard.removeObject(forKey: defaultKey)
    }
}

// MARK: - Zoom

public struct ZoomSegment: Codable, Equatable, Identifiable, Sendable {
    public var id: UUID = UUID()
    /// Seconds on the screen recording's own clock (before trimming).
    public var start: Double
    public var end: Double
    public var scale: Double = 1.8
    /// When true the zoom follows the (smoothed) pointer; otherwise it holds on `centerX/centerY`.
    public var followCursor: Bool = true
    /// Fixed focus point, 0...1 from the top-left of the screen recording.
    public var centerX: Double = 0.5
    public var centerY: Double = 0.5
    /// True when Spool created this from clicks, false once the user edits it.
    public var auto: Bool = false

    public init(start: Double, end: Double, scale: Double = 1.8, followCursor: Bool = true,
                centerX: Double = 0.5, centerY: Double = 0.5, auto: Bool = false) {
        self.start = start
        self.end = end
        self.scale = scale
        self.followCursor = followCursor
        self.centerX = centerX
        self.centerY = centerY
        self.auto = auto
    }
}

// MARK: - Loupe

/// A round magnifier that sits over the pointer for a stretch of the video,
/// so small UI is readable without losing the rest of the screen.
/// Times are on the screen recording's clock.
public struct LoupeSegment: Codable, Equatable, Identifiable, Sendable {
    public static let defaultMagnification = 2.0
    /// Diameter as a fraction of the output's shorter side (its height on a landscape video).
    public static let defaultSize = 0.22

    public var id: UUID = UUID()
    public var start: Double
    public var end: Double
    /// How many times larger things look inside the loupe.
    public var magnification: Double = LoupeSegment.defaultMagnification
    /// Diameter as a fraction of the output's shorter side (its height on a landscape video).
    public var size: Double = LoupeSegment.defaultSize

    public init(start: Double, end: Double, magnification: Double = LoupeSegment.defaultMagnification,
                size: Double = LoupeSegment.defaultSize) {
        self.start = start
        self.end = end
        self.magnification = magnification
        self.size = size
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID()
        start = try c.decodeIfPresent(Double.self, forKey: .start) ?? 0
        end = try c.decodeIfPresent(Double.self, forKey: .end) ?? 0
        magnification = try c.decodeIfPresent(Double.self, forKey: .magnification) ?? Self.defaultMagnification
        size = try c.decodeIfPresent(Double.self, forKey: .size) ?? Self.defaultSize
    }
}

// MARK: - Media

public struct MediaRef: Codable, Equatable, Sendable {
    public var file: String
    /// Seconds this file starts after the screen recording's first frame (can be negative).
    public var offset: Double = 0
    public var width: Int = 0
    public var height: Int = 0

    public init(file: String, offset: Double = 0, width: Int = 0, height: Int = 0) {
        self.file = file
        self.offset = offset
        self.width = width
        self.height = height
    }
}

public struct ShareInfo: Codable, Equatable, Sendable {
    public var id: String
    public var url: String
    public var uploadedAt: Date
    public var sizeBytes: Int64
    /// Whether the link was given a password from this Mac (it can also be changed on the share site).
    public var hasPassword: Bool?

    public init(id: String, url: String, uploadedAt: Date, sizeBytes: Int64) {
        self.id = id
        self.url = url
        self.uploadedAt = uploadedAt
        self.sizeBytes = sizeBytes
    }
}

// MARK: - Cuts

/// A stretch removed from the middle of the recording, in seconds on the
/// screen recording's clock.
public struct Cut: Codable, Equatable, Sendable {
    public var start: Double
    public var end: Double

    public init(start: Double, end: Double) {
        self.start = start
        self.end = end
    }
}

/// How the screen and the camera share the frame for a stretch of the video.
public enum CameraLayout: String, Codable, CaseIterable, Sendable {
    /// The camera fills the frame and the screen is hidden: intros, outros, a point made to camera.
    case cameraFull
    /// Screen and camera next to each other.
    case sideBySide
}

/// A stretch that uses a different layout from the usual camera bubble.
/// Times are on the screen recording's clock.
public struct LayoutSegment: Codable, Equatable, Identifiable, Sendable {
    public var id: UUID = UUID()
    public var start: Double
    public var end: Double
    public var layout: CameraLayout

    public init(start: Double, end: Double, layout: CameraLayout) {
        self.start = start
        self.end = end
        self.layout = layout
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID()
        start = try c.decodeIfPresent(Double.self, forKey: .start) ?? 0
        end = try c.decodeIfPresent(Double.self, forKey: .end) ?? 0
        layout = try c.decodeIfPresent(CameraLayout.self, forKey: .layout) ?? .cameraFull
    }
}

/// A stretch that plays faster than it was recorded: typing, waiting, loading.
/// Times are on the screen recording's clock. Sound is muted while it plays.
public struct SpeedRange: Codable, Equatable, Identifiable, Sendable {
    public var id: UUID = UUID()
    public var start: Double
    public var end: Double
    public var rate: Double = 3

    public init(start: Double, end: Double, rate: Double = 3) {
        self.start = start
        self.end = end
        self.rate = rate
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID()
        start = try c.decodeIfPresent(Double.self, forKey: .start) ?? 0
        end = try c.decodeIfPresent(Double.self, forKey: .end) ?? 0
        rate = try c.decodeIfPresent(Double.self, forKey: .rate) ?? 3
    }
}

/// One stretch that is kept, and where it starts in the finished video.
public struct KeptRange: Equatable, Sendable {
    public var start: Double
    public var end: Double
    /// Seconds from the start of the finished video.
    public var playStart: Double
    /// How many times faster than recorded this stretch plays.
    public var rate: Double = 1
    /// Seconds this stretch lasts in the finished video.
    public var length: Double { (end - start) / rate }
}

// MARK: - Project

public struct Project: Codable, Equatable, Identifiable, Sendable {
    public static let currentVersion = 1

    public var version: Int = Project.currentVersion
    public var id: UUID = UUID()
    public var title: String
    public var createdAt: Date = Date()
    /// Length of the screen recording in seconds.
    public var duration: Double = 0
    public var screen: MediaRef?
    public var camera: MediaRef?
    public var micAudio: MediaRef?
    public var systemAudio: MediaRef?
    public var cursorFile: String?
    public var style: Style = Style()
    public var zooms: [ZoomSegment] = []
    public var trimStart: Double = 0
    /// nil means "to the end".
    public var trimEnd: Double?
    public var share: ShareInfo?
    /// Stretches cut out of the middle. Sorted, never overlapping.
    public var cuts: [Cut] = []
    public var transcriptFile: String?
    /// Library folder this recording sits in; nil means none. Also sent to the share site.
    public var folder: String?
    /// Stretches where the camera goes full screen or sits beside the screen. Sorted, never overlapping.
    public var layouts: [LayoutSegment] = []
    /// Stretches that play faster. Sorted, never overlapping.
    public var speeds: [SpeedRange] = []
    /// True when the screen was recorded without the system pointer, so Spool
    /// draws its own and it can be resized and restyled.
    public var drawsPointer: Bool = false
    /// Named points viewers can jump to, sent to the share site with the video.
    public var chapters: [Chapter] = []
    /// Send captions with the share link so viewers get a CC button.
    public var shareCaptions: Bool = true
    /// Optional button under the shared video, e.g. "Book a call".
    public var ctaLabel: String = ""
    public var ctaURL: String = ""
    /// Stretches where a magnifier follows the pointer. Sorted, never overlapping.
    public var loupes: [LoupeSegment] = []

    public init(title: String) {
        self.title = title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
        id = try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID()
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? "Untitled"
        createdAt = try c.decodeIfPresent(Date.self, forKey: .createdAt) ?? Date()
        duration = try c.decodeIfPresent(Double.self, forKey: .duration) ?? 0
        screen = try c.decodeIfPresent(MediaRef.self, forKey: .screen)
        camera = try c.decodeIfPresent(MediaRef.self, forKey: .camera)
        micAudio = try c.decodeIfPresent(MediaRef.self, forKey: .micAudio)
        systemAudio = try c.decodeIfPresent(MediaRef.self, forKey: .systemAudio)
        cursorFile = try c.decodeIfPresent(String.self, forKey: .cursorFile)
        style = try c.decodeIfPresent(Style.self, forKey: .style) ?? Style()
        zooms = try c.decodeIfPresent([ZoomSegment].self, forKey: .zooms) ?? []
        trimStart = try c.decodeIfPresent(Double.self, forKey: .trimStart) ?? 0
        trimEnd = try c.decodeIfPresent(Double.self, forKey: .trimEnd)
        share = try c.decodeIfPresent(ShareInfo.self, forKey: .share)
        cuts = try c.decodeIfPresent([Cut].self, forKey: .cuts) ?? []
        transcriptFile = try c.decodeIfPresent(String.self, forKey: .transcriptFile)
        folder = try c.decodeIfPresent(String.self, forKey: .folder)
        layouts = try c.decodeIfPresent([LayoutSegment].self, forKey: .layouts) ?? []
        speeds = try c.decodeIfPresent([SpeedRange].self, forKey: .speeds) ?? []
        drawsPointer = try c.decodeIfPresent(Bool.self, forKey: .drawsPointer) ?? false
        chapters = try c.decodeIfPresent([Chapter].self, forKey: .chapters) ?? []
        shareCaptions = try c.decodeIfPresent(Bool.self, forKey: .shareCaptions) ?? true
        ctaLabel = try c.decodeIfPresent(String.self, forKey: .ctaLabel) ?? ""
        ctaURL = try c.decodeIfPresent(String.self, forKey: .ctaURL) ?? ""
        loupes = try c.decodeIfPresent([LoupeSegment].self, forKey: .loupes) ?? []
    }

    public var effectiveTrimEnd: Double {
        let end = trimEnd ?? duration
        return min(max(end, trimStart), duration)
    }

    /// Length of the finished video: what is left after trimming and cuts.
    public var playDuration: Double { keptRanges.reduce(0) { $0 + $1.length } }

    /// The stretches that make up the finished video, in order.
    public var keptRanges: [KeptRange] {
        let lo = trimStart
        let hi = effectiveTrimEnd
        var result: [KeptRange] = []
        var at = lo
        var play = 0.0
        let fast = speeds.filter { $0.end - $0.start >= 0.3 && $0.rate > 1.01 }.sorted { $0.start < $1.start }
        func add(_ a: Double, _ b: Double, rate: Double) {
            // Slivers shorter than a couple of frames only cause flicker.
            guard (b - a) / rate >= 0.05 else { return }
            result.append(KeptRange(start: a, end: b, playStart: play, rate: rate))
            play += (b - a) / rate
        }
        /// Keeps `a...b`, split wherever a faster stretch starts or ends.
        func keep(_ a: Double, _ b: Double) {
            var cursor = a
            for s in fast where s.end > a && s.start < b {
                let from = max(s.start, cursor)
                let to = min(s.end, b)
                guard to > from else { continue }
                if from > cursor { add(cursor, from, rate: 1) }
                add(from, to, rate: min(8, s.rate))
                cursor = to
            }
            if b > cursor { add(cursor, b, rate: 1) }
        }
        for cut in cuts.sorted(by: { $0.start < $1.start }) {
            let a = max(cut.start, lo)
            let b = min(cut.end, hi)
            guard b > a else { continue }
            if a > at { keep(at, a) }
            at = max(at, b)
        }
        if hi > at { keep(at, hi) }
        return result
    }

    /// Time on the recording's clock for a moment in the finished video.
    public func sourceTime(atPlay play: Double) -> Double {
        let ranges = keptRanges
        guard let last = ranges.last else { return trimStart }
        for r in ranges where play < r.playStart + r.length {
            return r.start + max(0, play - r.playStart) * r.rate
        }
        return last.end
    }

    /// Moment in the finished video for a time on the recording's clock.
    /// A time inside a cut maps to the point where the cut was made.
    public func playTime(atSource t: Double) -> Double {
        var play = 0.0
        for r in keptRanges {
            if t < r.start { return r.playStart }
            if t <= r.end { return r.playStart + (t - r.start) / r.rate }
            play = r.playStart + r.length
        }
        return play
    }

    /// Seconds a layout takes to slide in or out.
    public static let layoutEase = 0.45

    /// The layout in force at `t` and how far into it the picture is: 0 = the
    /// usual bubble, 1 = fully in the layout. It eases in and out at each end.
    public func layout(at t: Double) -> (layout: CameraLayout, amount: Double)? {
        for s in layouts where t >= s.start && t < s.end {
            let ease = min(Self.layoutEase, (s.end - s.start) / 2)
            // A layout that starts with the video, or ends with it, is simply there: no slide.
            let fromStart = s.start <= trimStart + 0.05 ? 1 : (t - s.start) / ease
            let toEnd = s.end >= effectiveTrimEnd - 0.05 ? 1 : (s.end - t) / ease
            return (s.layout, smootherstep(min(1, fromStart, toEnd)))
        }
        return nil
    }

    /// Uses `layout` for `start...end`, replacing any layout stretch it overlaps.
    public mutating func addLayout(start: Double, end: Double, layout: CameraLayout) {
        let a = max(0, min(start, end))
        let b = min(duration, max(start, end))
        guard b - a >= 0.5 else { return }
        layouts.removeAll { $0.start < b && a < $0.end }
        layouts.append(LayoutSegment(start: a, end: b, layout: layout))
        layouts.sort { $0.start < $1.start }
    }

    /// Seconds a loupe takes to grow in or shrink away.
    public static let loupeEase = 0.25

    /// The loupe showing at `t` and how far in it is: 0 = gone, 1 = fully shown.
    /// It eases in and out at each end.
    public func loupe(at t: Double) -> (segment: LoupeSegment, amount: Double)? {
        for s in loupes where t >= s.start && t < s.end && s.end > s.start {
            let ease = min(Self.loupeEase, (s.end - s.start) / 2)
            let raw = min((t - s.start) / ease, (s.end - t) / ease)
            let amount = smootherstep(raw)
            guard amount > 0.001 else { return nil }
            return (s, amount)
        }
        return nil
    }

    /// Adds a loupe for `start...end`, replacing any loupe it overlaps.
    public mutating func addLoupe(start: Double, end: Double, magnification: Double = LoupeSegment.defaultMagnification,
                                  size: Double = LoupeSegment.defaultSize) {
        let a = max(0, min(start, end))
        let b = min(duration, max(start, end))
        guard b - a >= 0.4 else { return }
        loupes.removeAll { $0.start < b && a < $0.end }
        loupes.append(LoupeSegment(start: a, end: b, magnification: magnification, size: size))
        loupes.sort { $0.start < $1.start }
    }

    /// The speed the video plays at for a moment on the recording's clock.
    /// The speed the finished video plays at source time `t`, by the same rules as
    /// `keptRanges`: stretches under 0.3 s or at 1× are ignored, the earliest wins
    /// where two overlap, and nothing plays faster than 8×.
    public func rate(at t: Double) -> Double {
        let fast = speeds.filter { $0.end - $0.start >= 0.3 && $0.rate > 1.01 }.sorted { $0.start < $1.start }
        guard let hit = fast.first(where: { t >= $0.start && t < $0.end }) else { return 1 }
        return min(8, hit.rate)
    }

    /// Speeds up `start...end`, replacing any faster stretch it overlaps.
    public mutating func addSpeed(start: Double, end: Double, rate: Double) {
        let a = max(0, min(start, end))
        let b = min(duration, max(start, end))
        guard b - a >= 0.3 else { return }
        speeds.removeAll { $0.start < b && a < $0.end }
        speeds.append(SpeedRange(start: a, end: b, rate: rate))
        speeds.sort { $0.start < $1.start }
    }

    public func isCut(_ t: Double) -> Bool {
        cuts.contains { t >= $0.start && t < $0.end }
    }

    /// Cuts out `start...end`, merging with any cut it touches.
    public mutating func addCut(start: Double, end: Double) {
        var a = max(0, min(start, end))
        var b = min(duration, max(start, end))
        guard b - a > 0.01 else { return }
        var rest: [Cut] = []
        for cut in cuts {
            if cut.end < a || cut.start > b {
                rest.append(cut)
            } else {
                a = min(a, cut.start)
                b = max(b, cut.end)
            }
        }
        rest.append(Cut(start: a, end: b))
        cuts = rest.sorted { $0.start < $1.start }
    }

    /// Puts `start...end` back.
    public mutating func removeCut(start: Double, end: Double) {
        let a = min(start, end)
        let b = max(start, end)
        var rest: [Cut] = []
        for cut in cuts {
            if cut.end <= a || cut.start >= b {
                rest.append(cut)
                continue
            }
            if cut.start < a - 0.01 { rest.append(Cut(start: cut.start, end: a)) }
            if cut.end > b + 0.01 { rest.append(Cut(start: b, end: cut.end)) }
        }
        cuts = rest
    }

    public var screenAspect: Double {
        guard let s = screen, s.width > 0, s.height > 0 else { return 16.0 / 9.0 }
        return Double(s.width) / Double(s.height)
    }

    /// Output pixel size for a given shorter-side length (1080 → 1920×1080 for 16:9).
    /// Both dimensions are even, which H.264 and HEVC require.
    public func outputSize(shortSide: Int) -> CGSize {
        let ratio = style.aspect.ratio(screenAspect: screenAspect)
        let s = Double(shortSide)
        let w: Double
        let h: Double
        if ratio >= 1 {
            h = s
            w = s * ratio
        } else {
            w = s
            h = s / ratio
        }
        func even(_ v: Double) -> CGFloat { CGFloat(max(2, Int((v / 2).rounded()) * 2)) }
        return CGSize(width: even(w), height: even(h))
    }
}

// MARK: - Helpers

public func formatTime(_ seconds: Double) -> String {
    let s = max(0, Int(seconds.rounded(.down)))
    return String(format: "%d:%02d", s / 60, s % 60)
}

public func formatBytes(_ bytes: Int64) -> String {
    let mb = Double(bytes) / 1_000_000
    if mb >= 1000 { return String(format: "%.2f GB", mb / 1000) }
    if mb >= 10 { return String(format: "%.0f MB", mb) }
    return String(format: "%.1f MB", mb)
}
