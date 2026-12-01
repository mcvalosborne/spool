import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// A tag from the share site's codebook.
public struct SiteTag: Decodable, Equatable, Sendable {
    public let id: String
    public let name: String
    public let description: String

    public init(id: String, name: String, description: String) {
        self.id = id
        self.name = name
        self.description = description
    }
}

/// A theme the on-device model noticed, proposed to the owner as a new tag.
public struct TopicIdea: Equatable, Sendable {
    public let name: String
    public let description: String
}

/// A span of the shared video that fits a tag, on the shared video's clock.
public struct TagMoment: Equatable, Sendable {
    public let tagId: String
    public let start: Double
    public let end: Double
    public let quote: String
}

/// Suggests tagged moments with Apple's on-device model, so nothing leaves the Mac until the
/// suggestions are sent to the owner's own share site. The model has a small context window,
/// so the transcript goes in chunks of numbered lines and the model answers with line numbers.
public enum TagSuggest {
    /// Lines per request: small enough for the on-device context window with room for the tags.
    static let chunkLines = 24
    /// Characters of transcript per request, whichever limit comes first.
    static let chunkChars = 1_800

    /// True when this Mac has Apple's on-device model ready to use.
    public static var isAvailable: Bool {
        #if canImport(FoundationModels)
        if #available(macOS 26.0, *) {
            if case .available = SystemLanguageModel.default.availability { return true }
        }
        #endif
        return false
    }

    /// Splits cues into chunks by line count and length. Returns index ranges into `cues`.
    static func chunks(_ cues: [(start: Double, end: Double, text: String)]) -> [Range<Int>] {
        var out: [Range<Int>] = []
        var from = 0
        var chars = 0
        for (i, cue) in cues.enumerated() {
            if i > from && (i - from >= chunkLines || chars + cue.text.count > chunkChars) {
                out.append(from..<i)
                from = i
                chars = 0
            }
            chars += cue.text.count
        }
        if from < cues.count { out.append(from..<cues.count) }
        return out
    }

    static func instructions(tags: [SiteTag]) -> String {
        let list = tags.map { $0.description.isEmpty ? "- \($0.name)" : "- \($0.name): \($0.description)" }.joined(separator: "\n")
        return """
            You find moments in a transcript that match the owner's tags. Tags:
            \(list)

            The transcript lines are numbered. For each clear match, reply with one line: \
            tag name | first line number | last line number. Use only the tag names above. \
            Most lines match nothing. If nothing matches, reply NONE.
            """
    }

    static func prompt(_ cues: [(start: Double, end: Double, text: String)], range: Range<Int>) -> String {
        range.map { "\($0 - range.lowerBound + 1). \(cues[$0].text)" }.joined(separator: "\n")
    }

    /// Reads "Tag | 3 | 5" lines from a reply. Unknown tags and line numbers outside the chunk are ignored.
    static func parse(reply: String, range: Range<Int>, cues: [(start: Double, end: Double, text: String)],
                      tags: [SiteTag]) -> [TagMoment] {
        let byName = Dictionary(tags.map { ($0.name.lowercased(), $0) }, uniquingKeysWith: { a, _ in a })
        var out: [TagMoment] = []
        for raw in reply.split(whereSeparator: \.isNewline) {
            let parts = raw.split(separator: "|").map {
                $0.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: "-*•\"'`")))
            }
            guard parts.count >= 2, let tag = byName[parts[0].lowercased()] else { continue }
            guard let first = Int(parts[1].filter(\.isNumber)) else { continue }
            let last = parts.count >= 3 ? (Int(parts[2].filter(\.isNumber)) ?? first) : first
            let a = range.lowerBound + min(first, last) - 1
            let b = range.lowerBound + max(first, last) - 1
            guard range.contains(a), range.contains(b) else { continue }
            let quote = cues[a...b].map(\.text).joined(separator: " ")
            out.append(TagMoment(tagId: tag.id, start: cues[a].start, end: cues[b].end, quote: String(quote.prefix(600))))
        }
        return out
    }

    static let topicInstructions = """
        You read part of a screen recording's transcript and name its main topics, so the owner can \
        tag themes across their videos. Reply with at most 2 lines, each: topic name | what counts as this topic. \
        Topic names are 1 to 3 words, like "Pricing" or "Onboarding". If the excerpt has no clear topic, reply NONE.
        """

    /// Reads "Name | description" lines. Drops long or empty names and NONE.
    static func parseTopics(_ reply: String) -> [TopicIdea] {
        reply.split(whereSeparator: \.isNewline).compactMap { raw in
            let parts = raw.split(separator: "|", maxSplits: 1).map {
                $0.trimmingCharacters(in: CharacterSet.whitespaces.union(CharacterSet(charactersIn: "-*•\"'`#:.0123456789)")))
            }
            guard let name = parts.first, !name.isEmpty, name.uppercased() != "NONE" else { return nil }
            let words = name.split(separator: " ").count
            guard words <= 4, name.count <= 40 else { return nil }
            return TopicIdea(name: name.prefix(1).uppercased() + name.dropFirst(), description: parts.count > 1 ? String(parts[1].prefix(200)) : "")
        }
    }

    /// Picks the topics that came up most across chunks, up to three.
    static func mergeTopics(_ all: [TopicIdea]) -> [TopicIdea] {
        var count: [String: Int] = [:]
        var first: [String: TopicIdea] = [:]
        for t in all {
            let key = t.name.lowercased()
            count[key, default: 0] += 1
            if first[key] == nil { first[key] = t }
        }
        return count.sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }
            .prefix(3)
            .compactMap { first[$0.key] }
    }

    /// Proposes up to three topics for the recording. Empty when the model isn't available.
    public static func topics(cues: [(start: Double, end: Double, text: String)], existing: [SiteTag]) async -> [TopicIdea] {
        guard !cues.isEmpty else { return [] }
        #if canImport(FoundationModels)
        guard #available(macOS 26.0, *), isAvailable else { return [] }
        let taken = Set(existing.map { $0.name.lowercased() })
        var ideas: [TopicIdea] = []
        for range in chunks(cues).prefix(6) {
            let session = LanguageModelSession(instructions: topicInstructions)
            let text = range.map { cues[$0].text }.joined(separator: " ")
            guard let response = try? await session.respond(to: text) else { continue }
            ideas += parseTopics(response.content).filter { !taken.contains($0.name.lowercased()) }
        }
        return mergeTopics(ideas)
        #else
        return []
        #endif
    }

    /// Runs the on-device model over the whole transcript. Empty when the model isn't available.
    public static func suggest(cues: [(start: Double, end: Double, text: String)], tags: [SiteTag]) async -> [TagMoment] {
        guard !tags.isEmpty, !cues.isEmpty else { return [] }
        #if canImport(FoundationModels)
        guard #available(macOS 26.0, *), isAvailable else { return [] }
        let rules = instructions(tags: Array(tags.prefix(30)))
        var found: [TagMoment] = []
        for range in chunks(cues) {
            // A fresh session per chunk keeps each request inside the context window.
            let session = LanguageModelSession(instructions: rules)
            guard let response = try? await session.respond(to: prompt(cues, range: range)) else { continue }
            found += parse(reply: response.content, range: range, cues: cues, tags: tags)
            if found.count >= 40 { break }
        }
        return Array(found.prefix(40))
        #else
        return []
        #endif
    }
}
