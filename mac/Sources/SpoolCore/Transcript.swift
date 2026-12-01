import Foundation
@preconcurrency import AVFoundation
@preconcurrency import WhisperKit

// MARK: - Model

public struct TranscriptWord: Codable, Equatable, Sendable {
    public var text: String
    /// Seconds on the screen recording's clock.
    public var start: Double
    public var end: Double

    public init(text: String, start: Double, end: Double) {
        self.text = text
        self.start = start
        self.end = end
    }

    public var middle: Double { (start + end) / 2 }

    /// Lower-case letters only, for matching filler words.
    public var bare: String {
        text.lowercased().filter { $0.isLetter }
    }
}

public struct Transcript: Codable, Equatable, Sendable {
    public var words: [TranscriptWord]
    public var language: String?
    public var model: String?
    public var createdAt: Date

    public init(words: [TranscriptWord], language: String?, model: String?, createdAt: Date = Date()) {
        self.words = words
        self.language = language
        self.model = model
        self.createdAt = createdAt
    }

    public static let fillers: Set<String> = ["um", "umm", "uh", "uhh", "uhm", "erm", "er", "ah", "hmm", "mm", "mhm"]

    /// The stretch to cut so that words `first...last` disappear. Each edge
    /// lands in the gap next to the word, so neighbours are not clipped.
    public func span(first: Int, last: Int) -> (start: Double, end: Double)? {
        guard !words.isEmpty, first <= last, first >= 0, last < words.count else { return nil }
        let a = words[first]
        let b = words[last]
        let start = first > 0 ? max(words[first - 1].end, a.start - 0.12) : max(0, a.start - 0.12)
        let end = last + 1 < words.count ? min(words[last + 1].start, b.end + 0.12) : b.end + 0.12
        // Words that touch leave no gap; split the difference.
        let s = first > 0 && start > a.start ? a.start : start
        let e = last + 1 < words.count && end < b.end ? b.end : end
        return e > s ? (s, e) : nil
    }
}

extension ProjectStore {
    public static let transcriptFile = "transcript.json"

    public static func loadTranscript(_ project: Project, folder: URL) -> Transcript? {
        guard let name = project.transcriptFile,
              let data = try? Data(contentsOf: folder.appendingPathComponent(name)) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(Transcript.self, from: data)
    }

    public static func saveTranscript(_ transcript: Transcript, to folder: URL) throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        try encoder.encode(transcript).write(to: folder.appendingPathComponent(transcriptFile), options: .atomic)
    }

    /// The file that holds the speech, and how far its clock is from the screen's.
    public static func speechSource(_ project: Project, folder: URL) async -> (url: URL, offset: Double)? {
        let candidates = [project.micAudio, project.screen, project.camera, project.systemAudio].compactMap { $0 }
        for ref in candidates {
            let url = folder.appendingPathComponent(ref.file)
            guard FileManager.default.fileExists(atPath: url.path) else { continue }
            let tracks = try? await AVURLAsset(url: url).loadTracks(withMediaType: .audio)
            if let tracks, !tracks.isEmpty { return (url, ref.offset) }
        }
        return nil
    }
}

// MARK: - Transcribing

public enum TranscribeError: Error, LocalizedError {
    case notInstalled
    case noAudio
    case failed(String)
    case cancelled

    public var errorDescription: String? {
        switch self {
        case .notInstalled:
            return "The speech model could not be downloaded. Check your internet connection and try again; it is only needed the first time."
        case .noAudio: return "This recording has no sound to transcribe."
        case .failed(let m): return "Transcribing failed: \(m)"
        case .cancelled: return "Transcribing cancelled."
        }
    }
}

/// Turns the recording's speech into words with timings, using the Whisper
/// command-line tool. Everything runs on this Mac.
public enum Transcriber {
    private static let extraPaths = ["/opt/homebrew/bin", "/usr/local/bin",
                                     FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin").path]

    public static var whisperURL: URL? {
        extraPaths.map { URL(fileURLWithPath: $0).appendingPathComponent("whisper") }
            .first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    // MARK: Built-in engine

    /// Where the speech model is kept after its one-time download.
    public static var modelsFolder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("Spool/Models", isDirectory: true)
    }

    /// English-only when the Mac is set to English (more accurate at the same size), otherwise the multilingual model.
    public static var builtInModel: String {
        (Locale.preferredLanguages.first ?? "en").hasPrefix("en") ? "openai_whisper-small.en_217MB" : "openai_whisper-small_216MB"
    }

    /// True once the model is on disk, so no download is needed.
    public static var modelIsDownloaded: Bool {
        guard let found = FileManager.default.enumerator(at: modelsFolder, includingPropertiesForKeys: nil) else { return false }
        for case let url as URL in found where url.lastPathComponent == builtInModel {
            return FileManager.default.fileExists(atPath: url.appendingPathComponent("AudioEncoder.mlmodelc").path)
        }
        return false
    }

    /// Loading the model takes a few seconds, so one loaded copy is kept for the life of the app.
    private actor Engine {
        static let shared = Engine()
        private var kit: WhisperKit?
        private var loadedModel: String?

        func get(model: String, onDownload: @escaping @Sendable (Double) -> Void) async throws -> WhisperKit {
            if let kit, loadedModel == model { return kit }
            try FileManager.default.createDirectory(at: Transcriber.modelsFolder, withIntermediateDirectories: true)
            let folder: URL
            do {
                folder = try await WhisperKit.download(variant: model, downloadBase: Transcriber.modelsFolder) { progress in
                    onDownload(progress.fractionCompleted)
                }
            } catch {
                throw TranscribeError.notInstalled
            }
            let config = WhisperKitConfig(model: model, modelFolder: folder.path, verbose: false, logLevel: .none,
                                          prewarm: false, load: true, download: false)
            let created = try await WhisperKit(config)
            kit = created
            loadedModel = model
            return created
        }
    }

    /// Transcribes with the model built into the app. The first run downloads
    /// the model (about 220 MB); after that it works offline.
    /// `stage` reports what is happening in plain words.
    public static func transcribe(project: Project, folder: URL, cancel: CancelToken = CancelToken(),
                                  stage: @escaping @Sendable (String) -> Void = { _ in },
                                  progress: @escaping @Sendable (Double) -> Void) async throws -> Transcript {
        guard let source = await ProjectStore.speechSource(project, folder: folder) else { throw TranscribeError.noAudio }
        let model = builtInModel
        let needsDownload = !modelIsDownloaded
        if needsDownload { stage("Downloading the speech model (220 MB, first time only)") }
        let kit: WhisperKit
        do {
            kit = try await Engine.shared.get(model: model) { progress($0) }
        } catch TranscribeError.notInstalled {
            // No download and no model: fall back to a Whisper the user installed themselves, if any.
            if whisperURL != nil {
                stage("Transcribing on this Mac")
                return try await transcribeWithCLI(project: project, folder: folder, cancel: cancel, progress: progress)
            }
            throw TranscribeError.notInstalled
        }
        if cancel.isCancelled { throw TranscribeError.cancelled }

        stage("Transcribing on this Mac")
        progress(0)
        let samples = try await AudioSamples.read(source.url)
        guard samples.count > 1600 else { throw TranscribeError.noAudio }

        let options = DecodingOptions(verbose: false, wordTimestamps: true, chunkingStrategy: .vad)
        let watcher = Task {
            while !Task.isCancelled {
                progress(min(1, max(0, kit.progress.fractionCompleted)))
                try? await Task.sleep(nanoseconds: 300_000_000)
            }
        }
        defer { watcher.cancel() }
        let results: [TranscriptionResult]
        do {
            results = try await kit.transcribe(audioArray: samples, decodeOptions: options) { _ in
                cancel.isCancelled ? false : nil
            }
        } catch {
            if cancel.isCancelled { throw TranscribeError.cancelled }
            throw TranscribeError.failed(error.localizedDescription)
        }
        if cancel.isCancelled { throw TranscribeError.cancelled }

        var words: [TranscriptWord] = []
        let timed = results.flatMap(\.segments).flatMap { $0.words ?? [] }.sorted { $0.start < $1.start }
        for w in timed {
            let text = w.word.trimmingCharacters(in: .whitespacesAndNewlines)
            // Markers such as [BLANK_AUDIO] are not speech.
            guard !text.isEmpty, !(text.hasPrefix("[") && text.hasSuffix("]")), !text.hasPrefix("<|") else { continue }
            var start = min(max(0, Double(w.start) + source.offset), project.duration)
            let end = min(max(start, Double(w.end) + source.offset), project.duration)
            if let previous = words.last, start < previous.start { start = previous.start }
            words.append(TranscriptWord(text: text, start: start, end: max(start, end)))
        }
        return Transcript(words: words, language: results.first?.language, model: model)
    }

    // MARK: Command-line Whisper (fallback)

    /// English recordings get the English-only model, which is more accurate at the same size.
    public static var defaultModel: String {
        let language = Locale.preferredLanguages.first ?? "en"
        return language.hasPrefix("en") ? "small.en" : "small"
    }

    public static func transcribeWithCLI(project: Project, folder: URL, model: String = Transcriber.defaultModel,
                                         cancel: CancelToken = CancelToken(),
                                         progress: @escaping @Sendable (Double) -> Void) async throws -> Transcript {
        guard let whisper = whisperURL else { throw TranscribeError.notInstalled }
        guard let source = await ProjectStore.speechSource(project, folder: folder) else { throw TranscribeError.noAudio }

        let fm = FileManager.default
        let work = fm.temporaryDirectory.appendingPathComponent("spool-whisper-\(UUID().uuidString)")
        try fm.createDirectory(at: work, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: work) }

        let process = Process()
        process.executableURL = whisper
        process.arguments = [
            source.url.path,
            "--model", model,
            "--word_timestamps", "True",
            "--output_format", "json",
            "--output_dir", work.path,
            "--fp16", "False",
            "--verbose", "False",
            // Without this a quiet stretch can make it repeat the previous sentence.
            "--condition_on_previous_text", "False",
        ]
        // Apps opened from Finder get a bare PATH; Whisper needs to find ffmpeg.
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = (extraPaths + [env["PATH"] ?? "/usr/bin:/bin"]).joined(separator: ":")
        env["PYTHONUNBUFFERED"] = "1"
        process.environment = env
        process.standardOutput = Pipe()
        let err = Pipe()
        process.standardError = err

        // With --verbose False, Whisper draws a progress bar such as " 42%|####".
        let errBox = DataBox()
        err.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            guard !data.isEmpty else { return }
            errBox.append(data)
            if cancel.isCancelled, process.isRunning { process.terminate() }
            guard let text = String(data: data, encoding: .utf8) else { return }
            var last: Double?
            for piece in text.components(separatedBy: "%|").dropLast() {
                let digits = piece.reversed().prefix { $0.isNumber }.reversed()
                if let value = Double(String(digits)) { last = value }
            }
            if let last { progress(min(1, max(0, last / 100))) }
        }

        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                process.terminationHandler = { _ in c.resume() }
                do { try process.run() } catch { c.resume(throwing: error) }
            }
        } onCancel: {
            cancel.cancel()
            if process.isRunning { process.terminate() }
        }
        err.fileHandleForReading.readabilityHandler = nil

        if cancel.isCancelled { throw TranscribeError.cancelled }
        let name = source.url.deletingPathExtension().lastPathComponent + ".json"
        guard process.terminationStatus == 0,
              let data = try? Data(contentsOf: work.appendingPathComponent(name)) else {
            let message = String(data: errBox.data, encoding: .utf8)?
                .split(separator: "\n").last.map(String.init) ?? "exit code \(process.terminationStatus)"
            throw TranscribeError.failed(String(message.suffix(300)))
        }
        return try parse(data, offset: source.offset, duration: project.duration, model: model)
    }

    private struct Output: Decodable {
        struct Segment: Decodable {
            struct Word: Decodable {
                let word: String
                let start: Double
                let end: Double
            }
            let words: [Word]?
        }
        let language: String?
        let segments: [Segment]
    }

    static func parse(_ data: Data, offset: Double, duration: Double, model: String) throws -> Transcript {
        guard let output = try? JSONDecoder().decode(Output.self, from: data) else {
            throw TranscribeError.failed("could not read Whisper's output")
        }
        var words: [TranscriptWord] = []
        for segment in output.segments {
            for w in segment.words ?? [] {
                let text = w.word.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !text.isEmpty else { continue }
                var start = min(max(0, w.start + offset), duration)
                let end = min(max(start, w.end + offset), duration)
                // Keep the words in order even if two timings overlap slightly.
                if let previous = words.last, start < previous.start { start = previous.start }
                words.append(TranscriptWord(text: text, start: start, end: max(start, end)))
            }
        }
        return Transcript(words: words, language: output.language, model: model)
    }
}

// MARK: - Pauses

/// Finds stretches with no speech by measuring loudness. This is more
/// dependable than word timings, which tend to stretch a word across a pause.
public enum SilenceDetector {
    /// Returns quiet stretches at least `minimum` seconds long, on the screen recording's clock.
    public static func silences(project: Project, folder: URL, minimum: Double = 1.0) async throws -> [Cut] {
        guard let source = await ProjectStore.speechSource(project, folder: folder) else { throw TranscribeError.noAudio }
        let levels = try await loudness(of: source.url)
        guard levels.count > 50 else { return [] }

        // Quiet is judged against this recording: the hush between words sits
        // near the bottom of the range, speech near the top.
        let sorted = levels.sorted()
        let floor = sorted[sorted.count / 10]
        let speech = sorted[sorted.count * 95 / 100]
        guard speech - floor > 12 else { return [] } // no clear difference: nothing to call a pause
        let threshold = floor + (speech - floor) * 0.3

        var result: [Cut] = []
        var runStart: Int?
        func close(_ end: Int) {
            guard let s = runStart else { return }
            let a = Double(s) * window + source.offset
            let b = Double(end) * window + source.offset
            if b - a >= minimum { result.append(Cut(start: max(0, a), end: min(project.duration, b))) }
            runStart = nil
        }
        for (i, level) in levels.enumerated() {
            if level < threshold {
                if runStart == nil { runStart = i }
            } else {
                close(i)
            }
        }
        close(levels.count)
        return result
    }

    static let window = 0.02

    /// Loudness in decibels for every 20 ms of the file.
    private static func loudness(of url: URL) async throws -> [Double] {
        let samples = try await AudioSamples.read(url)
        let perWindow = Int(AudioSamples.rate * window)
        var levels: [Double] = []
        levels.reserveCapacity(samples.count / perWindow)
        var index = 0
        while index + perWindow <= samples.count {
            var sum = 0.0
            for i in index..<(index + perWindow) { sum += Double(samples[i]) * Double(samples[i]) }
            levels.append(10 * log10(max(sum / Double(perWindow), 1e-10)))
            index += perWindow
        }
        return levels
    }
}

// MARK: - Audio

/// Decodes the sound of any media file to plain samples: mono, 16 kHz,
/// which is what both the speech model and the pause finder want.
public enum AudioSamples {
    public static let rate = 16_000.0

    public static func read(_ url: URL) async throws -> [Float] {
        let asset = AVURLAsset(url: url)
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { throw TranscribeError.noAudio }
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: rate,
            AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw TranscribeError.failed("could not read the sound") }
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? TranscribeError.failed("could not read the sound") }

        var samples: [Float] = []
        if let seconds = try? await asset.load(.duration).seconds, seconds.isFinite {
            samples.reserveCapacity(Int(seconds * rate) + 1024)
        }
        while let sample = output.copyNextSampleBuffer() {
            guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
            let length = CMBlockBufferGetDataLength(block)
            let count = length / MemoryLayout<Float>.size
            guard count > 0 else { continue }
            let start = samples.count
            samples.append(contentsOf: repeatElement(0, count: count))
            let status = samples.withUnsafeMutableBytes { raw -> OSStatus in
                guard let base = raw.baseAddress else { return -1 }
                return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count * MemoryLayout<Float>.size,
                                                  destination: base + start * MemoryLayout<Float>.size)
            }
            if status != kCMBlockBufferNoErr { samples.removeLast(count) }
        }
        if reader.status == .failed { throw reader.error ?? TranscribeError.failed("could not read the sound") }
        return samples
    }
}
