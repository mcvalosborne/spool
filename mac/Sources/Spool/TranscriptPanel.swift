import SwiftUI
import AppKit
import SpoolCore

/// The transcript, word by word. Click a word to jump there; select a run of
/// words and cut them, and that part of the video goes too.
struct TranscriptPanel: View {
    @ObservedObject var model: EditorModel
    @ObservedObject var playhead: Playhead
    @FocusState private var focused: Bool

    var body: some View {
        if let transcript = model.transcript {
            VStack(spacing: 0) {
                tools(transcript)
                Divider().overlay(Theme.hairline)
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        let current = currentWord(in: transcript)
                        ForEach(Self.paragraphs(transcript), id: \.lowerBound) { range in
                            paragraph(transcript, range: range, current: current)
                        }
                    }
                    .padding(18)
                }
                .contentShape(Rectangle())
                .focusable()
                .focusEffectDisabled()
                .focused($focused)
                .onKeyPress(.delete) {
                    guard model.wordSelection != nil else { return .ignored }
                    model.cutSelectedWords()
                    return .handled
                }
                .onKeyPress(.escape) {
                    model.clearWordSelection()
                    return .handled
                }
                if let range = model.wordSelection {
                    Divider().overlay(Theme.hairline)
                    selectionBar(range)
                }
            }
        } else {
            empty
        }
    }

    // MARK: Pieces

    private var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: "text.quote")
                .font(.system(size: 28, weight: .light))
                .foregroundStyle(Theme.muted)
                .accessibilityHidden(true)
            Text("Edit by transcript")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text("Turn what you said into text, then cut the video by deleting words. It runs on this Mac; nothing is uploaded.")
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button("Transcribe") { model.transcribe() }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(model.isBusy)
            Text(Transcriber.modelIsDownloaded
                 ? "Takes a fraction of the video's length."
                 : "The first time, Spool downloads a 220 MB speech model.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func tools(_ transcript: Transcript) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Button("Remove pauses") { model.removePauses() }
                    .buttonStyle(SecondaryButtonStyle())
                    .help("Cut every silence of a second or more")
                let fillers = model.fillerCount
                if fillers > 0 {
                    Button("Remove \(fillers) um\(fillers == 1 ? "" : "s")") { model.removeFillers() }
                        .buttonStyle(SecondaryButtonStyle())
                }
                Spacer(minLength: 0)
                Menu {
                    Button("Restore everything") { model.restoreAllCuts() }
                        .disabled(model.project.cuts.isEmpty)
                    Button("Transcribe again") { model.transcribe() }
                        .disabled(model.isBusy)
                } label: {
                    Image(systemName: "ellipsis").frame(width: 20, height: 20)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .frame(width: 28)
                .accessibilityLabel("More")
            }
            let removed = max(0, (model.project.effectiveTrimEnd - model.project.trimStart) - model.project.playDuration)
            Text(removed > 0.05
                 ? "\(model.project.cuts.count) cut\(model.project.cuts.count == 1 ? "" : "s") · \(String(format: "%.1f", removed)) s removed"
                 : "Click a word to jump there. Shift-click to select a run, then press Delete.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
    }

    private func selectionBar(_ range: ClosedRange<Int>) -> some View {
        HStack(spacing: 8) {
            Text("\(range.count) word\(range.count == 1 ? "" : "s")")
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(Theme.muted)
            Spacer()
            Button("Cancel") { model.clearWordSelection() }
                .buttonStyle(SecondaryButtonStyle())
            if model.selectionIsAllCut {
                Button("Restore") { model.restoreSelectedWords() }
                    .buttonStyle(PrimaryButtonStyle())
            } else {
                Button("Cut") { model.cutSelectedWords() }
                    .buttonStyle(PrimaryButtonStyle())
                    .help("Cut these words from the video (Delete)")
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 10)
    }

    private func paragraph(_ transcript: Transcript, range: Range<Int>, current: Int?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(formatTime(transcript.words[range.lowerBound].start))
                .font(.system(size: 10).monospacedDigit())
                .foregroundStyle(Theme.muted)
            FlowLayout(spacing: 0, lineSpacing: 3) {
                ForEach(range, id: \.self) { index in
                    word(transcript.words[index], index: index, isCurrent: index == current)
                }
            }
        }
    }

    private func word(_ word: TranscriptWord, index: Int, isCurrent: Bool) -> some View {
        let cut = model.isWordCut(index)
        let selected = model.wordSelection?.contains(index) ?? false
        return Text(word.text)
            .font(.system(size: 13))
            .strikethrough(cut, color: Theme.muted)
            .foregroundStyle(cut ? Theme.muted.opacity(0.7) : Theme.text)
            .padding(.horizontal, 2.5)
            .padding(.vertical, 2)
            .background(
                RoundedRectangle(cornerRadius: 3)
                    .fill(selected ? Theme.blue.opacity(0.75) : (isCurrent ? Theme.accent.opacity(0.35) : .clear))
            )
            .contentShape(Rectangle())
            .onTapGesture {
                focused = true
                model.selectWord(index, extend: NSEvent.modifierFlags.contains(.shift))
            }
            .accessibilityLabel(cut ? "\(word.text), cut" : word.text)
            .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    // MARK: Helpers

    /// The word being spoken at the playhead.
    private func currentWord(in transcript: Transcript) -> Int? {
        let t = playhead.time
        let words = transcript.words
        var lo = 0
        var hi = words.count - 1
        guard hi >= 0, t >= words[0].start else { return nil }
        while lo < hi {
            let mid = (lo + hi + 1) / 2
            if words[mid].start <= t { lo = mid } else { hi = mid - 1 }
        }
        return t <= words[lo].end + 0.3 ? lo : nil
    }

    /// Breaks the words into paragraphs at pauses, or at a sentence end once a paragraph is long.
    static func paragraphs(_ transcript: Transcript) -> [Range<Int>] {
        let words = transcript.words
        guard !words.isEmpty else { return [] }
        var result: [Range<Int>] = []
        var start = 0
        for i in 1..<max(1, words.count) {
            let gap = words[i].start - words[i - 1].end
            let length = i - start
            let sentenceEnd = words[i - 1].text.last.map { ".?!".contains($0) } ?? false
            if gap > 1.2 || (length >= 45 && sentenceEnd) || length >= 90 {
                result.append(start..<i)
                start = i
            }
        }
        result.append(start..<words.count)
        return result
    }
}

/// Lays children out left to right, wrapping like text.
struct FlowLayout: Layout {
    var spacing: CGFloat = 0
    var lineSpacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 300
        return arrange(width: width, subviews: subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let placed = arrange(width: bounds.width, subviews: subviews)
        for (index, point) in placed.points.enumerated() {
            subviews[index].place(at: CGPoint(x: bounds.minX + point.x, y: bounds.minY + point.y),
                                  proposal: .unspecified)
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (points: [CGPoint], size: CGSize) {
        var points: [CGPoint] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var lineHeight: CGFloat = 0
        var widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += lineHeight + lineSpacing
                lineHeight = 0
            }
            points.append(CGPoint(x: x, y: y))
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
            widest = max(widest, x)
        }
        return (points, CGSize(width: min(widest, width), height: y + lineHeight))
    }
}
