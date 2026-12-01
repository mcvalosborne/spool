import Foundation
import CoreGraphics

/// Pointer positions and clicks recorded alongside the screen.
/// Positions are 0...1 from the top-left of the captured area; times are seconds
/// on the screen recording's clock.
public struct CursorTrack: Codable, Equatable, Sendable {
    public struct Sample: Equatable, Sendable {
        public var t: Double
        public var x: Double
        public var y: Double
        public init(t: Double, x: Double, y: Double) {
            self.t = t
            self.x = x
            self.y = y
        }
    }

    public struct Click: Equatable, Sendable {
        public var t: Double
        public var x: Double
        public var y: Double
        public init(t: Double, x: Double, y: Double) {
            self.t = t
            self.x = x
            self.y = y
        }
    }

    public var samples: [Sample]
    public var clicks: [Click]

    public init(samples: [Sample] = [], clicks: [Click] = []) {
        self.samples = samples
        self.clicks = clicks
    }

    // Stored as arrays of numbers: a 10 minute recording is ~36k samples, and
    // keyed objects would triple the file size.
    private enum CodingKeys: String, CodingKey { case samples, clicks }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let s = try c.decodeIfPresent([[Double]].self, forKey: .samples) ?? []
        let k = try c.decodeIfPresent([[Double]].self, forKey: .clicks) ?? []
        samples = s.compactMap { $0.count >= 3 ? Sample(t: $0[0], x: $0[1], y: $0[2]) : nil }
        clicks = k.compactMap { $0.count >= 3 ? Click(t: $0[0], x: $0[1], y: $0[2]) : nil }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        func r(_ v: Double) -> Double { (v * 10000).rounded() / 10000 }
        try c.encode(samples.map { [r($0.t), r($0.x), r($0.y)] }, forKey: .samples)
        try c.encode(clicks.map { [r($0.t), r($0.x), r($0.y)] }, forKey: .clicks)
    }

    /// Pointer position at `t`, linearly interpolated. nil when nothing was recorded.
    public func position(at t: Double) -> CGPoint? {
        guard let first = samples.first, let last = samples.last else { return nil }
        if t <= first.t { return CGPoint(x: first.x, y: first.y) }
        if t >= last.t { return CGPoint(x: last.x, y: last.y) }
        var lo = 0
        var hi = samples.count - 1
        while hi - lo > 1 {
            let mid = (lo + hi) / 2
            if samples[mid].t <= t { lo = mid } else { hi = mid }
        }
        let a = samples[lo]
        let b = samples[hi]
        let span = b.t - a.t
        let u = span > 0 ? (t - a.t) / span : 0
        return CGPoint(x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u)
    }

    /// How far outside the recorded area the pointer is at `t`, in fractions of the
    /// frame (0 when inside). The drawn pointer fades out over the first 2%.
    public func outside(at t: Double) -> Double {
        guard let p = position(at: t) else { return 0 }
        let dx = max(0, -Double(p.x), Double(p.x) - 1)
        let dy = max(0, -Double(p.y), Double(p.y) - 1)
        return max(dx, dy)
    }

    /// Position averaged over `window` seconds either side of `t` with a
    /// triangular weight. This is what the zoom follows, so the view glides
    /// instead of copying every twitch of the pointer.
    public func smoothedPosition(at t: Double, window: Double = 0.6) -> CGPoint? {
        guard !samples.isEmpty else { return nil }
        let steps = 8
        var sx = 0.0
        var sy = 0.0
        var sw = 0.0
        for i in -steps...steps {
            let u = Double(i) / Double(steps)
            guard let p = position(at: t + u * window) else { continue }
            let w = 1.0 - abs(u) + 0.05
            sx += Double(p.x) * w
            sy += Double(p.y) * w
            sw += w
        }
        guard sw > 0 else { return nil }
        return CGPoint(x: min(1, max(0, sx / sw)), y: min(1, max(0, sy / sw)))
    }

    /// Seconds since the pointer last moved, looking back at most `limit` seconds.
    public func stillFor(at t: Double, limit: Double = 4) -> Double {
        guard let now = position(at: t), !samples.isEmpty else { return 0 }
        var lo = 0
        var hi = samples.count - 1
        while lo < hi {
            let mid = (lo + hi + 1) / 2
            if samples[mid].t <= t { lo = mid } else { hi = mid - 1 }
        }
        var i = lo
        while i >= 0, t - samples[i].t <= limit {
            let s = samples[i]
            if abs(s.x - Double(now.x)) > 0.0015 || abs(s.y - Double(now.y)) > 0.0015 { return t - s.t }
            i -= 1
        }
        return limit
    }

    /// Builds zoom segments around clicks: a click zooms in shortly before it
    /// lands and holds a little after; clicks close together share one zoom.
    public func autoZooms(duration: Double, scale: Double = 1.8) -> [ZoomSegment] {
        // Start early enough that the zoom has landed by the time of the click.
        let lead = 1.1
        let hold = 2.4
        let mergeGap = 2.0
        var ranges: [(Double, Double)] = []
        for click in clicks.sorted(by: { $0.t < $1.t }) where click.t >= 0 && click.t <= duration {
            let start = max(0, click.t - lead)
            let end = min(duration, click.t + hold)
            if let last = ranges.last, start <= last.1 + mergeGap {
                ranges[ranges.count - 1].1 = max(last.1, end)
            } else {
                ranges.append((start, end))
            }
        }
        return ranges
            .filter { $0.1 - $0.0 >= 2.0 }
            .map { ZoomSegment(start: $0.0, end: $0.1, scale: scale, followCursor: true, auto: true) }
    }
}

// MARK: - Zoom evaluation

public struct ZoomState: Equatable, Sendable {
    /// 1 = no zoom.
    public var scale: Double
    /// Focus point, 0...1 from the top-left of the screen recording.
    public var focus: CGPoint
    /// 0...1, how far into the zoom we are (used to shrink the camera bubble).
    public var amount: Double

    public static let none = ZoomState(scale: 1, focus: CGPoint(x: 0.5, y: 0.5), amount: 0)
}

public func smootherstep(_ x: Double) -> Double {
    let t = min(1, max(0, x))
    return t * t * t * (t * (t * 6 - 15) + 10)
}

/// How long a zoom takes to ease in or out, in seconds.
public func zoomRamp(_ seg: ZoomSegment) -> Double {
    min(1.0, (seg.end - seg.start) / 2)
}

public func zoomState(at t: Double, zooms: [ZoomSegment], cursor: CursorTrack?) -> ZoomState {
    var best: ZoomState = .none
    for seg in zooms where t > seg.start && t < seg.end && seg.end > seg.start {
        let ramp = zoomRamp(seg)
        let raw = min((t - seg.start) / ramp, (seg.end - t) / ramp)
        let amount = smootherstep(raw)
        guard amount > best.amount else { continue }
        var focus = CGPoint(x: seg.centerX, y: seg.centerY)
        if seg.followCursor, let cursor, let p = FocusPath.cached(for: seg, cursor: cursor).focus(at: t) {
            focus = p
        }
        best = ZoomState(scale: 1 + (max(1, seg.scale) - 1) * amount, focus: focus, amount: amount)
    }
    return best
}

// MARK: - Camera path

/// Where a zoom looks over time when it follows the pointer.
///
/// Copying the pointer, even a smoothed pointer, makes the picture move all
/// the time. Instead the view behaves like a camera operator:
///  - it zooms in on the spot the pointer will be at once the zoom has landed,
///    and holds still while zooming;
///  - after that it stays put while the pointer moves around inside a
///    comfortable area in the middle of the view;
///  - when the pointer leaves that area the view glides after it on a damped
///    spring, so it speeds up and slows down gently and never jumps.
/// The whole path is worked out once per zoom, so any frame can be drawn on its own.
public final class FocusPath: @unchecked Sendable {
    static let rate = 60.0
    /// How quickly the view catches up. Lower is lazier. 3.2 settles in about 1.5 s.
    static let stiffness = 3.2

    private let start: Double
    private let xs: [Double]
    private let ys: [Double]

    init(segment seg: ZoomSegment, cursor: CursorTrack) {
        start = seg.start
        let length = max(0, seg.end - seg.start)
        let count = max(2, Int((length * Self.rate).rounded(.up)) + 1)
        let ramp = zoomRamp(seg)
        let scale = max(1.01, seg.scale)
        let dt = 1 / Self.rate
        let w = Self.stiffness

        // A light smoothing takes out hand tremor without adding lag.
        func pointer(_ t: Double) -> CGPoint {
            cursor.smoothedPosition(at: t, window: 0.12) ?? CGPoint(x: 0.5, y: 0.5)
        }

        let landing = pointer(seg.start + ramp)
        var x = Double(landing.x), y = Double(landing.y)
        var vx = 0.0, vy = 0.0
        var outX: [Double] = []
        var outY: [Double] = []
        outX.reserveCapacity(count)
        outY.reserveCapacity(count)

        // How far the pointer may drift from the focus before the view follows.
        // The focus maps to the same relative spot in the view, and the pointer
        // sits `scale` times its offset away from that spot, so this keeps the
        // pointer within about a fifth of the view of where it was, and always
        // clear of the view's edges.
        let slack = 0.2 / scale
        let edge = 0.1
        func step(_ pos: inout Double, _ vel: inout Double, target: Double) {
            let lo = min(0, max(-slack, (edge - pos) / scale))
            let hi = max(0, min(slack, (1 - edge - pos) / scale))
            let d = target - pos
            let excess = d - min(max(d, lo), hi)
            // Critically damped spring towards "just far enough".
            let acc = w * w * excess - 2 * w * vel
            vel += acc * dt
            pos = min(1, max(0, pos + vel * dt))
        }

        for i in 0..<count {
            let t = seg.start + Double(i) * dt
            if t > seg.start + ramp {
                let p = pointer(t)
                step(&x, &vx, target: Double(p.x))
                step(&y, &vy, target: Double(p.y))
            }
            outX.append(x)
            outY.append(y)
        }
        xs = outX
        ys = outY
    }

    public func focus(at t: Double) -> CGPoint? {
        guard !xs.isEmpty else { return nil }
        let f = min(max((t - start) * Self.rate, 0), Double(xs.count - 1))
        let i = min(Int(f), xs.count - 2)
        let u = f - Double(i)
        return CGPoint(x: xs[i] + (xs[i + 1] - xs[i]) * u, y: ys[i] + (ys[i + 1] - ys[i]) * u)
    }

    // MARK: Cache

    private struct Key: Hashable {
        let start: Double
        let end: Double
        let scale: Double
        let samples: Int
        let clicks: Int
        let lastT: Double
    }

    private static let lock = NSLock()
    private nonisolated(unsafe) static var cache: [Key: FocusPath] = [:]

    /// Paths are cheap to build but are asked for on every frame, so keep them.
    public static func cached(for seg: ZoomSegment, cursor: CursorTrack) -> FocusPath {
        let key = Key(start: seg.start, end: seg.end, scale: seg.scale, samples: cursor.samples.count,
                      clicks: cursor.clicks.count, lastT: cursor.samples.last?.t ?? 0)
        lock.lock()
        defer { lock.unlock() }
        if let hit = cache[key] { return hit }
        if cache.count > 200 { cache.removeAll() }
        let path = FocusPath(segment: seg, cursor: cursor)
        cache[key] = path
        return path
    }
}
