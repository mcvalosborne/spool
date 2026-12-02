import SwiftUI
import AppKit
@preconcurrency import AVFoundation
import SpoolCore

/// Playback position, kept apart from the project so that 30 updates a second
/// only redraw the timeline and the clock, not the whole editor.
@MainActor
final class Playhead: ObservableObject {
    /// Seconds on the screen recording's clock (before trimming).
    @Published var time: Double = 0
    @Published var playing = false
}

struct EditorJob: Equatable {
    var label: String
    var progress: Double
}

@MainActor
final class EditorModel: ObservableObject {
    let folder: URL
    let playhead = Playhead()
    let player = AVPlayer()
    let cursor: CursorTrack?

    @Published var project: Project {
        didSet { projectChanged(from: oldValue) }
    }
    @Published var loadError: String?
    /// A background made from the share site's brand colours, when the site has them.
    @Published var brandBackground: BackgroundPreset? = SiteBrand.cached?.preset
    @Published var selectedZoom: UUID? {
        didSet { if selectedZoom != nil, selectedLoupe != nil { selectedLoupe = nil } }
    }
    @Published var selectedLoupe: UUID? {
        didSet { if selectedLoupe != nil, selectedZoom != nil { selectedZoom = nil } }
    }
    @Published var presetID: String = ExportPreset.share.id
    @Published var job: EditorJob?
    @Published var message: String?
    @Published var needsShareSetup = false
    @Published var copied = false
    @Published var transcript: Transcript? {
        didSet { refreshCaptions() }
    }
    /// True while chapter titles are being worked out.
    @Published var suggestingChapters = false
    @Published var linkUpdated = false
    /// Selected words in the transcript, as indexes into `transcript.words`.
    @Published var wordSelection: ClosedRange<Int>?
    private var selectionAnchor: Int?

    /// The most recently opened editor; only read by the developer self-check.
    static weak var latest: EditorModel?

    private let state: RenderState
    private var saveTask: Task<Void, Never>?
    private var rebuildTask: Task<Void, Never>?
    private var jobTask: Task<Void, Never>?
    private var cancelToken: CancelToken?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var closed = false

    var preset: ExportPreset { ExportPreset.all.first { $0.id == presetID } ?? .share }
    var isBusy: Bool { job != nil }

    init(folder: URL) {
        self.folder = folder
        var loaded: Project
        var failure: String?
        do {
            loaded = try ProjectStore.load(folder)
        } catch {
            loaded = Project(title: folder.deletingPathExtension().lastPathComponent)
            failure = "This recording could not be opened. \(error.localizedDescription)"
        }
        let track = ProjectStore.loadCursor(loaded, folder: folder)
        cursor = track
        state = RenderState(project: loaded, cursor: track)
        project = loaded
        loadError = failure
        transcript = ProjectStore.loadTranscript(loaded, folder: folder)
        refreshCaptions()
        playhead.time = loaded.keptRanges.first?.start ?? loaded.trimStart

        player.actionAtItemEnd = .pause
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 30), queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self, time.seconds.isFinite else { return }
                self.playhead.time = self.project.sourceTime(atPlay: time.seconds)
                let playing = self.player.rate != 0
                if self.playhead.playing != playing { self.playhead.playing = playing }
            }
        }
        endObserver = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification,
                                                             object: nil, queue: .main) { [weak self] note in
            let item = note.object as? AVPlayerItem
            MainActor.assumeIsolated {
                guard let self, item === self.player.currentItem else { return }
                self.playhead.playing = false
            }
        }
        if failure == nil { scheduleRebuild(delay: 0) }
        Self.latest = self
        if failure == nil {
            Task { @MainActor [weak self] in
                try? await Task.sleep(nanoseconds: 800_000_000)
                self?.autoTranscribeIfNeeded()
            }
        }
    }

    /// Called when the editor window goes away.
    func close() {
        guard !closed else { return }
        closed = true
        cancelJob()
        player.pause()
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        timeObserver = nil
        endObserver = nil
        rebuildTask?.cancel()
        saveTask?.cancel()
        if loadError == nil { saveNow() }
        player.replaceCurrentItem(with: nil)
    }

    // MARK: Project changes

    private func projectChanged(from old: Project) {
        guard project != old, loadError == nil else { return }
        state.update(project: project)
        if old.cuts != project.cuts || old.trimStart != project.trimStart || old.trimEnd != project.trimEnd
            || old.style.captionsBurnIn != project.style.captionsBurnIn {
            refreshCaptions()
        }
        scheduleSave()
        let needsRebuild = old.style.aspect != project.style.aspect
            || old.trimStart != project.trimStart
            || old.trimEnd != project.trimEnd
            || old.cuts != project.cuts
            || old.speeds != project.speeds
        if needsRebuild {
            scheduleRebuild(delay: 0.2)
        } else {
            refreshFrame()
        }
    }

    /// A paused player keeps showing the frame it already drew. Handing it a
    /// copy of its video composition makes it draw the current frame again
    /// with the new settings.
    private func refreshFrame() {
        guard player.rate == 0, let item = player.currentItem, let composition = item.videoComposition else { return }
        item.videoComposition = composition.mutableCopy() as? AVVideoComposition
    }

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 500_000_000)
            guard !Task.isCancelled else { return }
            self?.saveNow()
        }
    }

    private func saveNow() {
        do {
            // The library may have moved this recording to another folder while the editor was open.
            if let onDisk = try? ProjectStore.load(folder), onDisk.folder != project.folder {
                project.folder = onDisk.folder
            }
            try ProjectStore.save(project, to: folder)
            AppModel.shared.reload()
        } catch {
            message = "Could not save your changes. \(error.localizedDescription)"
        }
    }

    private func scheduleRebuild(delay: Double) {
        rebuildTask?.cancel()
        rebuildTask = Task { [weak self] in
            if delay > 0 { try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000)) }
            guard !Task.isCancelled else { return }
            await self?.rebuild()
        }
    }

    private func rebuild() async {
        let snapshot = project
        let wasPlaying = player.rate != 0
        let keep = playhead.time
        do {
            let size = snapshot.outputSize(shortSide: 1080)
            let built = try await CompositionBuilder.build(project: snapshot, folder: folder, state: state,
                                                           renderSize: size, fps: 30)
            guard !Task.isCancelled, !closed else { return }
            let item = AVPlayerItem(asset: built.composition)
            item.videoComposition = built.videoComposition
            player.replaceCurrentItem(with: item)
            seek(to: keep)
            if wasPlaying { player.play() }
        } catch {
            guard !Task.isCancelled else { return }
            message = "Could not prepare the preview. \(error.localizedDescription)"
        }
    }

    // MARK: Playback

    func togglePlay() {
        guard player.currentItem != nil else { return }
        if player.rate != 0 {
            player.pause()
            playhead.playing = false
        } else {
            if project.playTime(atSource: playhead.time) >= project.playDuration - 0.05 { seek(to: project.trimStart) }
            player.play()
            playhead.playing = true
        }
    }

    /// `time` is on the screen recording's clock; it is clamped to the trimmed part.
    func seek(to time: Double) {
        // A time inside a cut lands on the first frame after it.
        let play = min(project.playTime(atSource: time), project.playDuration)
        playhead.time = project.sourceTime(atPlay: play)
        player.seek(to: CMTime(seconds: play, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    // MARK: Trim

    static let minimumClip = 0.5

    func setTrimStart(_ value: Double) {
        let limit = max(0, project.effectiveTrimEnd - Self.minimumClip)
        project.trimStart = min(max(0, value), limit)
    }

    func setTrimEnd(_ value: Double) {
        let floor = min(project.duration, project.trimStart + Self.minimumClip)
        let clamped = min(max(value, floor), project.duration)
        project.trimEnd = clamped >= project.duration - 0.01 ? nil : clamped
    }

    // MARK: Zooms

    static let minimumZoom = 0.4

    func addZoom() {
        let duration = project.duration
        guard duration > Self.minimumZoom else { return }
        var start = min(max(0, playhead.time), duration - Self.minimumZoom)
        // Never start inside an existing zoom: begin where that one ends.
        if let inside = project.zooms.first(where: { $0.start <= start && start < $0.end }) {
            start = min(inside.end, duration - Self.minimumZoom)
        }
        var end = min(start + 3, duration)
        if let next = project.zooms.filter({ $0.start > start }).map(\.start).min() { end = min(end, next) }
        guard end - start >= Self.minimumZoom else {
            message = "There is no room for another zoom here. Move the playhead to a gap first."
            return
        }
        var zoom = ZoomSegment(start: start, end: end, followCursor: cursor != nil)
        if let point = cursor?.position(at: start) {
            zoom.centerX = min(1, max(0, point.x))
            zoom.centerY = min(1, max(0, point.y))
        }
        project.zooms = (project.zooms + [zoom]).sorted { $0.start < $1.start }
        selectedZoom = zoom.id
    }

    /// Rebuilds the automatic zooms from clicks. Zooms you made or edited are kept.
    func autoZoom() {
        guard let cursor else { return }
        let manual = project.zooms.filter { !$0.auto }
        let fresh = cursor.autoZooms(duration: project.duration).filter { candidate in
            !manual.contains { $0.start < candidate.end && candidate.start < $0.end }
        }
        project.zooms = (manual + fresh).sorted { $0.start < $1.start }
        if let selectedZoom, !project.zooms.contains(where: { $0.id == selectedZoom }) { self.selectedZoom = nil }
        if fresh.isEmpty && manual.isEmpty {
            message = "No clicks were recorded, so there is nothing to zoom in on. Use Add zoom instead."
        }
    }

    func updateZoom(_ id: UUID, _ change: (inout ZoomSegment) -> Void) {
        guard let index = project.zooms.firstIndex(where: { $0.id == id }) else { return }
        var zoom = project.zooms[index]
        change(&zoom)
        zoom.auto = false
        guard zoom != project.zooms[index] else { return }
        var zooms = project.zooms
        zooms[index] = zoom
        project.zooms = zooms
    }

    /// Removes whichever zoom or loupe is selected. False when nothing is.
    func deleteSelectedSegment() -> Bool {
        if let id = selectedZoom {
            deleteZoom(id)
            return true
        }
        if let id = selectedLoupe {
            deleteLoupe(id)
            return true
        }
        return false
    }

    func deleteZoom(_ id: UUID) {
        project.zooms.removeAll { $0.id == id }
        if selectedZoom == id { selectedZoom = nil }
    }

    /// How far a zoom may move or stretch without running into its neighbours.
    func zoomBounds(_ id: UUID) -> ClosedRange<Double> {
        let others = project.zooms.filter { $0.id != id }
        guard let zoom = project.zooms.first(where: { $0.id == id }) else { return 0...project.duration }
        let lower = others.filter { $0.end <= zoom.start + 0.001 }.map(\.end).max() ?? 0
        let upper = others.filter { $0.start >= zoom.end - 0.001 }.map(\.start).min() ?? project.duration
        return lower...max(lower, upper)
    }

    // MARK: Loupes

    func addLoupe() {
        let duration = project.duration
        guard cursor != nil else {
            message = "A loupe follows the pointer, and this recording has no pointer track."
            return
        }
        guard duration > Self.minimumZoom else { return }
        var start = min(max(0, playhead.time), duration - Self.minimumZoom)
        // Never start inside an existing loupe: begin where that one ends.
        if let inside = project.loupes.first(where: { $0.start <= start && start < $0.end }) {
            start = min(inside.end, duration - Self.minimumZoom)
        }
        var end = min(start + 3, duration)
        if let next = project.loupes.filter({ $0.start > start }).map(\.start).min() { end = min(end, next) }
        guard end - start >= Self.minimumZoom else {
            message = "There is no room for another loupe here. Move the playhead to a gap first."
            return
        }
        let loupe = LoupeSegment(start: start, end: end)
        project.loupes = (project.loupes + [loupe]).sorted { $0.start < $1.start }
        selectedLoupe = loupe.id
    }

    func updateLoupe(_ id: UUID, _ change: (inout LoupeSegment) -> Void) {
        guard let index = project.loupes.firstIndex(where: { $0.id == id }) else { return }
        var loupe = project.loupes[index]
        change(&loupe)
        guard loupe != project.loupes[index] else { return }
        var loupes = project.loupes
        loupes[index] = loupe
        project.loupes = loupes
    }

    func deleteLoupe(_ id: UUID) {
        project.loupes.removeAll { $0.id == id }
        if selectedLoupe == id { selectedLoupe = nil }
    }

    /// How far a loupe may move or stretch without running into its neighbours.
    func loupeBounds(_ id: UUID) -> ClosedRange<Double> {
        let others = project.loupes.filter { $0.id != id }
        guard let loupe = project.loupes.first(where: { $0.id == id }) else { return 0...project.duration }
        let lower = others.filter { $0.end <= loupe.start + 0.001 }.map(\.end).max() ?? 0
        let upper = others.filter { $0.start >= loupe.end - 0.001 }.map(\.start).min() ?? project.duration
        return lower...max(lower, upper)
    }

    // MARK: Transcript

    /// Settings key: transcribe recordings on this Mac as soon as they open (on unless turned off).
    static let autoTranscribeKey = "spoolAutoTranscribe"
    static var autoTranscribeOn: Bool {
        UserDefaults.standard.object(forKey: autoTranscribeKey) as? Bool ?? true
    }

    /// Recordings already found to have no speech, so they aren't transcribed again on every open.
    private static let noSpeechKey = "spoolNoSpeechProjects"
    private static func noSpeech(_ id: UUID) -> Bool {
        (UserDefaults.standard.stringArray(forKey: noSpeechKey) ?? []).contains(id.uuidString)
    }
    private static func markNoSpeech(_ id: UUID) {
        var list = UserDefaults.standard.stringArray(forKey: noSpeechKey) ?? []
        list.append(id.uuidString)
        UserDefaults.standard.set(Array(list.suffix(500)), forKey: noSpeechKey)
    }

    /// True when a recording has sound but no transcript yet, and automatic transcripts are on.
    var needsAutoTranscript: Bool {
        Self.autoTranscribeOn && transcript == nil && (project.micAudio != nil || project.systemAudio != nil)
            && !Self.noSpeech(project.id)
    }

    /// Starts transcribing in the background when a recording opens without a transcript, so
    /// share pages always get one (and with it search, tags and topics).
    func autoTranscribeIfNeeded() {
        guard !closed, !isBusy, needsAutoTranscript else { return }
        transcribe(automatic: true)
    }

    func transcribe(automatic: Bool = false) {
        guard !isBusy else { return }
        let snapshot = project
        let token = CancelToken()
        cancelToken = token
        if !automatic { player.pause() }
        job = EditorJob(label: automatic ? "Making the transcript on this Mac" : "Transcribing on this Mac", progress: 0)
        jobTask = Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await Transcriber.transcribe(
                    project: snapshot, folder: self.folder, cancel: token,
                    stage: { [weak self] label in
                        Task { @MainActor in
                            guard let self, self.job != nil else { return }
                            self.job = EditorJob(label: label, progress: 0)
                        }
                    },
                    progress: self.progressHandler(from: 0, to: 1))
                self.job = nil
                guard !result.words.isEmpty else {
                    Self.markNoSpeech(snapshot.id)
                    if !automatic { self.message = "No speech was found in this recording." }
                    return
                }
                try ProjectStore.saveTranscript(result, to: self.folder)
                self.transcript = result
                self.wordSelection = nil
                self.project.transcriptFile = ProjectStore.transcriptFile
                // A link shared before the transcript existed gets it now, without uploading the video again.
                if self.project.share != nil, ShareSettings.isConfigured { self.updateLinkDetails() }
            } catch {
                self.job = nil
                if case TranscribeError.cancelled = error { return }
                if !Self.isCancellation(error) { self.message = error.localizedDescription }
            }
        }
    }

    /// A word counts as cut when its middle is inside a cut.
    func isWordCut(_ index: Int) -> Bool {
        guard let word = transcript?.words[index] else { return false }
        return project.isCut(word.middle)
    }

    func selectWord(_ index: Int, extend: Bool) {
        guard let words = transcript?.words, words.indices.contains(index) else { return }
        if extend, let anchor = selectionAnchor {
            wordSelection = min(anchor, index)...max(anchor, index)
        } else {
            selectionAnchor = index
            wordSelection = index...index
            seek(to: words[index].start)
        }
    }

    func clearWordSelection() {
        wordSelection = nil
        selectionAnchor = nil
    }

    /// Applies a change to the cuts unless it would leave almost nothing.
    private func changeCuts(_ change: (inout Project) -> Void) {
        var next = project
        change(&next)
        guard next.cuts != project.cuts else { return }
        guard next.playDuration >= Self.minimumClip else {
            message = "That would cut the whole video. Keep at least half a second."
            return
        }
        let keep = playhead.time
        project = next
        seek(to: keep)
    }

    func cutSelectedWords() {
        guard let range = wordSelection, let span = transcript?.span(first: range.lowerBound, last: range.upperBound) else { return }
        changeCuts { $0.addCut(start: span.start, end: span.end) }
        clearWordSelection()
    }

    func restoreSelectedWords() {
        guard let range = wordSelection, let words = transcript?.words else { return }
        // Put back everything from the first word to the last, including any
        // pause between them that was cut.
        let first = words[range.lowerBound]
        let last = words[range.upperBound]
        let start = range.lowerBound > 0 ? min(first.start, words[range.lowerBound - 1].end) : 0
        let end = range.upperBound + 1 < words.count ? max(last.end, words[range.upperBound + 1].start) : project.duration
        changeCuts { $0.removeCut(start: min(start, first.start - 0.12), end: max(end, last.end + 0.12)) }
        clearWordSelection()
    }

    var selectionIsAllCut: Bool {
        guard let range = wordSelection else { return false }
        return range.allSatisfy { isWordCut($0) }
    }

    /// Cuts every pause of a second or more, leaving a short breath either side.
    func removePauses() {
        guard !isBusy else { return }
        let snapshot = project
        Task { [weak self] in
            guard let self else { return }
            do {
                let quiet = try await SilenceDetector.silences(project: snapshot, folder: self.folder)
                let margin = 0.25
                let trimmed = quiet.map { Cut(start: $0.start + margin, end: $0.end - margin) }
                    .filter { $0.end - $0.start >= 0.3 }
                guard !trimmed.isEmpty else {
                    self.message = "No pauses of a second or more were found."
                    return
                }
                self.changeCuts { project in
                    for cut in trimmed { project.addCut(start: cut.start, end: cut.end) }
                }
            } catch {
                self.message = error.localizedDescription
            }
        }
    }

    var fillerCount: Int {
        guard let words = transcript?.words else { return 0 }
        return words.indices.filter { Transcript.fillers.contains(words[$0].bare) && !isWordCut($0) }.count
    }

    func removeFillers() {
        guard let transcript else { return }
        changeCuts { project in
            for (index, word) in transcript.words.enumerated() where Transcript.fillers.contains(word.bare) {
                if let span = transcript.span(first: index, last: index) { project.addCut(start: span.start, end: span.end) }
            }
        }
    }

    func restoreAllCuts() {
        changeCuts { $0.cuts = [] }
        clearWordSelection()
    }

    // MARK: Camera layouts

    /// Uses `layout` for the four seconds after the playhead.
    func addLayout(_ layout: CameraLayout) {
        let start = playhead.time
        let end = min(project.effectiveTrimEnd, start + 4)
        guard end - start >= 1 else {
            message = "There is no room for a layout change here. Move the playhead earlier."
            return
        }
        project.addLayout(start: start, end: end, layout: layout)
    }

    func updateLayout(_ id: UUID, _ change: (inout LayoutSegment) -> Void) {
        guard let index = project.layouts.firstIndex(where: { $0.id == id }) else { return }
        var segment = project.layouts[index]
        change(&segment)
        // Stay clear of the neighbours and keep at least a second.
        let others = project.layouts.filter { $0.id != id }
        let lower = others.filter { $0.end <= project.layouts[index].start + 0.001 }.map(\.end).max() ?? 0
        let upper = others.filter { $0.start >= project.layouts[index].end - 0.001 }.map(\.start).min() ?? project.duration
        segment.start = max(lower, min(segment.start, segment.end - 1))
        segment.end = min(upper, max(segment.end, segment.start + 1))
        project.layouts[index] = segment
    }

    func deleteLayout(_ id: UUID) {
        project.layouts.removeAll { $0.id == id }
    }

    // MARK: Speed-ups

    /// Finds stretches of four seconds or more with no speech and plays them at 3×.
    /// Ones you set yourself are kept.
    func speedUpQuietStretches() {
        guard !isBusy else { return }
        let snapshot = project
        Task { [weak self] in
            guard let self else { return }
            do {
                let quiet = try await SilenceDetector.silences(project: snapshot, folder: self.folder, minimum: 4)
                let found = Self.quietRanges(quiet, in: snapshot)
                guard !found.isEmpty else {
                    self.message = "No quiet stretches of four seconds or more were found."
                    return
                }
                var next = self.project
                for range in found { next.addSpeed(start: range.start, end: range.end, rate: 3) }
                let keep = self.playhead.time
                self.project = next
                self.seek(to: keep)
            } catch {
                self.message = error.localizedDescription
            }
        }
    }

    /// Silences trimmed by 0.4 s at each end, keeping ones still 2.5 s long that
    /// no existing speed-up overlaps and no cut already covers. Kept apart from
    /// the Task above so the compiler type-checks it quickly.
    private static func quietRanges(_ quiet: [Cut], in project: Project) -> [Cut] {
        var found: [Cut] = []
        for silence in quiet {
            let range = Cut(start: silence.start + 0.4, end: silence.end - 0.4)
            guard range.end - range.start >= 2.5 else { continue }
            let sped = project.speeds.contains { (s: SpeedRange) -> Bool in s.start < range.end && range.start < s.end }
            let cut = project.cuts.contains { (c: Cut) -> Bool in c.start <= range.start && c.end >= range.end }
            if !sped && !cut { found.append(range) }
        }
        return found
    }

    /// Speeds up the five seconds after the playhead.
    func addSpeedAtPlayhead() {
        let start = playhead.time
        let end = min(project.effectiveTrimEnd, start + 5)
        guard end - start >= 1 else { return }
        var next = project
        next.addSpeed(start: start, end: end, rate: 3)
        project = next
        seek(to: start)
    }

    func updateSpeed(_ id: UUID, _ change: (inout SpeedRange) -> Void) {
        guard let index = project.speeds.firstIndex(where: { $0.id == id }) else { return }
        var range = project.speeds[index]
        change(&range)
        // Stay clear of the neighbours, as layouts do, so one stretch never plays two speeds.
        let others = project.speeds.filter { $0.id != id }
        let lower = others.filter { $0.end <= project.speeds[index].start + 0.001 }.map(\.end).max() ?? 0
        let upper = others.filter { $0.start >= project.speeds[index].end - 0.001 }.map(\.start).min() ?? project.duration
        range.start = max(lower, min(range.start, range.end - 0.5))
        range.end = min(upper, max(range.end, range.start + 0.5))
        let keep = playhead.time
        project.speeds[index] = range
        seek(to: keep)
    }

    func deleteSpeed(_ id: UUID) {
        let keep = playhead.time
        project.speeds.removeAll { $0.id == id }
        seek(to: keep)
    }

    // MARK: Captions and chapters

    /// Caption lines for the video as it is now cut.
    var captionCues: [CaptionCue] {
        guard let transcript else { return [] }
        return Captions.cues(transcript: transcript, project: project)
    }

    private func refreshCaptions() {
        state.captions = project.style.captionsBurnIn ? captionCues : []
    }

    func exportCaptions() {
        let cues = captionCues
        guard !cues.isEmpty else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.init(filenameExtension: "srt") ?? .plainText]
        panel.nameFieldStringValue = Self.fileName(project.title) + ".srt"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try Captions.file(cues, project: project, srt: true).write(to: url, atomically: true, encoding: .utf8)
        } catch {
            message = "Could not save the captions. \(error.localizedDescription)"
        }
    }

    func suggestChapters() {
        guard let transcript, !suggestingChapters else { return }
        let snapshot = project
        suggestingChapters = true
        Task { [weak self] in
            let found = await Chapters.suggest(transcript: transcript, project: snapshot)
            guard let self else { return }
            self.suggestingChapters = false
            if found.isEmpty {
                self.message = "This recording is too short to split into chapters. Add them yourself with Add chapter."
            } else {
                self.project.chapters = found
            }
        }
    }

    func addChapter() {
        let t = playhead.time
        guard !project.chapters.contains(where: { abs($0.time - t) < 1 }) else { return }
        project.chapters = (project.chapters + [Chapter(time: t, title: "New chapter")]).sorted { $0.time < $1.time }
    }

    func deleteChapter(_ id: UUID) {
        project.chapters.removeAll { $0.id == id }
    }

    /// What the share page gets besides the video itself.
    /// The button's link was refused; captions and chapters went through.
    private struct ButtonError: LocalizedError {
        let underlying: Error
        var errorDescription: String? {
            "The button under the video wasn't saved. Check its link is a web address. (\(underlying.localizedDescription))"
        }
    }

    private func sendExtras(_ client: ShareClient, id: String, project: Project, transcript: Transcript?) async throws {
        var captions: [[Any]]?
        // Always sent when there is a transcript: the dashboard shows it next to the video.
        if let transcript {
            captions = Captions.playCues(Captions.cues(transcript: transcript, project: project), project: project)
        }
        let hidden = !project.shareCaptions || project.style.captionsBurnIn
        let label = project.ctaLabel.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = ShareClient.webAddress(project.ctaURL)
        try await client.setExtras(id: id, captions: captions, captionsHidden: hidden,
                                   chapters: Chapters.playChapters(project.chapters, project: project))
        do {
            try await client.setButton(id: id, label: label, url: url)
        } catch {
            throw ButtonError(underlying: error)
        }
    }

    /// Settings key: suggest tags on this Mac after sharing (on unless turned off).
    static let suggestTagsKey = "spoolSuggestTags"

    static var suggestTagsOn: Bool {
        UserDefaults.standard.object(forKey: suggestTagsKey) as? Bool ?? true
    }

    /// After a new share: let Apple's on-device model suggest tagged moments from the transcript,
    /// using the site's tags, and send them as suggestions for the owner to review on the dashboard.
    /// Runs in the background and never interrupts; skipped when the site tags videos itself.
    static func suggestTags(client: ShareClient, id: String, project: Project, transcript: Transcript) {
        guard suggestTagsOn, TagSuggest.isAvailable else { return }
        let rows = Captions.playCues(Captions.cues(transcript: transcript, project: project), project: project)
        let cues: [(start: Double, end: Double, text: String)] = rows.compactMap { row in
            guard row.count >= 3, let a = row[0] as? Double, let b = row[1] as? Double, let t = row[2] as? String else { return nil }
            return (a, b, t)
        }
        guard !cues.isEmpty else { return }
        Task.detached(priority: .utility) {
            guard let site = try? await client.tags(), !site.serverTagging else { return }
            let moments = site.tags.isEmpty ? [] : await TagSuggest.suggest(cues: cues, tags: site.tags)
            let topics = await TagSuggest.topics(cues: cues, existing: site.tags)
            guard !moments.isEmpty || !topics.isEmpty else { return }
            _ = try? await client.sendSuggestions(id: id, moments: moments, topics: topics)
        }
    }

    /// Pushes captions, chapters and the button to a link that is already shared,
    /// without uploading the video again.
    func updateLinkDetails() {
        guard let share = project.share, !isBusy else { return }
        let snapshot = project
        let words = transcript
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.sendExtras(try ShareClient(), id: share.id, project: snapshot, transcript: words)
                self.linkUpdated = true
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                self.linkUpdated = false
            } catch {
                self.message = "Could not update the link. \(error.localizedDescription)"
            }
        }
    }

    // MARK: Export and share

    func cancelJob() {
        cancelToken?.cancel()
        jobTask?.cancel()
    }

    private func progressHandler(from: Double, to: Double) -> @Sendable (Double) -> Void {
        { [weak self] value in
            Task { @MainActor in
                guard let self, self.job != nil else { return }
                self.job?.progress = from + (to - from) * min(max(value, 0), 1)
            }
        }
    }

    private static func isCancellation(_ error: Error) -> Bool {
        if error is CancellationError { return true }
        if case ExportError.cancelled = error { return true }
        if let url = error as? URLError, url.code == .cancelled { return true }
        return false
    }

    func exportFile() {
        guard !isBusy else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.mpeg4Movie]
        panel.nameFieldStringValue = Self.fileName(project.title) + ".mp4"
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let output = panel.url else { return }
        player.pause()
        let snapshot = project
        let preset = preset
        let token = CancelToken()
        cancelToken = token
        job = EditorJob(label: "Exporting", progress: 0)
        jobTask = Task { [weak self] in
            guard let self else { return }
            do {
                let result = try await Exporter.export(project: snapshot, folder: self.folder, to: output,
                                                       preset: preset, cancel: token,
                                                       progress: self.progressHandler(from: 0, to: 1))
                self.job = nil
                NSWorkspace.shared.activateFileViewerSelecting([result.url])
            } catch {
                self.job = nil
                try? FileManager.default.removeItem(at: output)
                if !Self.isCancellation(error) { self.message = error.localizedDescription }
            }
        }
    }

    func share() {
        guard !isBusy else { return }
        guard ShareSettings.isConfigured else {
            needsShareSetup = true
            return
        }
        let client: ShareClient
        do {
            client = try ShareClient()
        } catch {
            message = error.localizedDescription
            return
        }
        player.pause()
        let snapshot = project
        let words = transcript
        let preset = preset
        let token = CancelToken()
        cancelToken = token
        let work = FileManager.default.temporaryDirectory.appendingPathComponent("spool-share-\(UUID().uuidString)")
        let video = work.appendingPathComponent("video.mp4")
        let poster = work.appendingPathComponent("poster.jpg")
        job = EditorJob(label: "Making the video", progress: 0)
        jobTask = Task { [weak self] in
            guard let self else { return }
            var createdID: String?
            defer { try? FileManager.default.removeItem(at: work) }
            do {
                let result = try await Exporter.export(project: snapshot, folder: self.folder, to: video,
                                                       preset: preset, cancel: token,
                                                       progress: self.progressHandler(from: 0, to: 0.6))
                try Task.checkCancellation()
                let hasPoster = await Poster.write(from: video, to: poster)
                self.job = EditorJob(label: "Uploading \(formatBytes(result.sizeBytes))", progress: 0.6)
                let created = try await client.create(title: snapshot.title, duration: result.duration,
                                                      width: result.width, height: result.height,
                                                      sizeBytes: result.sizeBytes, hasPoster: hasPoster,
                                                      folder: (try? ProjectStore.load(self.folder))?.folder)
                createdID = created.id
                try await client.upload(file: video, contentType: "video/mp4", to: created.upload,
                                        progress: self.progressHandler(from: 0.6, to: 0.98))
                if hasPoster, let target = created.posterUpload {
                    try await client.upload(file: poster, contentType: "image/jpeg", to: target) { _ in }
                }
                try await client.complete(id: created.id)
                createdID = nil
                // The link works without these; a failure here must not lose the upload, but say so.
                var extrasProblem: String?
                do {
                    try await self.sendExtras(client, id: created.id, project: snapshot, transcript: words)
                } catch let error as ButtonError {
                    extrasProblem = error.localizedDescription
                } catch {
                    extrasProblem = "The link works, but captions, chapters and the button weren't saved. Press \"Update the shared link\" to try again. (\(error.localizedDescription))"
                }
                self.job = nil
                self.project.share = ShareInfo(id: created.id, url: created.shareUrl, uploadedAt: Date(),
                                               sizeBytes: result.sizeBytes)
                self.copyLink()
                if let extrasProblem { self.message = extrasProblem }
                if extrasProblem == nil, let words {
                    Self.suggestTags(client: client, id: created.id, project: snapshot, transcript: words)
                }
            } catch {
                self.job = nil
                // Do not leave a half-uploaded video behind on the share site.
                if let createdID { try? await client.delete(id: createdID) }
                if !Self.isCancellation(error) { self.message = error.localizedDescription }
            }
        }
    }

    func copyLink() {
        guard let share = project.share else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(share.url, forType: .string)
        copied = true
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            self?.copied = false
        }
    }

    /// Sets the password people need to watch the shared video. nil or empty removes it.
    func setLinkPassword(_ password: String?) async -> Bool {
        guard let share = project.share else { return false }
        let value = (password ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            var settings = LinkSettings()
            settings.password = value
            try await ShareClient().update(id: share.id, settings: settings)
            project.share?.hasPassword = !value.isEmpty
            return true
        } catch {
            message = "Could not change the password. \(error.localizedDescription)"
            return false
        }
    }

    func openInsights() {
        guard let share = project.share else { return }
        if let client = try? ShareClient() {
            NSWorkspace.shared.open(client.dashboardURL(id: share.id))
        } else if let url = URL(string: share.url) {
            NSWorkspace.shared.open(url)
        }
    }

    private static func fileName(_ title: String) -> String {
        let cleaned = title.components(separatedBy: CharacterSet(charactersIn: "/:\\?%*|\"<>")).joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "Recording" : cleaned
    }
}

extension EditorModel {
    /// Fetch the share site's brand so "Your brand" can be offered as a background. Keeps the last
    /// known brand when the site can't be reached.
    func refreshBrand() async {
        guard ShareSettings.isConfigured, let client = try? ShareClient() else { return }
        do {
            let brand = try await client.brand()
            SiteBrand.cache(brand)
            brandBackground = brand.preset
        } catch ShareError.http(let code, _) where code == 404 {
            // An older share site without brand settings.
            SiteBrand.cache(nil)
            brandBackground = nil
        } catch {}
    }

    func useBrandBackground(_ preset: BackgroundPreset) {
        project.style.customBackground = CustomBackground(name: preset.name, base: preset.base, blobs: preset.blobs)
        project.style.backgroundID = BackgroundPreset.brandID
    }
}
