import Foundation
import Testing
@testable import SpoolCore

/// project.json and cursor.json must read back exactly, and old or partial files must still open.
struct CodableTests {
    func roundTrip<T: Codable>(_ value: T) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONEncoder().encode(value))
    }

    func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    @Test func fullProjectRoundTrips() throws {
        var p = Project(title: "Demo")
        p.duration = 42.5
        p.screen = MediaRef(file: "screen.mov", offset: 0, width: 2880, height: 1800)
        p.camera = MediaRef(file: "camera.mov", offset: -0.25, width: 1280, height: 720)
        p.micAudio = MediaRef(file: "mic.m4a", offset: 0.1)
        p.cursorFile = "cursor.json"
        p.style.aspect = .tall
        p.style.clickEffect = .spotlight
        p.style.clickColor = .orange
        p.style.pointerShape = .ring
        p.style.captionsBurnIn = true
        p.zooms = [ZoomSegment(start: 1, end: 4, scale: 2.2, followCursor: false, centerX: 0.1, centerY: 0.9, auto: true)]
        p.trimStart = 0.5
        p.trimEnd = 40
        p.share = ShareInfo(id: "abc", url: "https://spool.cam/v/abc", uploadedAt: Date(timeIntervalSince1970: 1_700_000_000),
                            sizeBytes: 12_345_678)
        p.cuts = [Cut(start: 10, end: 12)]
        p.transcriptFile = "transcript.json"
        p.folder = "Clients"
        p.layouts = [LayoutSegment(start: 0, end: 3, layout: .cameraFull)]
        p.speeds = [SpeedRange(start: 20, end: 25, rate: 4)]
        p.drawsPointer = true
        p.chapters = [Chapter(time: 0, title: "Intro")]
        p.shareCaptions = false
        p.ctaLabel = "Book a call"
        p.ctaURL = "https://example.com"
        #expect(try roundTrip(p) == p)
    }

    @Test func emptyProjectFileOpensWithDefaults() throws {
        let p = try decode(Project.self, "{}")
        #expect(p.title == "Untitled")
        #expect(p.version == 1)
        #expect(p.style == Style())
        #expect(p.cuts.isEmpty && p.speeds.isEmpty && p.layouts.isEmpty && p.chapters.isEmpty)
        #expect(p.shareCaptions)
        #expect(p.trimEnd == nil)
    }

    @Test func styleFromAnOlderVersionKeepsNewDefaults() throws {
        let style = try decode(Style.self, #"{"aspect":"9:16","padding":0.1,"cameraCorner":"topRight"}"#)
        var expected = Style()
        expected.aspect = .tall
        expected.padding = 0.1
        expected.cameraCorner = .topRight
        #expect(style == expected)
        #expect(try roundTrip(Style()) == Style())
    }

    @Test func unknownStyleValueFailsLoudly() {
        #expect(throws: DecodingError.self) { try decode(Style.self, #"{"aspect":"21:9"}"#) }
    }

    @Test func aspectRawValuesAreStable() {
        // These strings are written into project.json; renaming one breaks saved projects.
        #expect(CanvasAspect.allCases.map(\.rawValue) == ["16:9", "4:3", "1:1", "9:16", "Match screen"])
    }

    @Test func partialSegmentsDecodeWithDefaults() throws {
        let speed = try decode(SpeedRange.self, #"{"start":1,"end":2}"#)
        #expect(speed.rate == 3 && speed.start == 1 && speed.end == 2)
        let layout = try decode(LayoutSegment.self, #"{"start":1}"#)
        #expect(layout.layout == .cameraFull && layout.end == 0)
        let chapter = try decode(Chapter.self, #"{"title":"Hi"}"#)
        #expect(chapter.time == 0 && chapter.title == "Hi")
    }

    @Test func idsSurviveARoundTrip() throws {
        let chapter = Chapter(time: 3, title: "x")
        #expect(try roundTrip(chapter).id == chapter.id)
        let zoom = ZoomSegment(start: 0, end: 1)
        #expect(try roundTrip(zoom).id == zoom.id)
    }

    @Test func cursorTrackIsStoredAsCompactArrays() throws {
        let track = CursorTrack(samples: [.init(t: 0.123456, x: 0.5, y: 0.25)], clicks: [.init(t: 1, x: 0.1, y: 0.2)])
        let data = try JSONEncoder().encode(track)
        let object = try JSONSerialization.jsonObject(with: data) as? [String: [[Double]]]
        #expect(object?["samples"] == [[0.1235, 0.5, 0.25]])
        #expect(object?["clicks"] == [[1, 0.1, 0.2]])
        let back = try JSONDecoder().decode(CursorTrack.self, from: data)
        #expect(back.samples == [.init(t: 0.1235, x: 0.5, y: 0.25)])
        #expect(back.clicks == track.clicks)
    }

    @Test func cursorTrackSkipsShortEntriesAndMissingKeys() throws {
        let track = try decode(CursorTrack.self, #"{"samples":[[0,0.5,0.5],[1,0.2],[2,0.1,0.1,9]]}"#)
        #expect(track.samples.map(\.t) == [0, 2])
        #expect(track.clicks.isEmpty)
    }

    @Test func transcriptRoundTrips() throws {
        let t = Transcript(words: [TranscriptWord(text: "hi", start: 0.1, end: 0.4)], language: nil, model: "base",
                           createdAt: Date(timeIntervalSince1970: 1_000))
        #expect(try roundTrip(t) == t)
    }

    // MARK: Small helpers

    @Test func formatTimeAndBytes() {
        #expect(formatTime(0) == "0:00")
        #expect(formatTime(65.9) == "1:05")
        #expect(formatTime(-3) == "0:00")
        #expect(formatTime(3725) == "62:05")
        #expect(formatBytes(500_000) == "0.5 MB")
        #expect(formatBytes(45_000_000) == "45 MB")
        #expect(formatBytes(2_500_000_000) == "2.50 GB")
    }

    @Test func cleanFolderName() {
        #expect(ProjectStore.cleanFolderName("  Client\twork \n 2026 ") == "Client work 2026")
        #expect(ProjectStore.cleanFolderName(" \n ") == nil)
        #expect(ProjectStore.cleanFolderName(String(repeating: "a", count: 100))?.count == 80)
    }

    @Test(arguments: [
        ("localhost", true), ("127.0.0.1", true), ("studio.local", true), ("box.tail1234.ts.net", true),
        ("10.0.0.4", true), ("192.168.1.20", true), ("172.16.0.1", true), ("172.32.0.1", false),
        ("100.64.0.1", true), ("100.128.0.1", false), ("8.8.8.8", false), ("spool.cam", false),
    ])
    func privateHosts(host: String, expected: Bool) {
        #expect(ShareClient.isPrivate(host) == expected)
    }

    @Test func buttonLinksBecomeWebAddresses() {
        #expect(ShareClient.webAddress(" calendly.com/me ") == "https://calendly.com/me")
        #expect(ShareClient.webAddress("http://example.com") == "http://example.com")
        #expect(ShareClient.webAddress("HTTPS://example.com") == "HTTPS://example.com")
        #expect(ShareClient.webAddress("") == "")
    }
}
