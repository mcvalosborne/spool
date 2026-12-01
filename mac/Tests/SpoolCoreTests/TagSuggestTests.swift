import Foundation
import Testing
@testable import SpoolCore

struct TagSuggestTests {
    let tags = [SiteTag(id: "t1", name: "Pricing", description: "cost"), SiteTag(id: "t2", name: "Risks", description: "")]
    let cues: [(start: Double, end: Double, text: String)] = (0..<60).map { i in
        (Double(i) * 2, Double(i) * 2 + 1.5, "line \(i)")
    }

    @Test func chunksKeepEveryLineOnceAndStayShort() {
        let parts = TagSuggest.chunks(cues)
        #expect(parts.first?.lowerBound == 0)
        #expect(parts.last?.upperBound == cues.count)
        #expect(parts.allSatisfy { $0.count <= TagSuggest.chunkLines })
        for (a, b) in zip(parts, parts.dropFirst()) { #expect(a.upperBound == b.lowerBound) }
    }

    @Test func readsTagLinesAndMapsLineNumbersToTimes() {
        let range = 24..<48
        let reply = """
            Here are the matches:
            - Pricing | 2 | 3
            risks | 5
            Unknown | 1 | 2
            Pricing | 30 | 31
            NONE
            """
        let found = TagSuggest.parse(reply: reply, range: range, cues: cues, tags: tags)
        #expect(found.count == 2)
        #expect(found[0] == TagMoment(tagId: "t1", start: 50, end: 53.5, quote: "line 25 line 26"))
        #expect(found[1].tagId == "t2")
        #expect(found[1].start == 56)
    }

    @Test func promptNumbersLinesFromOne() {
        let p = TagSuggest.prompt(cues, range: 24..<26)
        #expect(p == "1. line 24\n2. line 25")
        #expect(TagSuggest.instructions(tags: tags).contains("- Pricing: cost"))
    }
}

struct TopicTests {
    @Test func readsTopicLinesAndDropsJunk() {
        let ideas = TagSuggest.parseTopics("1. pricing | cost and plans\n- Onboarding | first steps\nNONE\nA very long topic name that goes on | x")
        #expect(ideas == [TopicIdea(name: "Pricing", description: "cost and plans"), TopicIdea(name: "Onboarding", description: "first steps")])
    }

    @Test func keepsTheMostCommonTopics() {
        let a = TopicIdea(name: "Pricing", description: "a")
        let b = TopicIdea(name: "Security", description: "b")
        let c = TopicIdea(name: "Hiring", description: "c")
        let d = TopicIdea(name: "Roadmap", description: "d")
        let merged = TagSuggest.mergeTopics([b, a, TopicIdea(name: "pricing", description: "z"), c, d, b])
        #expect(merged.map(\.name) == ["Pricing", "Security", "Hiring"])
    }
}
