import CoreGraphics
import Foundation
import Testing
@testable import SpoolCore

struct CursorTests {
    typealias Sample = CursorTrack.Sample

    /// Pointer moving left to right across the screen over `seconds`, sampled at 60 Hz.
    func sweep(seconds: Double = 10) -> CursorTrack {
        let n = Int(seconds * 60)
        return CursorTrack(samples: (0...n).map { i in
            let t = Double(i) / 60
            return Sample(t: t, x: t / seconds, y: 0.5)
        })
    }

    func still(at point: CGPoint, seconds: Double = 10) -> CursorTrack {
        CursorTrack(samples: stride(from: 0.0, through: seconds, by: 1 / 60).map { Sample(t: $0, x: point.x, y: point.y) })
    }

    func close(_ a: CGFloat, _ b: CGFloat, _ tolerance: CGFloat = 1e-6) -> Bool { abs(a - b) <= tolerance }

    // MARK: Positions

    @Test func positionInterpolatesAndClamps() {
        let outsideTrack = CursorTrack(samples: [Sample(t: 0, x: 0.5, y: 0.5), Sample(t: 1, x: 1.5, y: 0.5)])
        #expect(outsideTrack.outside(at: 0) == 0)
        #expect(abs(outsideTrack.outside(at: 1) - 0.5) < 1e-9)
        #expect(abs((outsideTrack.smoothedPosition(at: 1, window: 0.01)?.x ?? 0) - 1) < 1e-9) // zooms stay clamped
        let track = CursorTrack(samples: [Sample(t: 1, x: 0, y: 0), Sample(t: 3, x: 1, y: 0.5)])
        #expect(track.position(at: 0) == CGPoint(x: 0, y: 0))
        #expect(track.position(at: 2) == CGPoint(x: 0.5, y: 0.25))
        #expect(track.position(at: 9) == CGPoint(x: 1, y: 0.5))
        #expect(CursorTrack().position(at: 1) == nil)
    }

    @Test func positionWithDuplicateTimestamps() {
        let track = CursorTrack(samples: [Sample(t: 0, x: 0, y: 0), Sample(t: 1, x: 0.2, y: 0), Sample(t: 1, x: 0.4, y: 0),
                                          Sample(t: 2, x: 0.6, y: 0)])
        let p = track.position(at: 1.5)
        #expect(p != nil)
        #expect(p!.x.isFinite && p!.x >= 0.2 && p!.x <= 0.6)
    }

    @Test func smoothingLeavesSteadyMotionAlone() {
        let track = sweep()
        let raw = track.position(at: 5)!
        let smooth = track.smoothedPosition(at: 5)!
        #expect(close(smooth.x, raw.x, 1e-4) && close(smooth.y, raw.y, 1e-9))
    }

    @Test func smoothingTakesOutAJitter() {
        // Still at the centre, with one twitch to the right lasting a single sample.
        var samples = still(at: CGPoint(x: 0.5, y: 0.5)).samples
        samples[300].x = 0.9
        let track = CursorTrack(samples: samples)
        let raw = track.position(at: samples[300].t)!
        let smooth = track.smoothedPosition(at: samples[300].t)!
        #expect(raw.x == 0.9)
        #expect(smooth.x < 0.6)
    }

    @Test func smoothedPositionStaysOnScreen() {
        let track = CursorTrack(samples: [Sample(t: 0, x: -0.5, y: 1.4), Sample(t: 1, x: -0.5, y: 1.4)])
        let p = track.smoothedPosition(at: 0.5)!
        #expect(p == CGPoint(x: 0, y: 1))
        #expect(CursorTrack().smoothedPosition(at: 0) == nil)
    }

    @Test func stillForMeasuresIdleTime() {
        // Moves for the first two seconds, then stays put.
        let samples = stride(from: 0.0, through: 10, by: 0.1).map { t in Sample(t: t, x: min(t, 2) / 4, y: 0.5) }
        let track = CursorTrack(samples: samples)
        #expect(track.stillFor(at: 1) < 0.15)
        let idle = track.stillFor(at: 5, limit: 10)
        #expect(idle > 2.8 && idle < 3.2)
        #expect(track.stillFor(at: 9) == 4) // capped at `limit`
        #expect(CursorTrack().stillFor(at: 3) == 0)
    }

    // MARK: Auto zooms

    @Test func autoZoomStartsBeforeAClickAndHoldsAfter() {
        let track = CursorTrack(clicks: [.init(t: 5, x: 0.2, y: 0.3)])
        let zooms = track.autoZooms(duration: 20)
        #expect(zooms.count == 1)
        #expect(abs(zooms[0].start - 3.9) < 1e-9 && abs(zooms[0].end - 7.4) < 1e-9)
        #expect(zooms[0].auto && zooms[0].followCursor && zooms[0].scale == 1.8)
    }

    @Test func clicksCloseTogetherShareAZoom() {
        let track = CursorTrack(clicks: [.init(t: 8, x: 0, y: 0), .init(t: 5, x: 0, y: 0), .init(t: 15, x: 0, y: 0)])
        let zooms = track.autoZooms(duration: 30, scale: 2.5)
        #expect(zooms.map { [$0.start, $0.end].map { ($0 * 10).rounded() / 10 } } == [[3.9, 10.4], [13.9, 17.4]])
        #expect(zooms.allSatisfy { $0.scale == 2.5 })
    }

    @Test func autoZoomsAreClampedAndShortOnesDropped() {
        let track = CursorTrack(clicks: [.init(t: 0.2, x: 0, y: 0), .init(t: -1, x: 0, y: 0), .init(t: 40, x: 0, y: 0)])
        let zooms = track.autoZooms(duration: 30)
        #expect(zooms.count == 1)
        #expect(zooms[0].start == 0)
        #expect(CursorTrack(clicks: [.init(t: 0.5, x: 0, y: 0)]).autoZooms(duration: 1).isEmpty)
    }

    // MARK: Zoom state

    @Test func smootherstepEndsAndMiddle() {
        #expect(smootherstep(-1) == 0)
        #expect(smootherstep(0) == 0)
        #expect(smootherstep(0.5) == 0.5)
        #expect(smootherstep(1) == 1)
        #expect(smootherstep(2) == 1)
    }

    @Test func zoomStateRampsInHoldsAndRampsOut() {
        let seg = ZoomSegment(start: 0, end: 10, scale: 2, followCursor: false, centerX: 0.3, centerY: 0.4)
        #expect(zoomState(at: -1, zooms: [seg], cursor: nil) == .none)
        #expect(zoomState(at: 10, zooms: [seg], cursor: nil) == .none)
        let half = zoomState(at: 0.5, zooms: [seg], cursor: nil)
        #expect(half.amount == 0.5 && half.scale == 1.5)
        let full = zoomState(at: 5, zooms: [seg], cursor: nil)
        #expect(full == ZoomState(scale: 2, focus: CGPoint(x: 0.3, y: 0.4), amount: 1))
        #expect(zoomState(at: 9.5, zooms: [seg], cursor: nil).amount == 0.5)
    }

    @Test func shortZoomRampsOverHalfItsLength() {
        let seg = ZoomSegment(start: 0, end: 1)
        #expect(zoomRamp(seg) == 0.5)
        #expect(zoomRamp(ZoomSegment(start: 0, end: 30)) == 1)
    }

    @Test func overlappingZoomsUseTheStrongest() {
        let a = ZoomSegment(start: 0, end: 10, scale: 2, followCursor: false)
        let b = ZoomSegment(start: 4.5, end: 20, scale: 3, followCursor: false, centerX: 0.9, centerY: 0.9)
        let state = zoomState(at: 5, zooms: [a, b], cursor: nil)
        #expect(state.scale == 2) // b is only half way in at t = 5
        // At t = 9.5 a is easing out and b is fully in.
        let later = zoomState(at: 9.5, zooms: [a, b], cursor: nil)
        #expect(later.scale == 3 && later.focus == CGPoint(x: 0.9, y: 0.9))
    }

    @Test func zoomFollowingAStillPointerHoldsOnIt() {
        let track = still(at: CGPoint(x: 0.7, y: 0.6))
        let seg = ZoomSegment(start: 1, end: 8, scale: 2, followCursor: true)
        for t in [1.5, 3.0, 7.0] {
            let state = zoomState(at: t, zooms: [seg], cursor: track)
            #expect(close(state.focus.x, 0.7, 1e-6) && close(state.focus.y, 0.6, 1e-6), "t = \(t)")
        }
    }

    @Test func focusPathGlidesAfterAMovingPointerWithoutJumping() {
        let track = sweep(seconds: 10)
        let seg = ZoomSegment(start: 1, end: 9, scale: 2, followCursor: true)
        let path = FocusPath(segment: seg, cursor: track)
        // Holds still while zooming in, on where the pointer will be once it lands.
        let landing = path.focus(at: 1)!
        #expect(close(landing.x, 0.2, 0.01))
        #expect(close(path.focus(at: 1.9)!.x, landing.x, 1e-9))
        // Then follows: by the end it has moved right, but never further than the pointer.
        let end = path.focus(at: 9)!
        #expect(end.x > 0.6 && end.x <= 0.9 + 1e-6)
        // No frame-to-frame jump bigger than the pointer's own speed allows.
        var previous = path.focus(at: 1)!
        for t in stride(from: 1.0, through: 9.0, by: 1.0 / 60) {
            let p = path.focus(at: t)!
            #expect(abs(p.x - previous.x) < 0.01)
            previous = p
        }
    }
}
