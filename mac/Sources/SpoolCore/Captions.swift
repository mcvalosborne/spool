import Foundation
import CoreGraphics
import CoreImage
import CoreText
#if canImport(FoundationModels)
import FoundationModels
#endif

// MARK: - Captions

/// One line of captions. Times are on the screen recording's clock, like words.
public struct CaptionCue: Equatable, Sendable {
    public var start: Double
    public var end: Double
    public var text: String

    public init(start: Double, end: Double, text: String) {
        self.start = start
        self.end = end
        self.text = text
    }
}

public enum Captions {
    /// Longest line, in characters. Two short lines read better than one long one.
    static let maxChars = 42
    static let maxSeconds = 4.0

    /// Groups the words that are still in the video into short lines. A line ends
    /// at a sentence end, a pause, a cut, or when it gets too long.
    public static func cues(transcript: Transcript, project: Project) -> [CaptionCue] {
        let lo = project.trimStart
        let hi = project.effectiveTrimEnd
        var cues: [CaptionCue] = []
        var line: [TranscriptWord] = []

        func flush() {
            guard let first = line.first, let last = line.last else { return }
            let text = line.map(\.text).joined(separator: " ")
            cues.append(CaptionCue(start: first.start, end: max(last.end, first.start + 0.3), text: text))
            line = []
        }

        var previous: TranscriptWord?
        for word in transcript.words {
            let kept = word.middle >= lo && word.middle <= hi && !project.isCut(word.middle)
            guard kept else {
                // A removed word ends the line, so text never bridges a cut.
                flush()
                previous = nil
                continue
            }
            if let previous, let first = line.first {
                let length = line.reduce(0) { $0 + $1.text.count + 1 } + word.text.count
                let pause = word.start - previous.end
                let ended = previous.text.last.map { ".?!".contains($0) } ?? false
                if length > maxChars || pause > 0.7 || word.end - first.start > maxSeconds || (ended && line.count >= 3) {
                    flush()
                }
            }
            line.append(word)
            previous = word
        }
        flush()

        // A caption stays up until the next one starts, but never more than a second after its last word.
        for i in cues.indices {
            let limit = i + 1 < cues.count ? cues[i + 1].start : cues[i].end + 1
            cues[i].end = min(max(cues[i].end, min(cues[i].end + 1, limit)), limit)
        }
        return cues
    }

    /// The same lines on the finished video's clock, as the share site stores them.
    public static func playCues(_ cues: [CaptionCue], project: Project) -> [[Any]] {
        cues.compactMap { cue in
            let a = project.playTime(atSource: cue.start)
            let b = project.playTime(atSource: cue.end)
            guard b - a > 0.05 else { return nil }
            return [round(a * 100) / 100, round(b * 100) / 100, cue.text]
        }
    }

    public static func cue(at t: Double, in cues: [CaptionCue]) -> CaptionCue? {
        // Cues are sorted; a binary search keeps this cheap at 60 frames a second.
        var low = 0
        var high = cues.count - 1
        while low <= high {
            let mid = (low + high) / 2
            if t < cues[mid].start { high = mid - 1 } else if t >= cues[mid].end { low = mid + 1 } else { return cues[mid] }
        }
        return nil
    }

    private static func stamp(_ seconds: Double, comma: Bool) -> String {
        let ms = max(0, Int((seconds * 1000).rounded()))
        return String(format: "%02d:%02d:%02d%@%03d", ms / 3_600_000, (ms % 3_600_000) / 60_000,
                      (ms % 60_000) / 1000, comma ? "," : ".", ms % 1000)
    }

    /// A subtitle file for the finished video. `srt` for most editors and sites, otherwise WebVTT.
    public static func file(_ cues: [CaptionCue], project: Project, srt: Bool) -> String {
        var lines = srt ? [] : ["WEBVTT", ""]
        var n = 0
        for cue in cues {
            let a = project.playTime(atSource: cue.start)
            let b = project.playTime(atSource: cue.end)
            guard b - a > 0.05 else { continue }
            n += 1
            lines += ["\(n)", "\(stamp(a, comma: srt)) --> \(stamp(b, comma: srt))", cue.text, ""]
        }
        return lines.joined(separator: "\n")
    }
}

// MARK: - Drawing captions into the video

/// Draws one caption line as a pill near the bottom of the frame. The last
/// image is kept, since the same line is on screen for dozens of frames.
final class CaptionRenderer: @unchecked Sendable {
    private let lock = NSLock()
    private var key = ""
    private var cached: CIImage?

    /// `badge` draws a small label in the top-right corner instead of a caption line.
    func image(text: String, canvas: CGSize, badge: Bool = false) -> CIImage? {
        let k = "\(text)|\(Int(canvas.width))x\(Int(canvas.height))|\(badge)"
        lock.lock()
        defer { lock.unlock() }
        if k == key { return cached }
        key = k
        cached = draw(text: text, canvas: canvas, badge: badge)
        return cached
    }

    private func draw(text: String, canvas: CGSize, badge: Bool) -> CIImage? {
        let short = min(canvas.width, canvas.height)
        let fontSize = badge ? max(11, short * 0.024) : max(14, short * 0.036)
        let font = CTFontCreateUIFontForLanguage(.emphasizedSystem, fontSize, nil)
            ?? CTFontCreateWithName("Helvetica-Bold" as CFString, fontSize, nil)
        var alignment = CTTextAlignment.center
        let style = withUnsafeBytes(of: &alignment) { raw in
            CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size,
                                                            value: raw.baseAddress!)], 1)
        }
        let attributes: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): font,
            NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 1, green: 1, blue: 1, alpha: 1),
            NSAttributedString.Key(kCTParagraphStyleAttributeName as String): style,
        ]
        let string = NSAttributedString(string: text, attributes: attributes)
        let setter = CTFramesetterCreateWithAttributedString(string)
        let maxWidth = canvas.width * 0.82
        let fit = CTFramesetterSuggestFrameSizeWithConstraints(setter, CFRange(location: 0, length: 0), nil,
                                                               CGSize(width: maxWidth, height: fontSize * 4), nil)
        let padX = fontSize * 0.7
        let padY = fontSize * 0.38
        let width = ceil(fit.width + padX * 2)
        let height = ceil(fit.height + padY * 2)
        guard width > 2, height > 2,
              let ctx = CGContext(data: nil, width: Int(width), height: Int(height), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: sRGBColorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let box = CGRect(x: 0, y: 0, width: width, height: height)
        ctx.setFillColor(CGColor(red: 0.04, green: 0.04, blue: 0.05, alpha: 0.78))
        ctx.addPath(CGPath(roundedRect: box, cornerWidth: fontSize * 0.45, cornerHeight: fontSize * 0.45, transform: nil))
        ctx.fillPath()
        let textRect = box.insetBy(dx: padX, dy: padY)
        let frame = CTFramesetterCreateFrame(setter, CFRange(location: 0, length: 0), CGPath(rect: textRect, transform: nil), nil)
        CTFrameDraw(frame, ctx)
        guard let cg = ctx.makeImage() else { return nil }
        let x = badge ? (canvas.width - width - short * 0.03).rounded() : ((canvas.width - width) / 2).rounded()
        let y = badge ? (canvas.height - height - short * 0.03).rounded() : (short * 0.055).rounded()
        return CIImage(cgImage: cg).transformed(by: CGAffineTransform(translationX: x, y: y))
    }
}

// MARK: - Chapters

/// A named point viewers can jump to. `time` is on the screen recording's clock.
public struct Chapter: Codable, Equatable, Identifiable, Sendable {
    public var id: UUID = UUID()
    public var time: Double
    public var title: String

    public init(time: Double, title: String) {
        self.time = time
        self.title = title
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(UUID.self, forKey: .id) ?? UUID()
        time = try c.decodeIfPresent(Double.self, forKey: .time) ?? 0
        title = try c.decodeIfPresent(String.self, forKey: .title) ?? ""
    }
}

public enum Chapters {
    /// Chapters on the finished video's clock, as the share site stores them.
    /// Chapters that fall in a cut move to where the cut was made; duplicates are dropped.
    public static func playChapters(_ chapters: [Chapter], project: Project) -> [[Any]] {
        var out: [[Any]] = []
        var lastTime = -1.0
        for chapter in chapters.sorted(by: { $0.time < $1.time }) {
            let title = chapter.title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty else { continue }
            let t = (project.playTime(atSource: chapter.time) * 10).rounded() / 10
            guard t > lastTime + 1, t < project.playDuration - 1 || out.isEmpty else { continue }
            out.append([out.isEmpty ? 0 : t, title])
            lastTime = t
        }
        return out
    }

    struct Section {
        var start: Double
        var text: String
    }

    /// Splits the talk into sections at its longest pauses: roughly one a minute,
    /// between three and twelve in all, none shorter than 20 seconds.
    static func sections(transcript: Transcript, project: Project) -> [Section] {
        let words = transcript.words.filter {
            $0.middle >= project.trimStart && $0.middle <= project.effectiveTrimEnd && !project.isCut($0.middle)
        }
        guard words.count >= 30 else { return [] }
        let length = project.playDuration
        guard length >= 45 else { return [] }
        let wanted = min(12, max(2, Int((length / 60).rounded(.up))))
        let minGap = max(20, length / Double(wanted * 3))

        // Candidate breaks: where a sentence ends, scored by the pause that follows.
        var breaks: [(index: Int, score: Double)] = []
        for i in 1..<words.count {
            let before = words[i - 1]
            let pause = project.playTime(atSource: words[i].start) - project.playTime(atSource: before.end)
            let sentenceEnd = before.text.last.map { ".?!".contains($0) } ?? false
            guard sentenceEnd || pause > 0.8 else { continue }
            breaks.append((i, pause + (sentenceEnd ? 0.4 : 0)))
        }
        var chosen: [Int] = [0]
        for candidate in breaks.sorted(by: { $0.score > $1.score }) {
            guard chosen.count < wanted else { break }
            let t = project.playTime(atSource: words[candidate.index].start)
            let clear = chosen.allSatisfy { abs(project.playTime(atSource: words[$0].start) - t) >= minGap }
            if clear, t >= minGap, length - t >= minGap { chosen.append(candidate.index) }
        }
        chosen.sort()
        return chosen.enumerated().map { n, index in
            let end = n + 1 < chosen.count ? chosen[n + 1] : words.count
            return Section(start: n == 0 ? project.trimStart : words[index].start,
                           text: words[index..<end].map(\.text).joined(separator: " "))
        }
    }

    /// A title from the section's own opening words, used when no on-device model is available.
    static func plainTitle(_ text: String) -> String {
        let drop: Set<String> = ["so", "okay", "ok", "and", "now", "alright", "right", "well", "um", "uh", "then", "next", "but"]
        var words = text.split(separator: " ").map(String.init)
        while let first = words.first, drop.contains(first.lowercased().filter(\.isLetter)) { words.removeFirst() }
        var picked: [String] = []
        for word in words.prefix(7) {
            picked.append(word)
            if let last = word.last, ".?!,;:".contains(last), picked.count >= 3 { break }
        }
        var title = picked.joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?-– "))
        if let first = title.first { title = first.uppercased() + title.dropFirst() }
        return title.isEmpty ? "Section" : title
    }

    /// Suggests chapters from the transcript. Titles come from Apple's on-device
    /// model when this Mac has it, otherwise from each section's opening words.
    /// Nothing leaves the Mac either way.
    public static func suggest(transcript: Transcript, project: Project) async -> [Chapter] {
        let parts = sections(transcript: transcript, project: project)
        guard !parts.isEmpty else { return [] }
        var titles = parts.map { plainTitle($0.text) }
        if let smart = await modelTitles(parts.map(\.text)), smart.count == parts.count {
            titles = zip(smart, titles).map { $0.isEmpty ? $1 : $0 }
        }
        return zip(parts, titles).map { Chapter(time: $0.start, title: $1) }
    }

    private static func modelTitles(_ texts: [String]) async -> [String]? {
        #if canImport(FoundationModels)
        guard #available(macOS 26.0, *) else { return nil }
        guard case .available = SystemLanguageModel.default.availability else { return nil }
        var titles: [String] = []
        for text in texts {
            let session = LanguageModelSession(instructions: """
                You name chapters of a screen recording. Reply with only a short title of 2 to 5 words \
                for the transcript excerpt you are given. No quotes, no full stop, no numbering.
                """)
            let excerpt = String(text.prefix(1200))
            guard let response = try? await session.respond(to: excerpt) else {
                titles.append("")
                continue
            }
            let line = response.content.split(separator: "\n").first.map(String.init) ?? ""
            let cleaned = line.trimmingCharacters(in: CharacterSet(charactersIn: "\"'“”.*#:- ").union(.whitespaces))
            titles.append(cleaned.count <= 60 ? cleaned : "")
        }
        return titles
        #else
        return nil
        #endif
    }
}
