import CoreGraphics
import Testing
@testable import SpoolCore

/// Output sizes for each canvas shape, and where the screen and camera land on it.
struct GeometryTests {
    func project(aspect: CanvasAspect, screen: (Int, Int)? = nil) -> Project {
        var p = Project(title: "Test")
        p.style.aspect = aspect
        if let screen { p.screen = MediaRef(file: "screen.mov", width: screen.0, height: screen.1) }
        return p
    }

    func close(_ a: CGFloat, _ b: CGFloat, _ tolerance: CGFloat = 1e-6) -> Bool { abs(a - b) <= tolerance }

    @Test(arguments: [
        (CanvasAspect.wide, CGSize(width: 1920, height: 1080)),
        (.tall, CGSize(width: 1080, height: 1920)),
        (.square, CGSize(width: 1080, height: 1080)),
        (.classic, CGSize(width: 1440, height: 1080)),
    ])
    func outputSizeAt1080(aspect: CanvasAspect, expected: CGSize) {
        #expect(project(aspect: aspect).outputSize(shortSide: 1080) == expected)
    }

    @Test func nativeAspectFollowsTheScreen() {
        #expect(project(aspect: .native, screen: (1440, 900)).outputSize(shortSide: 1080) == CGSize(width: 1728, height: 1080))
        #expect(project(aspect: .native, screen: (1080, 1920)).outputSize(shortSide: 720) == CGSize(width: 720, height: 1280))
        // No screen recording yet: 16:9.
        #expect(project(aspect: .native).outputSize(shortSide: 720) == CGSize(width: 1280, height: 720))
    }

    @Test(arguments: CanvasAspect.allCases)
    func outputSizeIsAlwaysEven(aspect: CanvasAspect) {
        let p = project(aspect: aspect, screen: (1366, 769))
        for short in [1, 2, 361, 721, 1079] {
            let size = p.outputSize(shortSide: short)
            #expect(Int(size.width) % 2 == 0 && Int(size.height) % 2 == 0, "\(aspect) \(short) -> \(size)")
            #expect(size.width >= 2 && size.height >= 2)
        }
    }

    @Test func aspectRatios() {
        #expect(CanvasAspect.wide.ratio(screenAspect: 1) == 16.0 / 9.0)
        #expect(CanvasAspect.tall.ratio(screenAspect: 1) == 9.0 / 16.0)
        #expect(CanvasAspect.square.ratio(screenAspect: 3) == 1)
        #expect(CanvasAspect.native.ratio(screenAspect: 1.6) == 1.6)
        #expect(Project(title: "x").screenAspect == 16.0 / 9.0)
    }

    // MARK: Screen placement

    @Test func baseScreenRectFitsInsideThePaddingAndKeepsAspect() {
        let canvas = CGSize(width: 1920, height: 1080)
        let style = Style()
        let rect = FrameRenderer.baseScreenRect(canvas: canvas, screenAspect: 16.0 / 9.0, style: style)
        let pad = CGFloat(style.padding) * 1080
        #expect(rect.minY >= pad - 1e-6 && rect.maxY <= 1080 - pad + 1e-6)
        #expect(rect.minX >= pad - 1e-6 && rect.maxX <= 1920 - pad + 1e-6)
        #expect(close(rect.width / rect.height, 16.0 / 9.0))
        #expect(close(rect.midX, 960) && close(rect.midY, 540))
    }

    @Test func baseScreenRectOnATallCanvas() {
        let canvas = CGSize(width: 1080, height: 1920)
        var style = Style()
        style.padding = 0
        let rect = FrameRenderer.baseScreenRect(canvas: canvas, screenAspect: 16.0 / 9.0, style: style)
        #expect(close(rect.width, 1080))
        #expect(close(rect.height, 607.5))
        #expect(close(rect.midY, 960))
    }

    @Test func baseScreenRectWithNoRoomFillsTheCanvas() {
        var style = Style()
        style.padding = 0.6
        let canvas = CGSize(width: 100, height: 100)
        #expect(FrameRenderer.baseScreenRect(canvas: canvas, screenAspect: 1, style: style) == CGRect(origin: .zero, size: canvas))
    }

    @Test func zoomedRectWithoutZoomIsTheBase() {
        let base = CGRect(x: 100, y: 50, width: 800, height: 450)
        #expect(FrameRenderer.zoomedRect(base: base, canvas: CGSize(width: 1000, height: 550), zoom: .none) == base)
    }

    @Test func zoomedRectPullsTheFocusTowardTheCentre() {
        let canvas = CGSize(width: 1000, height: 600)
        let base = CGRect(x: 100, y: 50, width: 800, height: 500)
        let focus = CGPoint(x: 0.25, y: 0.2)
        let zoom = ZoomState(scale: 2, focus: focus, amount: 1)
        let rect = FrameRenderer.zoomedRect(base: base, canvas: canvas, zoom: zoom)
        #expect(close(rect.width, 1600) && close(rect.height, 1000))
        // The focus point (y measured from the top) lands halfway between where it was and the centre.
        let before = CGPoint(x: base.minX + focus.x * base.width, y: base.maxY - focus.y * base.height)
        let after = CGPoint(x: rect.minX + focus.x * rect.width, y: rect.maxY - focus.y * rect.height)
        #expect(close(after.x, 500 + (before.x - 500) / 2))
        #expect(close(after.y, 300 + (before.y - 300) / 2))
    }

    @Test func fitCentresTheLargestRect() {
        let box = CGRect(x: 0, y: 0, width: 400, height: 100)
        #expect(FrameRenderer.fit(aspect: 2, in: box) == CGRect(x: 100, y: 0, width: 200, height: 100))
        #expect(FrameRenderer.fit(aspect: 8, in: box) == CGRect(x: 0, y: 25, width: 400, height: 50))
    }

    @Test func splitRectsSideBySideOnWideAndStackedOnTall() {
        let style = Style()
        let wide = FrameRenderer.splitRects(canvas: CGSize(width: 1920, height: 1080), style: style)
        #expect(wide.screen.maxX < wide.camera.minX)
        #expect(close(wide.camera.maxX, wide.full.maxX))
        let slack = wide.full.insetBy(dx: -1e-6, dy: -1e-6) // allow for floating-point rounding at the edges
        #expect(slack.contains(wide.screen) && slack.contains(wide.camera))

        let tall = FrameRenderer.splitRects(canvas: CGSize(width: 1080, height: 1920), style: style)
        // Core Image's y runs upward: the camera sits at the bottom, the screen above it.
        #expect(tall.camera.maxY < tall.screen.minY)
        #expect(close(tall.camera.width, tall.full.width) && close(tall.screen.width, tall.full.width))
        #expect(close(tall.screen.maxY, tall.full.maxY))
    }

    @Test func lerpBetweenRects() {
        let a = CGRect(x: 0, y: 0, width: 10, height: 10)
        let b = CGRect(x: 10, y: 20, width: 30, height: 50)
        #expect(FrameRenderer.lerp(a, b, 0) == a)
        #expect(FrameRenderer.lerp(a, b, 1) == b)
        #expect(FrameRenderer.lerp(a, b, 0.5) == CGRect(x: 5, y: 10, width: 20, height: 30))
    }
}
