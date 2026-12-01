import SwiftUI
import AppKit
@preconcurrency import AVFoundation
import UniformTypeIdentifiers
import SpoolCore

/// Which recordings the library shows.
enum LibraryFilter: Hashable {
    case all
    case unfiled
    case folder(String)
    /// Everything on the share site, from every connected Mac.
    case shared

    /// New recordings and imports land in the folder being looked at.
    var folderForNew: String? {
        if case .folder(let name) = self { return name }
        return nil
    }
}

struct LibraryItem: Identifiable, Equatable {
    var id: URL { url }
    let url: URL
    let project: Project
}

/// App-wide state: the library and the recording that is in progress, if any.
@MainActor
final class AppModel: ObservableObject {
    static let shared = AppModel()

    @Published var items: [LibraryItem] = []
    @Published var showSetup = false
    @Published var showPermissions = false
    @Published var alert: String?

    /// Set by the library window so non-view code can open editor windows.
    var openEditor: ((URL) -> Void)?
    /// Set by the library window so it can be reopened after being closed.
    var openLibrary: (() -> Void)?

    /// Puts the library window in front of every other app, reopening or
    /// un-minimising it if needed. Its sheets (New recording, permissions)
    /// are invisible otherwise.
    func bringLibraryForward() {
        NSApp.activate()
        let library = NSApp.windows.first { $0.identifier?.rawValue.hasPrefix("library") == true }
            ?? NSApp.windows.first { $0.title == "Spool" && !($0 is NSPanel) }
        if let window = library,
           window.isVisible || window.isMiniaturized {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
            window.orderFrontRegardless()
        } else {
            openLibrary?()
        }
    }

    /// From the floating bar: show the library, then the New recording sheet
    /// once the window is up.
    func newRecordingFromBar() {
        bringLibraryForward()
        Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            newRecording()
        }
    }

    private var session: RecordingSession?
    private var hudModel: HUDModel?
    private let hud = RecordingHUD()
    private var hiddenWindows: [NSWindow] = []
    private var preview: CameraPreview?
    private let recordButton = RecordButtonPanel()

    var isRecording: Bool {
        guard let state = session?.state else { return false }
        return state == .recording || state == .paused
    }

    /// Counting down or starting up: a recording is under way but not yet running.
    var isStarting: Bool { hudModel != nil && !isRecording }

    /// Shows or hides the floating Record bar to match the setting.
    func updateRecordButton() {
        recordButton.update(recording: hudModel != nil)
    }

    /// Opens the recording sheet, or the permissions walkthrough if macOS
    /// has not allowed screen recording yet.
    func newRecording() {
        if ScreenAccess.granted {
            showSetup = true
        } else {
            showPermissions = true
        }
    }

    func reload() {
        items = ProjectStore.list().map { LibraryItem(url: $0.url, project: $0.project) }
        var names = ProjectStore.savedFolders()
        for item in items { if let f = item.project.folder, !names.contains(f) { names.append(f) } }
        folders = names.sorted { $0.localizedStandardCompare($1) == .orderedAscending }
        if case .folder(let name) = filter, !folders.contains(name) { filter = .all }
    }

    // MARK: Shared links

    @Published var sharedVideos: [RemoteVideo] = []
    @Published var sharedLoading = false
    @Published var sharedError: String?
    private var sharedLoadedAt: Date?

    /// Fetches the list from the share site. Skipped if it was loaded in the last 20 seconds, unless forced.
    func loadShared(force: Bool = false) {
        guard ShareSettings.isConfigured, !sharedLoading else { return }
        if !force, let at = sharedLoadedAt, Date().timeIntervalSince(at) < 20 { return }
        sharedLoading = true
        Task {
            defer { sharedLoading = false }
            do {
                sharedVideos = try await ShareClient().list().filter { $0.linkStatus != "processing" }
                sharedError = nil
                sharedLoadedAt = Date()
            } catch {
                sharedError = error.localizedDescription
            }
        }
    }

    /// The recording on this Mac that a shared video came from, if it was made here.
    func localItem(for video: RemoteVideo) -> LibraryItem? {
        items.first { $0.project.share?.id == video.id }
    }

    // MARK: Folders

    @Published var folders: [String] = []
    @Published var filter: LibraryFilter = .all

    var visibleItems: [LibraryItem] {
        switch filter {
        case .all, .shared: return items
        case .unfiled: return items.filter { $0.project.folder == nil }
        case .folder(let name): return items.filter { $0.project.folder == name }
        }
    }

    func count(in filter: LibraryFilter) -> Int {
        switch filter {
        case .shared: return sharedVideos.count
        case .all: return items.count
        case .unfiled: return items.filter { $0.project.folder == nil }.count
        case .folder(let name): return items.filter { $0.project.folder == name }.count
        }
    }

    /// Makes a folder (or finds the one with that name) and returns its name.
    @discardableResult
    func createFolder(_ raw: String) -> String? {
        guard let name = ProjectStore.cleanFolderName(raw) else { return nil }
        var saved = ProjectStore.savedFolders()
        if !saved.contains(name) { saved.append(name); ProjectStore.saveFolders(saved) }
        reload()
        return name
    }

    func renameFolder(_ old: String, to raw: String) {
        guard let name = ProjectStore.cleanFolderName(raw), name != old else { return }
        ProjectStore.saveFolders(ProjectStore.savedFolders().map { $0 == old ? name : $0 }
            .reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } })
        for item in items where item.project.folder == old { move(item, to: name, reloading: false) }
        if filter == .folder(old) { filter = .folder(name) }
        reload()
    }

    /// Removes the folder. Its recordings stay, outside any folder.
    func deleteFolder(_ name: String) {
        ProjectStore.saveFolders(ProjectStore.savedFolders().filter { $0 != name })
        for item in items where item.project.folder == name { move(item, to: nil, reloading: false) }
        reload()
    }

    func move(_ item: LibraryItem, to folder: String?, reloading: Bool = true) {
        do {
            let project = try ProjectStore.setFolder(folder, for: item.url)
            if let share = project.share {
                Task { try? await ShareClient().setFolder(id: share.id, folder: project.folder) }
            }
        } catch {
            alert = "Could not move it. \(error.localizedDescription)"
        }
        if reloading { reload() }
    }

    // MARK: Recording

    func begin(options: RecordingOptions, preview: CameraPreview?) {
        guard session == nil, hudModel == nil else { return }
        var options = options
        options.folder = filter.folderForNew
        showSetup = false
        self.preview = preview
        preview?.recorder.startPreview()

        let model = HUDModel()
        model.onStop = { [weak self] in Task { await self?.stopRecording() } }
        model.onDiscard = { [weak self] in Task { await self?.discardRecording() } }
        model.onPause = { [weak self] in self?.session?.togglePause() }
        hudModel = model
        updateRecordButton()

        // Give the sheet a moment to close before windows disappear.
        Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            hideWindows()
            hud.show(model: model, camera: preview?.recorder.session)
            // The chime rings on "1" and capture waits until it has faded,
            // so the microphone doesn't pick it up.
            var chimeAt: Date?
            for n in [3, 2, 1] {
                model.countdown = n
                if n == 1, StartSound.enabled {
                    StartSound.play()
                    chimeAt = Date()
                }
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                if model.cancelled { return }
            }
            if let chimeAt {
                let wait = StartSound.quietAfter - Date().timeIntervalSince(chimeAt)
                if wait > 0 { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)) }
                if model.cancelled { return }
            }
            model.countdown = nil
            do {
                let session = try RecordingSession(options: options, preview: preview)
                session.onInterrupted = { [weak self] in Task { await self?.stopRecording() } }
                self.session = session
                try await session.start()
                model.session = session
            } catch {
                if let session = self.session {
                    await session.discard()
                } else {
                    // The session never got as far as owning the camera; switch it off here.
                    preview?.recorder.shutdown()
                }
                finishHUD()
                alert = error.localizedDescription
            }
        }
    }

    func stopFromHotKey() {
        guard isRecording else { return }
        Task { await stopRecording() }
    }

    func stopRecording() async {
        guard let session, isRecording else { return }
        hudModel?.saving = true
        do {
            let folder = try await session.stop()
            finishHUD()
            reload()
            openEditor?(folder)
        } catch {
            finishHUD()
            alert = error.localizedDescription
        }
    }

    func discardRecording() async {
        hudModel?.cancelled = true
        if let session { await session.discard() } else { preview?.recorder.shutdown() }
        finishHUD()
    }

    private func finishHUD() {
        hud.close()
        hudModel = nil
        session = nil
        preview = nil
        restoreWindows()
        updateRecordButton()
    }

    private func hideWindows() {
        hiddenWindows = NSApp.windows.filter { $0.isVisible && !($0 is NSPanel) }
        hiddenWindows.forEach { $0.orderOut(nil) }
    }

    private func restoreWindows() {
        hiddenWindows.forEach { $0.makeKeyAndOrderFront(nil) }
        hiddenWindows = []
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: Library actions

    /// Turns any video file (QuickTime, Screen Studio, a phone clip) into a project.
    func importVideo() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.movie, .mpeg4Movie, .quickTimeMovie]
        panel.allowsMultipleSelection = false
        panel.message = "Choose a video to style and share"
        guard panel.runModal() == .OK, let source = panel.url else { return }
        Task {
            do {
                let title = source.deletingPathExtension().lastPathComponent
                let folder = try ProjectStore.createFolder(title: title)
                let name = "screen." + (source.pathExtension.isEmpty ? "mov" : source.pathExtension.lowercased())
                try FileManager.default.copyItem(at: source, to: folder.appendingPathComponent(name))
                let asset = AVURLAsset(url: folder.appendingPathComponent(name))
                guard let track = try await asset.loadTracks(withMediaType: .video).first else {
                    try? ProjectStore.trash(folder)
                    alert = "That file has no video track."
                    return
                }
                let natural = try await track.load(.naturalSize)
                let transform = try await track.load(.preferredTransform)
                let size = natural.applying(transform)
                var project = Project(title: title)
                project.style = .savedDefault
                project.folder = filter.folderForNew
                project.duration = try await asset.load(.duration).seconds
                project.screen = MediaRef(file: name, width: Int(abs(size.width)), height: Int(abs(size.height)))
                try ProjectStore.save(project, to: folder)
                reload()
                openEditor?(folder)
            } catch {
                alert = "Could not import that video. \(error.localizedDescription)"
            }
        }
    }

    func trash(_ item: LibraryItem) {
        do {
            try ProjectStore.trash(item.url)
            reload()
        } catch {
            alert = "Could not move it to the Trash. \(error.localizedDescription)"
        }
    }
}

// MARK: - Thumbnails

@MainActor
enum Thumbnailer {
    /// A small finished-looking frame for the library. Cached next to the
    /// project and rebuilt whenever project.json is newer.
    static func thumbnail(for item: LibraryItem) async -> NSImage? {
        let fm = FileManager.default
        let thumb = item.url.appendingPathComponent("thumb.jpg")
        let projectFile = item.url.appendingPathComponent(ProjectStore.projectFile)
        let thumbDate = (try? fm.attributesOfItem(atPath: thumb.path)[.modificationDate]) as? Date
        let projectDate = (try? fm.attributesOfItem(atPath: projectFile.path)[.modificationDate]) as? Date
        if let thumbDate, let projectDate, thumbDate >= projectDate, let image = NSImage(contentsOf: thumb) {
            return image
        }
        let project = item.project
        let state = RenderState(project: project, cursor: nil)
        let size = project.outputSize(shortSide: 360)
        guard let built = try? await CompositionBuilder.build(project: project, folder: item.url, state: state,
                                                              renderSize: size, fps: 30) else { return nil }
        let gen = AVAssetImageGenerator(asset: built.composition)
        gen.videoComposition = built.videoComposition
        let at = CMTime(seconds: min(1.0, project.playDuration / 2), preferredTimescale: 600)
        guard let (cg, _) = try? await gen.image(at: at) else { return nil }
        let image = NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        if let dest = CGImageDestinationCreateWithURL(thumb as CFURL, UTType.jpeg.identifier as CFString, 1, nil) {
            CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
            CGImageDestinationFinalize(dest)
        }
        return image
    }
}
