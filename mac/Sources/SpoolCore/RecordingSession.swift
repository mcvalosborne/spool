import Foundation
@preconcurrency import AVFoundation
@preconcurrency import ScreenCaptureKit
import AppKit

public struct RecordingOptions: @unchecked Sendable {
    public var title: String
    public var target: CaptureTarget
    public var camera: AVCaptureDevice?
    /// nil = no microphone. Empty string = system default microphone.
    public var micDeviceID: String?
    public var systemAudio: Bool
    /// Library folder for the new recording.
    public var folder: String?
    /// Leave the system pointer out of the capture so Spool can draw its own.
    public var drawsPointer: Bool = RecordingPrefs.spoolDrawsPointer

    public init(title: String, target: CaptureTarget, camera: AVCaptureDevice?, micDeviceID: String?, systemAudio: Bool) {
        self.title = title
        self.target = target
        self.camera = camera
        self.micDeviceID = micDeviceID
        self.systemAudio = systemAudio
    }
}

public enum RecordingPrefs {
    private static let pointerKey = "spoolDrawsPointer"

    /// On by default: the pointer can then be made bigger, restyled and smoothed.
    /// The trade-off is that it is always an arrow (or dot or ring), never the text or hand cursor.
    public static var spoolDrawsPointer: Bool {
        get { UserDefaults.standard.object(forKey: pointerKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: pointerKey) }
    }
}

/// A camera that is already running (for the picture-in-picture preview shown
/// before and during recording), plus the clock it stamps frames with.
public struct CameraPreview: @unchecked Sendable {
    public let recorder: CameraRecorder
    public let clock: RecordingClock
    public let deviceID: String

    public init(device: AVCaptureDevice) throws {
        let clock = RecordingClock()
        self.clock = clock
        self.recorder = try CameraRecorder(device: device, clock: clock)
        self.deviceID = device.uniqueID
    }
}

/// One recording from start to finished project folder.
@MainActor
public final class RecordingSession: ObservableObject {
    public enum State: Equatable { case idle, recording, paused, finishing, finished, failed(String) }

    @Published public private(set) var state: State = .idle
    @Published public private(set) var elapsed: Double = 0

    public let options: RecordingOptions
    public let folder: URL
    public let camera: CameraRecorder?

    private let clock: RecordingClock
    private var screen: ScreenRecorder?
    private var cursor: CursorRecorder?
    private var startedAt: CMTime?
    private var ticker: Timer?
    /// Called if capture dies on its own (display unplugged, permission revoked).
    public var onInterrupted: (() -> Void)?

    /// Pass `preview` when the camera is already running for a live preview;
    /// it carries the clock every track must share.
    public init(options: RecordingOptions, preview: CameraPreview? = nil) throws {
        self.options = options
        if let preview {
            self.clock = preview.clock
            self.camera = preview.recorder
        } else {
            let clock = RecordingClock()
            self.clock = clock
            self.camera = try options.camera.map { try CameraRecorder(device: $0, clock: clock) }
        }
        self.folder = try ProjectStore.createFolder(title: options.title)
    }

    public func start() async throws {
        guard state == .idle else { return }
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        } catch {
            throw CaptureError.noPermission
        }
        let own = content.applications.first { $0.processID == ProcessInfo.processInfo.processIdentifier }

        let wantsMic = options.micDeviceID != nil
        let screen = ScreenRecorder(folder: folder, clock: clock, systemAudio: options.systemAudio, mic: wantsMic)
        screen.onStreamError = { [weak self] _ in
            Task { @MainActor in self?.onInterrupted?() }
        }
        camera?.startPreview()
        let micID = options.micDeviceID.flatMap { $0.isEmpty ? nil : $0 }
        try await screen.start(target: options.target, excluding: own, micDeviceID: micID,
                               showsCursor: !options.drawsPointer)
        camera?.beginRecording(to: folder.appendingPathComponent("camera.mov"))

        let cursor = CursorRecorder(frame: options.target.frame, clock: clock)
        cursor.start()

        self.screen = screen
        self.cursor = cursor
        startedAt = clock.timelineNow
        state = .recording
        let ticker = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let start = self.startedAt else { return }
                self.elapsed = max(0, (self.clock.timelineNow - start).seconds)
            }
        }
        RunLoop.main.add(ticker, forMode: .common)
        self.ticker = ticker
    }

    /// Stretches marked with Retake, on the recording clock's timeline. They become cuts when the recording is saved.
    private var retakes: [(start: CMTime, end: CMTime)] = []
    private var lastRetakeAt: Date?
    /// Seconds marked to be cut so far; the bar shows it briefly after each press.
    @Published public private(set) var retakeSeconds: Double = 0

    /// Marks the last `seconds` as a bad take to cut out, so you can simply say it again.
    /// Pressing again within a few seconds reaches a further `seconds` back.
    public func retake(seconds: Double = 10) {
        guard state == .recording || state == .paused, let startedAt else { return }
        let now = clock.timelineNow
        var from = now - CMTime(seconds: seconds, preferredTimescale: 600)
        if let last = lastRetakeAt, Date().timeIntervalSince(last) < 4, let previous = retakes.last {
            from = previous.start - CMTime(seconds: seconds, preferredTimescale: 600)
            retakes.removeLast()
        }
        if from < startedAt { from = startedAt }
        retakes.append((from, now))
        lastRetakeAt = Date()
        retakeSeconds = (now - from).seconds
    }

    public func togglePause() {
        switch state {
        case .recording:
            clock.pause()
            state = .paused
        case .paused:
            clock.resume()
            state = .recording
        default:
            break
        }
    }

    /// Stops capture, closes the files and writes project.json. Returns the project folder.
    @discardableResult
    public func stop() async throws -> URL {
        guard state == .recording || state == .paused, let screen else { throw CaptureError.nothingRecorded }
        state = .finishing
        ticker?.invalidate()
        cursor?.stop()
        let endAt = clock.timelineNow

        await screen.stop(endAt: endAt)
        let cameraWriter = await camera?.endRecording(endAt: endAt)
        camera?.shutdown()

        guard let origin = screen.video.firstPTS else {
            state = .failed("Nothing was recorded.")
            try? ProjectStore.trash(folder)
            throw screen.video.failure ?? CaptureError.nothingRecorded
        }
        if let failure = screen.video.failure {
            // Keep whatever made it to disk; the user can still open the project.
            NSLog("Spool: screen writer reported \(failure.localizedDescription)")
        }

        let fm = FileManager.default
        func exists(_ name: String) -> Bool { fm.fileExists(atPath: folder.appendingPathComponent(name).path) }
        func offset(_ first: CMTime?) -> Double { first.map { ($0 - origin).seconds } ?? 0 }

        var project = Project(title: options.title)
        project.style = .savedDefault
        project.folder = options.folder
        let asset = AVURLAsset(url: screen.video.url)
        let loaded = try? await asset.load(.duration).seconds
        project.duration = max(loaded ?? 0, (endAt - origin).seconds)
        project.screen = MediaRef(file: "screen.mov", width: Int(screen.video.size.width), height: Int(screen.video.size.height))
        if let cameraWriter, cameraWriter.firstPTS != nil, exists("camera.mov") {
            project.camera = MediaRef(file: "camera.mov", offset: offset(cameraWriter.firstPTS),
                                      width: Int(cameraWriter.size.width), height: Int(cameraWriter.size.height))
        }
        if let mic = screen.mic, mic.firstPTS != nil, exists("mic.m4a") {
            project.micAudio = MediaRef(file: "mic.m4a", offset: offset(mic.firstPTS))
        }
        if let sys = screen.systemAudio, sys.firstPTS != nil, exists("system.m4a") {
            project.systemAudio = MediaRef(file: "system.m4a", offset: offset(sys.firstPTS))
        }
        if let cursor {
            let track = cursor.track(origin: origin.seconds, duration: project.duration)
            try? ProjectStore.saveCursor(track, to: folder)
            project.cursorFile = "cursor.json"
            project.drawsPointer = options.drawsPointer
            project.zooms = track.autoZooms(duration: project.duration)
        }
        for take in retakes {
            project.addCut(start: (take.start - origin).seconds, end: (take.end - origin).seconds)
        }
        // Never cut the whole thing: a recording with nothing left can't be opened.
        if project.playDuration < 0.5 { project.cuts = [] }
        try ProjectStore.save(project, to: folder)
        state = .finished
        return folder
    }

    /// Stops and throws the recording away (moved to the Trash).
    public func discard() async {
        ticker?.invalidate()
        cursor?.stop()
        if let screen { await screen.stop(endAt: clock.timelineNow) }
        _ = await camera?.endRecording(endAt: clock.timelineNow)
        camera?.shutdown()
        try? ProjectStore.trash(folder)
        state = .idle
    }
}
