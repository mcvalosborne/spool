import Foundation
@preconcurrency import AVFoundation
@preconcurrency import ScreenCaptureKit
import VideoToolbox
import AppKit

// MARK: - Clock

/// Keeps every track on one timeline across pauses. All capture timestamps are
/// on the host clock; while paused we drop samples, and after resuming we
/// subtract the time spent paused so the tracks close up with no gap.
public final class RecordingClock: @unchecked Sendable {
    private let lock = NSLock()
    private var pausedTotal = CMTime.zero
    private var pauseStart: CMTime?

    public init() {}

    public static var now: CMTime { CMClockGetTime(CMClockGetHostTimeClock()) }

    public var isPaused: Bool {
        lock.lock()
        defer { lock.unlock() }
        return pauseStart != nil
    }

    public func pause() {
        lock.lock()
        if pauseStart == nil { pauseStart = Self.now }
        lock.unlock()
    }

    public func resume() {
        lock.lock()
        if let start = pauseStart {
            pausedTotal = pausedTotal + (Self.now - start)
            pauseStart = nil
        }
        lock.unlock()
    }

    /// Host timestamp → timeline timestamp. nil while paused.
    public func adjust(_ pts: CMTime) -> CMTime? {
        lock.lock()
        defer { lock.unlock() }
        if pauseStart != nil { return nil }
        return pts - pausedTotal
    }

    /// "Now" on the timeline, even while paused (frozen at the pause point).
    public var timelineNow: CMTime {
        lock.lock()
        defer { lock.unlock() }
        return (pauseStart ?? Self.now) - pausedTotal
    }
}

// MARK: - Track writers

/// Writes one video track to its own file. The writer is created when the
/// first frame arrives, so it always matches the real frame size.
final class VideoTrackWriter: @unchecked Sendable {
    let url: URL
    private let bitsPerPixel: Double
    private let fps: Int
    private var writer: AVAssetWriter?
    private var input: AVAssetWriterInput?
    private var adaptor: AVAssetWriterInputPixelBufferAdaptor?
    private(set) var firstPTS: CMTime?
    private(set) var lastPTS: CMTime?
    private(set) var size: CGSize = .zero
    private(set) var dropped = 0
    private(set) var failure: Error?

    init(url: URL, bitsPerPixel: Double, fps: Int) {
        self.url = url
        self.bitsPerPixel = bitsPerPixel
        self.fps = fps
    }

    func append(_ buffer: CVPixelBuffer, at pts: CMTime) {
        if writer == nil {
            do { try begin(buffer, at: pts) } catch {
                failure = error
                return
            }
        }
        guard let input, let adaptor, let writer, writer.status == .writing else {
            if failure == nil { failure = self.writer?.error }
            return
        }
        if let last = lastPTS, pts <= last { return }
        guard input.isReadyForMoreMediaData else {
            dropped += 1
            return
        }
        if adaptor.append(buffer, withPresentationTime: pts) {
            lastPTS = pts
        } else {
            failure = writer.error
        }
    }

    private func begin(_ buffer: CVPixelBuffer, at pts: CMTime) throws {
        let w = CVPixelBufferGetWidth(buffer)
        let h = CVPixelBufferGetHeight(buffer)
        size = CGSize(width: w, height: h)
        try? FileManager.default.removeItem(at: url)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let bitrate = min(45_000_000, max(4_000_000, Int(Double(w * h * fps) * bitsPerPixel)))
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.hevc,
            AVVideoWidthKey: w,
            AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: bitrate,
                AVVideoExpectedSourceFrameRateKey: fps,
                // A keyframe every 2 s keeps scrubbing in the editor responsive.
                AVVideoMaxKeyFrameIntervalKey: fps * 2,
                AVVideoAllowFrameReorderingKey: false,
                kVTCompressionPropertyKey_RealTime as String: true,
            ] as [String: Any],
        ])
        input.expectsMediaDataInRealTime = true
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: nil)
        guard writer.canAdd(input) else { throw CaptureError.writer("cannot add the video track") }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? CaptureError.writer("could not start writing") }
        writer.startSession(atSourceTime: pts)
        self.writer = writer
        self.input = input
        self.adaptor = adaptor
        firstPTS = pts
    }

    /// Closes the file. `endAt` stretches the last frame to the moment the user
    /// pressed stop: a still screen sends no frames, so without this the file
    /// would end at the last time something moved.
    func finish(endAt: CMTime?) async {
        guard let writer, let input else { return }
        guard writer.status == .writing else { return }
        if let endAt, let last = lastPTS, endAt > last {
            writer.endSession(atSourceTime: endAt)
        }
        input.markAsFinished()
        await writer.finishWriting()
        if writer.status != .completed, failure == nil { failure = writer.error }
    }
}

/// Writes one audio track (AAC) to its own .m4a file.
final class AudioTrackWriter: @unchecked Sendable {
    let url: URL
    private var writer: AVAssetWriter?
    private var input: AVAssetWriterInput?
    private(set) var firstPTS: CMTime?
    private(set) var failure: Error?

    init(url: URL) {
        self.url = url
    }

    /// `shift` is subtracted from the buffer's timestamps (time spent paused).
    func append(_ sample: CMSampleBuffer, adjustedPTS: CMTime) {
        guard CMSampleBufferDataIsReady(sample), CMSampleBufferGetNumSamples(sample) > 0 else { return }
        let original = CMSampleBufferGetPresentationTimeStamp(sample)
        let shift = original - adjustedPTS
        let buffer: CMSampleBuffer
        if shift == .zero {
            buffer = sample
        } else if let copy = Self.retimed(sample, shift: shift) {
            buffer = copy
        } else {
            return
        }
        if writer == nil {
            do { try begin(buffer, at: adjustedPTS) } catch {
                failure = error
                return
            }
        }
        guard let input, let writer, writer.status == .writing else { return }
        guard input.isReadyForMoreMediaData else { return }
        if !input.append(buffer) { failure = writer.error }
    }

    private func begin(_ sample: CMSampleBuffer, at pts: CMTime) throws {
        guard let format = CMSampleBufferGetFormatDescription(sample),
              let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(format)?.pointee else {
            throw CaptureError.writer("audio has no format")
        }
        let channels = min(2, max(1, Int(asbd.mChannelsPerFrame)))
        let rate = asbd.mSampleRate > 0 ? asbd.mSampleRate : 48_000
        try? FileManager.default.removeItem(at: url)
        let writer = try AVAssetWriter(outputURL: url, fileType: .m4a)
        let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: rate,
            AVNumberOfChannelsKey: channels,
            AVEncoderBitRateKey: channels == 2 ? 192_000 : 128_000,
        ], sourceFormatHint: format)
        input.expectsMediaDataInRealTime = true
        guard writer.canAdd(input) else { throw CaptureError.writer("cannot add the audio track") }
        writer.add(input)
        guard writer.startWriting() else { throw writer.error ?? CaptureError.writer("could not start writing audio") }
        writer.startSession(atSourceTime: pts)
        self.writer = writer
        self.input = input
        firstPTS = pts
    }

    func finish() async {
        guard let writer, let input, writer.status == .writing else { return }
        input.markAsFinished()
        await writer.finishWriting()
        if writer.status != .completed, failure == nil { failure = writer.error }
    }

    private static func retimed(_ sample: CMSampleBuffer, shift: CMTime) -> CMSampleBuffer? {
        var count: CMItemCount = 0
        CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: 0, arrayToFill: nil, entriesNeededOut: &count)
        guard count > 0 else { return nil }
        var infos = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(), count: count)
        CMSampleBufferGetSampleTimingInfoArray(sample, entryCount: count, arrayToFill: &infos, entriesNeededOut: &count)
        for i in infos.indices {
            infos[i].presentationTimeStamp = infos[i].presentationTimeStamp - shift
            if infos[i].decodeTimeStamp.isValid {
                infos[i].decodeTimeStamp = infos[i].decodeTimeStamp - shift
            }
        }
        var out: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(allocator: kCFAllocatorDefault, sampleBuffer: sample,
                                              sampleTimingEntryCount: count, sampleTimingArray: &infos,
                                              sampleBufferOut: &out)
        return out
    }
}

public enum CaptureError: Error, LocalizedError {
    case noPermission
    case noDisplay
    case writer(String)
    case nothingRecorded
    case stream(String)

    public var errorDescription: String? {
        switch self {
        case .noPermission:
            return "Spool needs Screen Recording permission. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording, then reopen Spool."
        case .noDisplay: return "No display found to record."
        case .writer(let m): return "Could not save the recording: \(m)"
        case .nothingRecorded: return "Nothing was recorded."
        case .stream(let m): return "Screen capture stopped: \(m)"
        }
    }
}

// MARK: - Screen

public enum CaptureTarget: @unchecked Sendable {
    case display(SCDisplay)
    case window(SCWindow)

    /// The captured area in global screen points, origin top-left.
    public var frame: CGRect {
        switch self {
        case .display(let d): return d.frame
        case .window(let w): return w.frame
        }
    }
}

final class ScreenRecorder: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let clock: RecordingClock
    let video: VideoTrackWriter
    let systemAudio: AudioTrackWriter?
    let mic: AudioTrackWriter?
    private var stream: SCStream?
    private let videoQueue = DispatchQueue(label: "app.spool.capture.screen", qos: .userInteractive)
    private let audioQueue = DispatchQueue(label: "app.spool.capture.audio", qos: .userInitiated)
    private let micQueue = DispatchQueue(label: "app.spool.capture.mic", qos: .userInitiated)
    var onStreamError: (@Sendable (Error) -> Void)?

    init(folder: URL, clock: RecordingClock, systemAudio: Bool, mic: Bool) {
        self.clock = clock
        video = VideoTrackWriter(url: folder.appendingPathComponent("screen.mov"), bitsPerPixel: 0.08, fps: 60)
        self.systemAudio = systemAudio ? AudioTrackWriter(url: folder.appendingPathComponent("system.m4a")) : nil
        self.mic = mic ? AudioTrackWriter(url: folder.appendingPathComponent("mic.m4a")) : nil
    }

    func start(target: CaptureTarget, excluding ownApp: SCRunningApplication?, micDeviceID: String?,
               showsCursor: Bool = true) async throws {
        let filter: SCContentFilter
        switch target {
        case .display(let display):
            filter = SCContentFilter(display: display, excludingApplications: ownApp.map { [$0] } ?? [],
                                     exceptingWindows: [])
        case .window(let window):
            filter = SCContentFilter(desktopIndependentWindow: window)
        }
        let info = SCShareableContent.info(for: filter)
        var scale = CGFloat(info.pointPixelScale)
        // 4K on the long side is plenty and keeps files and encoder load sane on 5K/6K displays.
        let longSide = max(info.contentRect.width, info.contentRect.height) * scale
        if longSide > 3840 { scale *= 3840 / longSide }
        func even(_ v: CGFloat) -> Int { max(2, Int((v / 2).rounded(.down)) * 2) }

        let config = SCStreamConfiguration()
        config.width = even(info.contentRect.width * scale)
        config.height = even(info.contentRect.height * scale)
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.colorSpaceName = CGColorSpace.sRGB
        config.showsCursor = showsCursor
        config.queueDepth = 6
        config.ignoreShadowsSingleWindow = true
        config.capturesAudio = systemAudio != nil
        config.excludesCurrentProcessAudio = true
        config.sampleRate = 48_000
        config.channelCount = 2
        if mic != nil {
            config.captureMicrophone = true
            if let micDeviceID { config.microphoneCaptureDeviceID = micDeviceID }
        }

        let stream = SCStream(filter: filter, configuration: config, delegate: self)
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: videoQueue)
        if systemAudio != nil { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: audioQueue) }
        if mic != nil { try stream.addStreamOutput(self, type: .microphone, sampleHandlerQueue: micQueue) }
        try await stream.startCapture()
        self.stream = stream
    }

    func stop(endAt: CMTime) async {
        if let stream {
            try? await stream.stopCapture()
        }
        stream = nil
        // Let any callback already running on the queues finish before closing the files.
        videoQueue.sync {}
        audioQueue.sync {}
        micQueue.sync {}
        await video.finish(endAt: endAt)
        await systemAudio?.finish()
        await mic?.finish()
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard CMSampleBufferIsValid(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard let adjusted = clock.adjust(pts) else { return }
        switch type {
        case .screen:
            guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false)
                    as? [[SCStreamFrameInfo: Any]],
                  let raw = attachments.first?[.status] as? Int,
                  SCFrameStatus(rawValue: raw) == .complete,
                  let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
            video.append(buffer, at: adjusted)
        case .audio:
            systemAudio?.append(sampleBuffer, adjustedPTS: adjusted)
        case .microphone:
            mic?.append(sampleBuffer, adjustedPTS: adjusted)
        @unknown default:
            break
        }
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        onStreamError?(error)
    }
}

// MARK: - Camera

public final class CameraRecorder: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    public let session = AVCaptureSession()
    private let clock: RecordingClock
    private var writer: VideoTrackWriter?
    private let queue = DispatchQueue(label: "app.spool.capture.camera", qos: .userInitiated)
    private let lock = NSLock()
    private var recording = false

    public init(device: AVCaptureDevice, clock: RecordingClock) throws {
        self.clock = clock
        super.init()
        session.beginConfiguration()
        // The camera is shown small; 720p is plenty and a third of the data of 1080p.
        if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
        let input = try AVCaptureDeviceInput(device: device)
        guard session.canAddInput(input) else { throw CaptureError.writer("cannot use this camera") }
        session.addInput(input)
        let output = AVCaptureVideoDataOutput()
        output.alwaysDiscardsLateVideoFrames = true
        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
        output.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(output) else { throw CaptureError.writer("cannot read from this camera") }
        session.addOutput(output)
        session.commitConfiguration()
    }

    /// Starts the camera (for the live preview). Recording begins with `beginRecording`.
    public func startPreview() {
        guard !session.isRunning else { return }
        queue.async { self.session.startRunning() }
    }

    func beginRecording(to url: URL) {
        lock.lock()
        writer = VideoTrackWriter(url: url, bitsPerPixel: 0.1, fps: 30)
        recording = true
        lock.unlock()
    }

    func endRecording(endAt: CMTime) async -> VideoTrackWriter? {
        let w = stopWriting()
        await w?.finish(endAt: endAt)
        return w
    }

    /// Stops accepting frames and waits for any frame already being written.
    private func stopWriting() -> VideoTrackWriter? {
        lock.lock()
        recording = false
        let w = writer
        lock.unlock()
        queue.sync {}
        return w
    }

    public func shutdown() {
        queue.async { if self.session.isRunning { self.session.stopRunning() } }
    }

    public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer,
                              from connection: AVCaptureConnection) {
        lock.lock()
        let active = recording
        let w = writer
        lock.unlock()
        guard active, let w, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        guard let adjusted = clock.adjust(pts) else { return }
        w.append(buffer, at: adjusted)
    }
}

// MARK: - Cursor

/// Samples the pointer 60 times a second and notes every click.
/// Needs no extra permission: it only reads position and mouse-down events.
@MainActor
final class CursorRecorder {
    private let frame: CGRect
    private let clock: RecordingClock
    private var timer: Timer?
    private var monitors: [Any] = []
    private(set) var samples: [CursorTrack.Sample] = []
    private(set) var clicks: [CursorTrack.Click] = []

    /// `frame` is the captured area in global points, origin top-left.
    init(frame: CGRect, clock: RecordingClock) {
        self.frame = frame
        self.clock = clock
    }

    private func normalized() -> (Double, Double)? {
        guard frame.width > 0, frame.height > 0, let primary = NSScreen.screens.first else { return nil }
        let p = NSEvent.mouseLocation
        // AppKit measures from the bottom-left of the primary screen; capture frames from the top-left.
        let x = (p.x - frame.minX) / frame.width
        let y = ((primary.frame.height - p.y) - frame.minY) / frame.height
        return (Double(x), Double(y))
    }

    private func timelineSeconds() -> Double? {
        clock.adjust(RecordingClock.now)?.seconds
    }

    func start() {
        let timer = Timer(timeInterval: 1.0 / 60.0, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let t = self.timelineSeconds(), let (x, y) = self.normalized() else { return }
                if let last = self.samples.last, abs(last.x - x) < 0.0002, abs(last.y - y) < 0.0002,
                   t - last.t < 0.5 { return }
                self.samples.append(.init(t: t, x: x, y: y))
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer

        let handler: (NSEvent) -> Void = { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let t = self.timelineSeconds(), let (x, y) = self.normalized() else { return }
                guard x >= 0, x <= 1, y >= 0, y <= 1 else { return }
                self.clicks.append(.init(t: t, x: x, y: y))
            }
        }
        if let m = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown], handler: handler) {
            monitors.append(m)
        }
        // No local monitor: while recording, the only Spool window on screen is
        // the recording bar, and its Pause/Stop clicks must not become zooms.
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        monitors.forEach { NSEvent.removeMonitor($0) }
        monitors = []
    }

    /// The finished track, with times measured from `origin` (the screen's first frame).
    /// Positions outside 0…1 are kept: they mean the pointer left the recorded area, so
    /// the drawn pointer can hide instead of sticking to the edge. Zooms clamp them.
    func track(origin: Double, duration: Double) -> CursorTrack {
        CursorTrack(
            samples: samples.map { .init(t: $0.t - origin, x: min(2, max(-1, $0.x)), y: min(2, max(-1, $0.y))) }
                .filter { $0.t >= -0.5 && $0.t <= duration + 0.5 },
            clicks: clicks.map { .init(t: $0.t - origin, x: $0.x, y: $0.y) }
                .filter { $0.t >= 0 && $0.t <= duration })
    }
}

// MARK: - Devices

public enum Devices {
    public static func cameras() -> [AVCaptureDevice] {
        AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera],
                                         mediaType: .video, position: .unspecified).devices
    }

    public static func microphones() -> [AVCaptureDevice] {
        AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone, .external],
                                         mediaType: .audio, position: .unspecified).devices
    }

    public static func requestAccess(_ type: AVMediaType) async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: type) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: type)
        default: return false
        }
    }
}
