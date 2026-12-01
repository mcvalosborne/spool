import Foundation
import Testing
@testable import SpoolCore

struct CaptionsTests {
    func project(duration: Double = 60) -> Project {
        var p = Project(title: "Test")
        p.duration = duration
        return p
    }

    func transcript(_ words: [(String, Double, Double)]) -> Transcript {
        Transcript(words: words.map { TranscriptWord(text: $0.0, start: $0.1, end: $0.2) }, language: "en", model: "test")
    }

    func approx(_ a: Double, _ b: Double, _ tolerance: Double = 1e-9) -> Bool { abs(a - b) <= tolerance }

    // MARK: Line splitting

    @Test func pauseEndsALineAndCaptionsHoldUntilTheNext() {
        let t = transcript([("Hello", 0, 0.4), ("world.", 0.5, 0.9), ("This", 1.0, 1.2), ("is", 1.3, 1.4),
                            ("fine.", 1.5, 1.9), ("Next", 3.0, 3.3), ("line", 3.4, 3.7)])
        let cues = Captions.cues(transcript: t, project: project())
        #expect(cues.map(\.text) == ["Hello world. This is fine.", "Next line"])
        #expect(cues[0].start == 0)
        // Held up to a second after its last word, but never past the next line.
        #expect(approx(cues[0].end, 2.9))
        #expect(approx(cues[1].start, 3.0))
        #expect(approx(cues[1].end, 4.7))
    }

    @Test func captionNeverOverlapsTheNextLine() {
        let t = transcript([("One", 0, 0.3), ("two.", 0.4, 0.6), ("Three", 1.4, 1.6)])
        let cues = Captions.cues(transcript: t, project: project())
        #expect(cues.count == 2)
        #expect(cues[0].end == cues[1].start)
    }

    @Test func sentenceEndSplitsOnlyAfterThreeWords() {
        let t = transcript([("One", 0, 0.2), ("two", 0.3, 0.5), ("three.", 0.6, 0.8), ("Four", 0.9, 1.1)])
        #expect(Captions.cues(transcript: t, project: project()).map(\.text) == ["One two three.", "Four"])

        let short = transcript([("Hi.", 0, 0.2), ("Yes", 0.3, 0.5)])
        #expect(Captions.cues(transcript: short, project: project()).map(\.text) == ["Hi. Yes"])
    }

    @Test func longLinesAreSplitAtFortyTwoCharacters() {
        let words = (0..<10).map { ("abcdefghi", Double($0) * 0.3, Double($0) * 0.3 + 0.2) }
        let cues = Captions.cues(transcript: transcript(words), project: project())
        #expect(cues.allSatisfy { $0.text.count <= Captions.maxChars })
        #expect(cues.map { $0.text.split(separator: " ").count } == [4, 4, 2])
    }

    @Test func linesLastAtMostFourSeconds() {
        let words = (0..<20).map { ("a", Double($0) * 0.5, Double($0) * 0.5 + 0.4) }
        let cues = Captions.cues(transcript: transcript(words), project: project())
        #expect(cues.first.map { $0.text.split(separator: " ").count } == 8)
        #expect(cues.reduce(0) { $0 + $1.text.split(separator: " ").count } == 20)
    }

    @Test func cutAndTrimmedWordsAreDroppedAndBreakTheLine() {
        var p = project()
        p.trimEnd = 4
        p.addCut(start: 1.9, end: 3.0)
        let t = transcript([("a", 0, 0.5), ("b", 1, 1.5), ("c", 2, 2.5), ("d", 3, 3.5), ("e", 4.5, 5)])
        #expect(Captions.cues(transcript: t, project: p).map(\.text) == ["a b", "d"])
    }

    @Test func veryShortWordStillGetsAVisibleCaption() {
        let cues = Captions.cues(transcript: transcript([("Hi", 1.0, 1.05)]), project: project())
        #expect(cues.count == 1)
        #expect(approx(cues[0].end, 2.3))
    }

    @Test func emptyTranscriptHasNoCues() {
        #expect(Captions.cues(transcript: transcript([]), project: project()).isEmpty)
    }

    // MARK: Lookup and export

    @Test func cueLookupIsHalfOpen() {
        let cues = [CaptionCue(start: 0, end: 1, text: "a"), CaptionCue(start: 2, end: 3, text: "b"),
                    CaptionCue(start: 3, end: 4, text: "c")]
        #expect(Captions.cue(at: 0.5, in: cues)?.text == "a")
        #expect(Captions.cue(at: 1.5, in: cues) == nil)
        #expect(Captions.cue(at: 2, in: cues)?.text == "b")
        #expect(Captions.cue(at: 3, in: cues)?.text == "c")
        #expect(Captions.cue(at: 4, in: cues) == nil)
        #expect(Captions.cue(at: 0, in: []) == nil)
    }

    @Test func playCuesMoveToTheFinishedClockAndDropCutLines() {
        var p = project()
        p.addCut(start: 1, end: 2)
        let cues = [CaptionCue(start: 4, end: 5.123, text: "kept"), CaptionCue(start: 1.2, end: 1.8, text: "gone")]
        let out = Captions.playCues(cues, project: p)
        #expect(out.count == 1)
        #expect(out[0][0] as? Double == 3)
        #expect(out[0][1] as? Double == 4.12)
        #expect(out[0][2] as? String == "kept")
    }

    @Test func srtFile() {
        let p = project(duration: 4000)
        let cues = [CaptionCue(start: 0, end: 1.5, text: "Hi"), CaptionCue(start: 3661.25, end: 3662, text: "Later")]
        let srt = Captions.file(cues, project: p, srt: true)
        #expect(srt == "1\n00:00:00,000 --> 00:00:01,500\nHi\n\n2\n01:01:01,250 --> 01:01:02,000\nLater\n")
    }

    @Test func vttFile() {
        let vtt = Captions.file([CaptionCue(start: 0, end: 1.5, text: "Hi")], project: project(), srt: false)
        #expect(vtt == "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nHi\n")
    }

    // MARK: Chapters

    @Test func playChaptersDropBlanksDuplicatesAndLateOnes() {
        var p = project()
        p.addCut(start: 10, end: 20)
        let chapters = [Chapter(time: 59.5, title: "Too late"), Chapter(time: 5, title: "Intro"),
                        Chapter(time: 40, title: "Middle"), Chapter(time: 40.5, title: "Duplicate"),
                        Chapter(time: 45, title: "   "), Chapter(time: 15, title: "In the cut")]
        let out = Chapters.playChapters(chapters, project: p)
        #expect(out.count == 3)
        #expect(out.map { $0[1] as? String } == ["Intro", "In the cut", "Middle"])
        // The first chapter always starts the video; one inside a cut moves to the cut point.
        // The first time is written as an Int 0, the rest as Doubles; both encode to the same JSON number.
        #expect(out.map { ($0[0] as? NSNumber)?.doubleValue } == [0, 10, 30])
    }

    @Test func plainTitleSkipsFillerAndStopsAtPunctuation() {
        #expect(Chapters.plainTitle("So, um, let's talk about pricing today. And more") == "Let's talk about pricing today")
        #expect(Chapters.plainTitle("one two three four five six seven eight nine") == "One two three four five six seven")
        #expect(Chapters.plainTitle("um uh okay") == "Section")
        #expect(Chapters.plainTitle("") == "Section")
    }

    @Test func sectionsSplitAtTheLongestPause() {
        var words: [(String, Double, Double)] = (0..<58).map { ("w", Double($0), Double($0) + 0.5) }
        words.append(("end.", 58, 58.5))
        words += (62..<120).map { ("v", Double($0), Double($0) + 0.5) }
        let p = project(duration: 120)
        let sections = Chapters.sections(transcript: transcript(words), project: p)
        #expect(sections.map(\.start) == [0, 62])
        #expect(sections[0].text.hasSuffix("end."))
        #expect(sections[1].text.hasPrefix("v"))
    }

    @Test func sectionsNeedEnoughMaterial() {
        let few = (0..<20).map { ("w", Double($0), Double($0) + 0.5) }
        #expect(Chapters.sections(transcript: transcript(few), project: project(duration: 120)).isEmpty)
        let many = (0..<40).map { ("w", Double($0), Double($0) + 0.5) }
        #expect(Chapters.sections(transcript: transcript(many), project: project(duration: 40)).isEmpty)
    }

    // MARK: Transcript helpers

    @Test func spanLandsInTheGapsBetweenWords() {
        let t = transcript([("a", 0.5, 1.0), ("um", 1.05, 1.3), ("b", 1.6, 2.0)])
        let span = t.span(first: 1, last: 1)
        #expect(span.map { approx($0.start, 1.0) } == true)
        #expect(span.map { approx($0.end, 1.42) } == true)
        let first = t.span(first: 0, last: 0)
        #expect(first.map { approx($0.start, 0.38) && approx($0.end, 1.05) } == true)
        #expect(t.span(first: 2, last: 1) == nil)
        #expect(t.span(first: 0, last: 3) == nil)
    }

    @Test func spanWhenWordsTouch() {
        // Overlapping timings leave no gap, so the cut sits on the word's own edges.
        let t = transcript([("a", 0, 1.1), ("b", 1.0, 2.0), ("c", 1.9, 3)])
        let span = t.span(first: 1, last: 1)
        #expect(span.map { $0.start == 1.0 && $0.end == 2.0 } == true)
    }

    @Test func bareWordAndFillers() {
        #expect(TranscriptWord(text: "Um,", start: 0, end: 1).bare == "um")
        #expect(Transcript.fillers.contains(TranscriptWord(text: "Uh...", start: 0, end: 1).bare))
        #expect(TranscriptWord(text: "x", start: 1, end: 3).middle == 2)
    }

    @Test func whisperOutputIsOffsetClampedAndOrdered() throws {
        let json = """
        {"language":"en","segments":[
          {"words":[{"word":" Hello","start":0.0,"end":0.5},{"word":"  ","start":0.5,"end":0.6},
                    {"word":"there","start":0.4,"end":0.9}]},
          {"words":[{"word":"back","start":0.0,"end":0.2},{"word":"end","start":9.8,"end":11.0}]},
          {}
        ]}
        """
        let t = try Transcriber.parse(Data(json.utf8), offset: 0.5, duration: 10, model: "tiny")
        #expect(t.language == "en")
        #expect(t.model == "tiny")
        #expect(t.words.map(\.text) == ["Hello", "there", "back", "end"])
        #expect(t.words[0].start == 0.5)
        #expect(approx(t.words[1].start, 0.9))
        // "back" was timed before "there"; it is pushed forward so words stay in order.
        #expect(approx(t.words[2].start, 0.9))
        #expect(t.words[2].end >= t.words[2].start)
        // Past the end of the recording: clamped to its length.
        #expect(t.words[3].start == 10 && t.words[3].end == 10)
    }

    @Test func whisperGarbageThrows() {
        #expect(throws: TranscribeError.self) {
            try Transcriber.parse(Data("nope".utf8), offset: 0, duration: 10, model: "tiny")
        }
    }
}
