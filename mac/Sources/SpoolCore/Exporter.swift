import Foundation
@preconcurrency import AVFoundation
import VideoToolbox

public enum VideoCodec: String, Codable, Sendable, CaseIterable {
    case h264, hevc
}

public struct ExportPreset: Identifiable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var detail: String
    /// Shorter side of the output in pixels.
    public var shortSide: Int
    public var fps: Int
    public var codec: VideoCodec
    /// Target bits per pixel per frame for Apple's hardware encoder.
    public var bitsPerPixel: Double
    /// When ffmpeg is installed, re-encode with x264 at constant quality.
    /// Screen recordings are mostly still, and x264 spends almost nothing on
    /// still stretches, so this is usually much smaller than the hardware encoder.
    public var compact: Bool
    public var crf: Int

    public static let share = ExportPreset(
        id: "share", name: "Share link", detail: "1080p, 30 fps, H.264. Plays everywhere, smallest file.",
        shortSide: 1080, fps: 30, codec: .h264, bitsPerPixel: 0.05, compact: true, crf: 24)
    public static let light = ExportPreset(
        id: "light", name: "Light", detail: "720p, 30 fps, H.264. For slow connections and email.",
        shortSide: 720, fps: 30, codec: .h264, bitsPerPixel: 0.055, compact: true, crf: 25)
    public static let crisp = ExportPreset(
        id: "crisp", name: "Crisp", detail: "1440p, 60 fps, HEVC. For product demos you will post.",
        shortSide: 1440, fps: 60, codec: .hevc, bitsPerPixel: 0.035, compact: false, crf: 20)

    public static let all: [ExportPreset] = [.share, .light, .crisp]
}

public struct ExportResult: Sendable {
    public let url: URL
    public let sizeBytes: Int64
    public let duration: Double
    public let width: Int
    public let height: Int
    public let usedFFmpeg: Bool
}

public final class CancelToken: @unchecked Sendable {
    private let lock = NSLock()
    private var _cancelled = false
    public init() {}
    public var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return _cancelled
    }
    public func cancel() {
        lock.lock()
        _cancelled = true
        lock.unlock()
    }
}

public enum ExportError: Error, LocalizedError {
    case cancelled
    case readerFailed(String)
    case writerFailed(String)
    case ffmpegFailed(String)

    public var errorDescription: String? {
        switch self {
        case .cancelled: return "Export cancelled."
        case .readerFailed(let m): return "Could not read the recording: \(m)"
        case .writerFailed(let m): return "Could not write the video: \(m)"
        case .ffmpegFailed(let m): return "ffmpeg failed: \(m)"
        }
    }
}

public enum Exporter {
    public static var ffmpegURL: URL? {
        let candidates = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/local/bin/ffmpeg"]
        return candidates.map { URL(fileURLWithPath: $0) }
            .first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    /// Output size for a preset. Never upscales a small capture past 720p.
    public static func outputSize(for project: Project, preset: ExportPreset) -> CGSize {
        var short = preset.shortSide
        if let s = project.screen, s.width > 0, s.height > 0 {
            short = min(short, max(720, min(s.width, s.height)))
        }
        return project.outputSize(shortSide: short)
    }

    /// Rough size before exporting, in bytes. Only used for the estimate shown in the editor.
    public static func estimatedBytes(project: Project, preset: ExportPreset) -> Int64 {
        let size = outputSize(for: project, preset: preset)
        let pixels = Double(size.width * size.height)
        var bpp = preset.bitsPerPixel
        if preset.compact && ffmpegURL != nil {
            // Measured on typical screen content: x264 at CRF 24 lands near 0.012 bits
            // per pixel when the background is still, about double with drift on.
            bpp = project.style.backgroundMotion ? 0.024 : 0.012
        }
        let video = pixels * Double(preset.fps) * bpp * project.playDuration / 8
        let audio = 96_000.0 * project.playDuration / 8
        return Int64(video + audio)
    }

    public static func export(project: Project, folder: URL, to output: URL, preset: ExportPreset,
                              cancel: CancelToken = CancelToken(),
                              progress: @escaping @Sendable (Double) -> Void) async throws -> ExportResult {
        let cursor = ProjectStore.loadCursor(project, folder: folder)
        var captions: [CaptionCue] = []
        if project.style.captionsBurnIn, let transcript = ProjectStore.loadTranscript(project, folder: folder) {
            captions = Captions.cues(transcript: transcript, project: project)
        }
        let state = RenderState(project: project, cursor: cursor, captions: captions)
        let size = outputSize(for: project, preset: preset)
        let built = try await CompositionBuilder.build(project: project, folder: folder, state: state,
                                                       renderSize: size, fps: preset.fps)
        let fm = FileManager.default
        try? fm.removeItem(at: output)
        try fm.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)

        let pixels = Double(size.width * size.height)
        let useFFmpeg = preset.compact && ffmpegURL != nil

        if useFFmpeg, let ffmpeg = ffmpegURL {
            // Pass 1: fast hardware encode at a bitrate high enough to be visually
            // lossless. Pass 2: x264 squeezes it down.
            let temp = fm.temporaryDirectory.appendingPathComponent("spool-\(UUID().uuidString).mov")
            defer { try? fm.removeItem(at: temp) }
            let bitrate = Int(pixels * Double(preset.fps) * 0.2)
            try await encode(built, to: temp, fileType: .mov, codec: .hevc, bitrate: bitrate, fps: preset.fps,
                             cancel: cancel) { progress($0 * 0.6) }
            try await runFFmpeg(ffmpeg, input: temp, output: output, preset: preset,
                                duration: built.composition.duration.seconds, cancel: cancel) { progress(0.6 + $0 * 0.4) }
        } else {
            let bitrate = Int(pixels * Double(preset.fps) * preset.bitsPerPixel)
            try await encode(built, to: output, fileType: .mp4, codec: preset.codec, bitrate: bitrate,
                             fps: preset.fps, cancel: cancel, progress: progress)
        }
        progress(1)
        let bytes = Int64((try? output.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        return ExportResult(url: output, sizeBytes: bytes, duration: built.composition.duration.seconds,
                            width: Int(size.width), height: Int(size.height), usedFFmpeg: useFFmpeg)
    }

    // MARK: Hardware encode

    private static func encode(_ built: BuiltComposition, to url: URL, fileType: AVFileType, codec: VideoCodec,
                               bitrate: Int, fps: Int, cancel: CancelToken,
                               progress: @escaping @Sendable (Double) -> Void) async throws {
        let composition = built.composition
        let total = max(0.001, composition.duration.seconds)
        let reader = try AVAssetReader(asset: composition)

        let videoTracks = try await composition.loadTracks(withMediaType: .video)
        let videoOut = AVAssetReaderVideoCompositionOutput(videoTracks: videoTracks, videoSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        ])
        videoOut.videoComposition = built.videoComposition
        videoOut.alwaysCopiesSampleData = false
        reader.add(videoOut)

        let audioTracks = try await composition.loadTracks(withMediaType: .audio)
        // Voice on its own is mono; only keep stereo when computer sound is in the mix.
        let channels = built.hasSystemAudio ? 2 : 1
        var audioOut: AVAssetReaderAudioMixOutput?
        if !audioTracks.isEmpty {
            let out = AVAssetReaderAudioMixOutput(audioTracks: audioTracks, audioSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: channels,
                AVLinearPCMBitDepthKey: 16,
                AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false,
                AVLinearPCMIsNonInterleaved: false,
            ])
            out.alwaysCopiesSampleData = false
            reader.add(out)
            audioOut = out
        }

        let writer = try AVAssetWriter(outputURL: url, fileType: fileType)
        writer.shouldOptimizeForNetworkUse = true

        var compression: [String: Any] = [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoMaxKeyFrameIntervalKey: fps * 5,
            AVVideoExpectedSourceFrameRateKey: fps,
            AVVideoAllowFrameReorderingKey: true,
        ]
        if codec == .h264 {
            compression[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel
            compression[AVVideoH264EntropyModeKey] = AVVideoH264EntropyModeCABAC
        }
        let videoIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: codec == .h264 ? AVVideoCodecType.h264 : AVVideoCodecType.hevc,
            AVVideoWidthKey: Int(built.renderSize.width),
            AVVideoHeightKey: Int(built.renderSize.height),
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
            AVVideoCompressionPropertiesKey: compression,
        ])
        videoIn.expectsMediaDataInRealTime = false
        writer.add(videoIn)

        var audioIn: AVAssetWriterInput?
        if audioOut != nil {
            let input = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 48_000,
                AVNumberOfChannelsKey: channels,
                AVEncoderBitRateKey: channels == 2 ? 112_000 : 64_000,
            ])
            input.expectsMediaDataInRealTime = false
            writer.add(input)
            audioIn = input
        }

        guard reader.startReading() else {
            throw ExportError.readerFailed(reader.error?.localizedDescription ?? "unknown error")
        }
        guard writer.startWriting() else {
            throw ExportError.writerFailed(writer.error?.localizedDescription ?? "unknown error")
        }
        writer.startSession(atSourceTime: .zero)

        let group = DispatchGroup()

        func pump(_ input: AVAssetWriterInput, _ output: AVAssetReaderOutput, label: String, report: Bool) {
            group.enter()
            let queue = DispatchQueue(label: "app.spool.export.\(label)")
            // The closure runs many times; `finished` makes sure we leave the group once.
            var finished = false
            input.requestMediaDataWhenReady(on: queue) {
                guard !finished else { return }
                while input.isReadyForMoreMediaData {
                    if cancel.isCancelled {
                        reader.cancelReading()
                    }
                    guard reader.status == .reading, let sample = output.copyNextSampleBuffer() else {
                        finished = true
                        input.markAsFinished()
                        group.leave()
                        return
                    }
                    if report {
                        progress(min(1, CMSampleBufferGetPresentationTimeStamp(sample).seconds / total))
                    }
                    if !input.append(sample) {
                        reader.cancelReading()
                        finished = true
                        input.markAsFinished()
                        group.leave()
                        return
                    }
                }
            }
        }

        pump(videoIn, videoOut, label: "video", report: true)
        if let audioIn, let audioOut { pump(audioIn, audioOut, label: "audio", report: false) }

        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            group.notify(queue: .global()) { c.resume() }
        }

        if cancel.isCancelled {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
            throw ExportError.cancelled
        }
        if reader.status == .failed {
            writer.cancelWriting()
            throw ExportError.readerFailed(reader.error?.localizedDescription ?? "unknown error")
        }
        await writer.finishWriting()
        if writer.status != .completed {
            throw ExportError.writerFailed(writer.error?.localizedDescription ?? "unknown error")
        }
    }

    // MARK: ffmpeg

    private static func runFFmpeg(_ ffmpeg: URL, input: URL, output: URL, preset: ExportPreset, duration: Double,
                                  cancel: CancelToken, progress: @escaping @Sendable (Double) -> Void) async throws {
        let process = Process()
        process.executableURL = ffmpeg
        process.arguments = [
            "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
            "-i", input.path,
            "-map", "0:v:0", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "slow", "-crf", String(preset.crf),
            "-profile:v", "high", "-pix_fmt", "yuv420p",
            "-g", String(preset.fps * 5),
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
            "-c:a", "copy",
            "-movflags", "+faststart",
            "-progress", "pipe:1", "-nostats",
            output.path,
        ]
        let out = Pipe()
        let err = Pipe()
        process.standardOutput = out
        process.standardError = err

        let total = max(0.001, duration)
        out.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty, let text = String(data: data, encoding: .utf8) else { return }
            if cancel.isCancelled, process.isRunning { process.terminate() }
            for line in text.split(separator: "\n") where line.hasPrefix("out_time_us=") {
                if let us = Double(line.dropFirst("out_time_us=".count)) {
                    progress(min(1, max(0, us / 1_000_000 / total)))
                }
            }
        }
        let errBox = DataBox()
        err.fileHandleForReading.readabilityHandler = { handle in
            errBox.append(handle.availableData)
        }

        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            process.terminationHandler = { _ in c.resume() }
            do { try process.run() } catch { c.resume(throwing: error) }
        }
        out.fileHandleForReading.readabilityHandler = nil
        err.fileHandleForReading.readabilityHandler = nil

        if cancel.isCancelled {
            try? FileManager.default.removeItem(at: output)
            throw ExportError.cancelled
        }
        if process.terminationStatus != 0 {
            let message = String(data: errBox.data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            throw ExportError.ffmpegFailed(message.isEmpty ? "exit code \(process.terminationStatus)" : String(message.suffix(400)))
        }
    }
}

final class DataBox: @unchecked Sendable {
    private let lock = NSLock()
    private var _data = Data()
    func append(_ d: Data) {
        lock.lock()
        _data.append(d)
        lock.unlock()
    }
    var data: Data {
        lock.lock()
        defer { lock.unlock() }
        return _data
    }
}
