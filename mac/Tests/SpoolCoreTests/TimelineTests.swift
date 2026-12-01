import Testing
@testable import SpoolCore

/// Cuts, trims, speed-ups and the mapping between the recording's clock and the finished video's.
struct TimelineTests {
    func project(duration: Double = 10) -> Project {
        var p = Project(title: "Test")
        p.duration = duration
        return p
    }

    func approx(_ a: Double, _ b: Double, _ tolerance: Double = 1e-9) -> Bool { abs(a - b) <= tolerance }

    // MARK: Kept ranges

    @Test func noEditsKeepsEverything() {
        let p = project()
        #expect(p.keptRanges == [KeptRange(start: 0, end: 10, playStart: 0, rate: 1)])
        #expect(p.playDuration == 10)
    }

    @Test func trimShortensTheVideo() {
        var p = project()
        p.trimStart = 2
        p.trimEnd = 7
        #expect(p.keptRanges == [KeptRange(start: 2, end: 7, playStart: 0, rate: 1)])
        #expect(p.playDuration == 5)
    }

    @Test func effectiveTrimEndIsClamped() {
        var p = project()
        p.trimEnd = 50
        #expect(p.effectiveTrimEnd == 10)
        p.trimStart = 4
        p.trimEnd = 1
        #expect(p.effectiveTrimEnd == 4)
        p.trimEnd = nil
        #expect(p.effectiveTrimEnd == 10)
    }

    @Test func cutSplitsTheVideo() {
        var p = project()
        p.addCut(start: 2, end: 4)
        #expect(p.keptRanges == [
            KeptRange(start: 0, end: 2, playStart: 0, rate: 1),
            KeptRange(start: 4, end: 10, playStart: 2, rate: 1),
        ])
        #expect(p.playDuration == 8)
    }

    @Test func cutsOutsideTheTrimAreIgnored() {
        var p = project()
        p.trimStart = 1
        p.trimEnd = 9
        p.cuts = [Cut(start: 0, end: 3), Cut(start: 9.5, end: 10)]
        #expect(p.keptRanges == [KeptRange(start: 3, end: 9, playStart: 0, rate: 1)])
    }

    @Test func unsortedOverlappingCutsStillWork() {
        var p = project()
        p.cuts = [Cut(start: 6, end: 8), Cut(start: 2, end: 5), Cut(start: 4, end: 6.5)]
        #expect(p.keptRanges.map { [$0.start, $0.end] } == [[0, 2], [8, 10]])
        #expect(p.playDuration == 4)
    }

    @Test func slivers_shorterThanTwoFramesAreDropped() {
        var p = project()
        p.cuts = [Cut(start: 2, end: 4), Cut(start: 4.03, end: 6)]
        #expect(p.keptRanges.map(\.start) == [0, 6])
    }

    @Test func speedRangePlaysFaster() {
        var p = project()
        p.addSpeed(start: 4, end: 6, rate: 2)
        #expect(p.keptRanges == [
            KeptRange(start: 0, end: 4, playStart: 0, rate: 1),
            KeptRange(start: 4, end: 6, playStart: 4, rate: 2),
            KeptRange(start: 6, end: 10, playStart: 5, rate: 1),
        ])
        #expect(p.playDuration == 9)
    }

    @Test func tinyOrNoOpSpeedRangesAreIgnored() {
        var p = project()
        p.speeds = [SpeedRange(start: 1, end: 1.2, rate: 4), SpeedRange(start: 3, end: 6, rate: 1.0)]
        #expect(p.keptRanges.count == 1)
        #expect(p.playDuration == 10)
    }

    @Test func speedIsCappedAtEightTimes() {
        var p = project()
        p.speeds = [SpeedRange(start: 0, end: 8, rate: 20)]
        #expect(p.keptRanges.first?.rate == 8)
        #expect(approx(p.playDuration, 1 + 2))
    }

    @Test func badgeRateMatchesPlayback() {
        var p = project()
        p.speeds = [SpeedRange(start: 0, end: 8, rate: 20), SpeedRange(start: 8, end: 8.2, rate: 4),
                    SpeedRange(start: 9, end: 10, rate: 1.0)]
        #expect(p.rate(at: 2) == 8)       // capped like playback
        #expect(p.rate(at: 8.1) == 1)     // too short to play fast
        #expect(p.rate(at: 9.5) == 1)     // 1x is not a speed-up
    }

    @Test func speedRangeAcrossACut() {
        var p = project()
        p.speeds = [SpeedRange(start: 3, end: 7, rate: 2)]
        p.addCut(start: 4, end: 5)
        let ranges = p.keptRanges
        #expect(ranges.map { [$0.start, $0.end, $0.rate] } == [[0, 3, 1], [3, 4, 2], [5, 7, 2], [7, 10, 1]])
        #expect(approx(p.playDuration, 3 + 0.5 + 1 + 3))
    }

    // MARK: Time remapping

    @Test func sourceAndPlayTimeRoundTrip() {
        var p = project(duration: 20)
        p.trimStart = 1
        p.addCut(start: 5, end: 7)
        p.addSpeed(start: 10, end: 14, rate: 4)
        for play in stride(from: 0.0, to: p.playDuration, by: 0.25) {
            let source = p.sourceTime(atPlay: play)
            #expect(approx(p.playTime(atSource: source), play, 1e-9), "play \(play)")
        }
    }

    @Test func sourceTimeSkipsCuts() {
        var p = project()
        p.addCut(start: 2, end: 4)
        #expect(p.sourceTime(atPlay: 1) == 1)
        #expect(p.sourceTime(atPlay: 2) == 4)
        #expect(p.sourceTime(atPlay: 3) == 5)
    }

    @Test func sourceTimeInsideSpeedRange() {
        var p = project()
        p.addSpeed(start: 4, end: 6, rate: 2)
        #expect(p.sourceTime(atPlay: 4.5) == 5)
        #expect(p.sourceTime(atPlay: 6) == 7)
    }

    @Test func sourceTimePastTheEndClampsToLastFrame() {
        var p = project()
        p.trimEnd = 8
        #expect(p.sourceTime(atPlay: 100) == 8)
    }

    @Test func sourceTimeWithNothingKeptIsTrimStart() {
        var p = project()
        p.trimStart = 3
        p.cuts = [Cut(start: 0, end: 10)]
        #expect(p.keptRanges.isEmpty)
        #expect(p.sourceTime(atPlay: 2) == 3)
    }

    @Test func playTimeInsideCutMapsToTheCutPoint() {
        var p = project()
        p.addCut(start: 2, end: 4)
        #expect(p.playTime(atSource: 3) == 2)
        #expect(p.playTime(atSource: 5) == 3)
        #expect(p.playTime(atSource: 50) == 8)
    }

    @Test func playTimeBeforeTrimIsZero() {
        var p = project()
        p.trimStart = 3
        #expect(p.playTime(atSource: 1) == 0)
    }

    // MARK: Editing cuts

    @Test func addCutMergesTouchingAndOverlapping() {
        var p = project()
        p.addCut(start: 2, end: 3)
        p.addCut(start: 6, end: 7)
        p.addCut(start: 3, end: 6.5)
        #expect(p.cuts == [Cut(start: 2, end: 7)])
    }

    @Test func addCutClampsAndNormalises() {
        var p = project()
        p.addCut(start: 12, end: 8)
        #expect(p.cuts == [Cut(start: 8, end: 10)])
        p.addCut(start: 1, end: 1.005)
        #expect(p.cuts.count == 1)
    }

    @Test func removeCutSplitsAnExistingCut() {
        var p = project()
        p.addCut(start: 2, end: 8)
        p.removeCut(start: 4, end: 5)
        #expect(p.cuts == [Cut(start: 2, end: 4), Cut(start: 5, end: 8)])
        p.removeCut(start: 7, end: 9)
        #expect(p.cuts == [Cut(start: 2, end: 4), Cut(start: 5, end: 7)])
        p.removeCut(start: 0, end: 10)
        #expect(p.cuts.isEmpty)
    }

    @Test func isCutIsHalfOpen() {
        var p = project()
        p.addCut(start: 2, end: 4)
        #expect(!p.isCut(1.99))
        #expect(p.isCut(2))
        #expect(p.isCut(3.99))
        #expect(!p.isCut(4))
    }

    // MARK: Speeds and layouts

    @Test func addSpeedReplacesOverlap() {
        var p = project()
        p.addSpeed(start: 1, end: 3, rate: 2)
        p.addSpeed(start: 6, end: 8, rate: 3)
        p.addSpeed(start: 2, end: 4, rate: 4)
        #expect(p.speeds.map { [$0.start, $0.end, $0.rate] } == [[2, 4, 4], [6, 8, 3]])
        #expect(p.rate(at: 3) == 4)
        #expect(p.rate(at: 5) == 1)
        #expect(p.rate(at: 8) == 1)
    }

    @Test func addSpeedIgnoresShortStretches() {
        var p = project()
        p.addSpeed(start: 1, end: 1.2, rate: 2)
        #expect(p.speeds.isEmpty)
    }

    @Test func addLayoutReplacesOverlapAndSorts() {
        var p = project(duration: 20)
        p.addLayout(start: 10, end: 14, layout: .sideBySide)
        p.addLayout(start: 2, end: 5, layout: .cameraFull)
        p.addLayout(start: 13, end: 16, layout: .cameraFull)
        p.addLayout(start: 8, end: 8.2, layout: .cameraFull) // too short
        #expect(p.layouts.map { [$0.start, $0.end] } == [[2, 5], [13, 16]])
    }

    @Test func layoutEasesInAndOut() {
        var p = project(duration: 20)
        p.addLayout(start: 5, end: 10, layout: .sideBySide)
        #expect(p.layout(at: 4) == nil)
        #expect(p.layout(at: 5)?.amount == 0)
        #expect(p.layout(at: 7.5)?.amount == 1)
        #expect(p.layout(at: 7.5)?.layout == .sideBySide)
        let midEase = p.layout(at: 5 + Project.layoutEase / 2)?.amount ?? -1
        #expect(approx(midEase, 0.5, 1e-9))
        #expect(p.layout(at: 10) == nil)
    }

    @Test func layoutAtTheVeryStartDoesNotSlideIn() {
        var p = project(duration: 20)
        p.addLayout(start: 0, end: 4, layout: .cameraFull)
        #expect(p.layout(at: 0)?.amount == 1)
    }
}
