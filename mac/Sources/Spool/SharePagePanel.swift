import SwiftUI
import SpoolCore

/// The "Share page" tab: what viewers get around the video. Captions,
/// chapters they can jump between, and an optional button.
struct SharePagePanel: View {
    @ObservedObject var model: EditorModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                captions
                Divider().overlay(Theme.hairline)
                chapters
                Divider().overlay(Theme.hairline)
                button
                if model.project.share != nil {
                    Divider().overlay(Theme.hairline)
                    VStack(alignment: .leading, spacing: 8) {
                        Button(model.linkUpdated ? "Link updated" : "Update the shared link") { model.updateLinkDetails() }
                            .buttonStyle(PrimaryButtonStyle())
                        note("Sends the captions, chapters and button to the link you already shared. The video itself is not uploaded again.")
                    }
                }
            }
            .padding(18)
        }
        .background(Theme.panel)
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundStyle(Theme.muted)
            .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Captions

    private var captions: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Captions")
            if model.transcript == nil {
                note("Captions come from the transcript. Make one first, then they appear here.")
                Button("Transcribe") { model.transcribe() }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(model.isBusy)
            } else {
                ToggleRow(label: "Draw captions into the video", isOn: $model.project.style.captionsBurnIn)
                if model.project.style.captionsBurnIn {
                    note("Always visible, on every site and in downloaded files.")
                } else {
                    ToggleRow(label: "CC button on the share page", isOn: $model.project.shareCaptions)
                    note("Viewers turn captions on and off themselves.")
                }
                Button("Save captions file…") { model.exportCaptions() }
                    .buttonStyle(SecondaryButtonStyle())
                    .help("An .srt file for YouTube, LinkedIn or another editor")
            }
        }
    }

    // MARK: Chapters

    private var chapters: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Chapters")
            if model.project.chapters.isEmpty {
                note("Named points viewers can jump to. They show as a list and as marks on the timeline of the share page.")
            }
            ForEach(model.project.chapters) { chapter in
                ChapterRow(model: model, chapter: chapter)
            }
            HStack(spacing: 8) {
                if model.transcript != nil {
                    Button(model.project.chapters.isEmpty ? "Suggest chapters" : "Suggest again") { model.suggestChapters() }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(model.suggestingChapters)
                        .help("Splits the recording at its longest pauses and names each part. Worked out on this Mac.")
                }
                Button("Add at playhead") { model.addChapter() }
                    .buttonStyle(SecondaryButtonStyle())
                if model.suggestingChapters { ProgressView().controlSize(.small) }
            }
        }
    }

    // MARK: Button

    private var button: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Button under the video")
            TextField("Label, e.g. Book a call", text: $model.project.ctaLabel)
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 12))
                .accessibilityLabel("Button label")
            TextField("https://", text: $model.project.ctaURL)
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 12))
                .accessibilityLabel("Button link")
            note("Shown below the player and when the video ends. Clicks are counted in your viewing data. Leave empty for no button.")
        }
    }
}

private struct ChapterRow: View {
    @ObservedObject var model: EditorModel
    let chapter: Chapter

    var body: some View {
        HStack(spacing: 8) {
            Button {
                model.seek(to: chapter.time)
            } label: {
                Text(formatTime(model.project.playTime(atSource: chapter.time)))
                    .font(.system(size: 11).monospacedDigit())
                    .foregroundStyle(Theme.muted)
                    .frame(width: 38, alignment: .leading)
            }
            .buttonStyle(.plain)
            .help("Jump to this chapter")
            TextField("Title", text: Binding(
                get: { model.project.chapters.first { $0.id == chapter.id }?.title ?? chapter.title },
                set: { value in
                    guard let index = model.project.chapters.firstIndex(where: { $0.id == chapter.id }) else { return }
                    model.project.chapters[index].title = value
                }))
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 12))
            Button {
                model.deleteChapter(chapter.id)
            } label: {
                Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.muted)
            }
            .buttonStyle(.plain)
            .help("Remove chapter")
            .accessibilityLabel("Remove chapter \(chapter.title)")
        }
    }
}
