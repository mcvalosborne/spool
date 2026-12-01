import Foundation
@preconcurrency import AVFoundation
import CoreImage
import CoreVideo

/// The project settings the compositor reads for each frame. The editor keeps
/// one of these alive and swaps the project in as sliders move, so the preview
/// updates without rebuilding the player.
public final class RenderState: @unchecked Sendable {
    private let lock = NSLock()
    private var _project: Project
    private var _cursor: CursorTrack?
    private var _captions: [CaptionCue] = []

    public init(project: Project, cursor: CursorTrack?, captions: [CaptionCue] = []) {
        _project = project
        _cursor = cursor
        _captions = captions
    }

    /// Caption lines to draw when the style asks for burned-in captions.
    public var captions: [CaptionCue] {
        get {
            lock.lock()
            defer { lock.unlock() }
            return _captions
        }
        set {
            lock.lock()
            _captions = newValue
            lock.unlock()
        }
    }

    public func snapshot() -> (Project, CursorTrack?) {
        lock.lock()
        defer { lock.unlock() }
        return (_project, _cursor)
    }

    public func update(project: Project) {
        lock.lock()
        _project = project
        lock.unlock()
    }
}

final class SpoolInstruction: NSObject, AVVideoCompositionInstructionProtocol {
    let timeRange: CMTimeRange
    let enablePostProcessing = false
    let containsTweening = true
    let requiredSourceTrackIDs: [NSValue]?
    let passthroughTrackID: CMPersistentTrackID = kCMPersistentTrackID_Invalid

    let screenTrackID: CMPersistentTrackID?
    let cameraTrackID: CMPersistentTrackID?
    let state: RenderState
    /// The kept stretch these frames come from; it maps composition time to the recording's clock.
    let piece: KeptRange

    /// Time on the screen recording's clock for a composition time.
    func sourceTime(_ compositionSeconds: Double) -> Double {
        piece.start + (compositionSeconds - piece.playStart) * piece.rate
    }

    init(timeRange: CMTimeRange, screenTrackID: CMPersistentTrackID?, cameraTrackID: CMPersistentTrackID?,
         state: RenderState, piece: KeptRange) {
        self.timeRange = timeRange
        self.screenTrackID = screenTrackID
        self.cameraTrackID = cameraTrackID
        self.state = state
        self.piece = piece
        self.requiredSourceTrackIDs = [screenTrackID, cameraTrackID].compactMap { $0 }.map { NSNumber(value: $0) }
    }
}

public enum CompositorError: Error, LocalizedError {
    case badInstruction
    case noOutputBuffer
    case noVideo

    public var errorDescription: String? {
        switch self {
        case .badInstruction: return "The video composition is not a Spool composition."
        case .noOutputBuffer: return "Could not allocate an output frame."
        case .noVideo: return "This project has no screen or camera recording."
        }
    }
}

public final class SpoolCompositor: NSObject, AVVideoCompositing, @unchecked Sendable {
    private static let attributes: [String: any Sendable] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferMetalCompatibilityKey as String: true,
    ]

    public let sourcePixelBufferAttributes: [String: any Sendable]? = SpoolCompositor.attributes
    public let requiredPixelBufferAttributesForRenderContext: [String: any Sendable] = SpoolCompositor.attributes

    private let queue = DispatchQueue(label: "app.spool.compositor", qos: .userInitiated)

    public func renderContextChanged(_ newRenderContext: AVVideoCompositionRenderContext) {}

    public func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        queue.async {
            guard let instruction = request.videoCompositionInstruction as? SpoolInstruction else {
                request.finish(with: CompositorError.badInstruction)
                return
            }
            guard let output = request.renderContext.newPixelBuffer() else {
                request.finish(with: CompositorError.noOutputBuffer)
                return
            }
            let screen = instruction.screenTrackID
                .flatMap { request.sourceFrame(byTrackID: $0) }
                .map { CIImage(cvPixelBuffer: $0) }
            let camera = instruction.cameraTrackID
                .flatMap { request.sourceFrame(byTrackID: $0) }
                .map { CIImage(cvPixelBuffer: $0) }
            let (project, cursor) = instruction.state.snapshot()
            let t = instruction.sourceTime(request.compositionTime.seconds)
            let size = request.renderContext.size
            let image = FrameRenderer.shared.compose(screen: screen, camera: camera, t: t,
                                                     project: project, cursor: cursor, size: size,
                                                     captions: instruction.state.captions)
            FrameRenderer.shared.render(image, to: output)
            request.finish(withComposedVideoFrame: output)
        }
    }

    public func cancelAllPendingVideoCompositionRequests() {}
}

// MARK: - Building the timeline

public struct BuiltComposition: @unchecked Sendable {
    public let composition: AVMutableComposition
    public let videoComposition: AVMutableVideoComposition
    public let state: RenderState
    public let renderSize: CGSize
    public let hasAudio: Bool
    public let hasSystemAudio: Bool
}

public enum CompositionBuilder {
    private static func time(_ seconds: Double) -> CMTime {
        CMTime(seconds: seconds, preferredTimescale: 600)
    }

    /// Lines up screen, camera and audio on one timeline, honouring each
    /// file's start offset and the project's trim.
    public static func build(project: Project, folder: URL, state: RenderState,
                             renderSize: CGSize, fps: Int) async throws -> BuiltComposition {
        let composition = AVMutableComposition()
        let kept = project.keptRanges
        guard !kept.isEmpty else { throw CompositorError.noVideo }

        /// Adds one source file as one track, laying down each kept stretch in turn.
        func insert(_ ref: MediaRef?, _ type: AVMediaType) async throws -> CMPersistentTrackID? {
            guard let ref else { return nil }
            let url = folder.appendingPathComponent(ref.file)
            guard FileManager.default.fileExists(atPath: url.path) else { return nil }
            let asset = AVURLAsset(url: url)
            guard let source = try await asset.loadTracks(withMediaType: type).first else { return nil }
            let range = try await source.load(.timeRange)
            var track: AVMutableCompositionTrack?
            for piece in kept {
                // Sped-up stretches are silent: fast-forwarded sound is only noise.
                if type == .audio, piece.rate != 1 { continue }
                let sourceStart = max(range.start.seconds, piece.start - ref.offset)
                let sourceEnd = min(range.end.seconds, piece.end - ref.offset)
                guard sourceEnd - sourceStart > 0.02 else { continue }
                if track == nil {
                    track = composition.addMutableTrack(withMediaType: type,
                                                        preferredTrackID: kCMPersistentTrackID_Invalid)
                }
                guard let track else { return nil }
                let at = piece.playStart + max(0, sourceStart + ref.offset - piece.start) / piece.rate
                let length = time(sourceEnd - sourceStart)
                try track.insertTimeRange(CMTimeRange(start: time(sourceStart), duration: length), of: source, at: time(at))
                if piece.rate != 1 {
                    // Pieces go in from first to last, so squeezing this one moves nothing that is already placed.
                    track.scaleTimeRange(CMTimeRange(start: time(at), duration: length),
                                         toDuration: time((sourceEnd - sourceStart) / piece.rate))
                }
            }
            return track?.trackID
        }

        let screenID = try await insert(project.screen, .video)
        let cameraID = try await insert(project.camera, .video)
        guard screenID != nil || cameraID != nil else { throw CompositorError.noVideo }

        let micID = try await insert(project.micAudio, .audio)
        let systemID = try await insert(project.systemAudio, .audio)
        // Screen or camera files may carry their own audio (imports, older recordings).
        let screenAudioID = try await insert(project.screen, .audio)
        let cameraAudioID = project.micAudio == nil ? try await insert(project.camera, .audio) : nil

        let videoComposition = AVMutableVideoComposition()
        videoComposition.customVideoCompositorClass = SpoolCompositor.self
        videoComposition.renderSize = renderSize
        videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(max(1, fps)))
        // One instruction per kept stretch, each knowing how far its frames are
        // from the recording's own clock. They must tile the timeline exactly.
        let total = composition.duration
        var instructions: [SpoolInstruction] = []
        for (index, piece) in kept.enumerated() {
            let start = time(piece.playStart)
            guard start < total else { break }
            let isLast = index == kept.count - 1
            let end = isLast ? total : min(total, time(kept[index + 1].playStart))
            guard end > start else { continue }
            instructions.append(SpoolInstruction(timeRange: CMTimeRange(start: start, end: end),
                                                 screenTrackID: screenID, cameraTrackID: cameraID,
                                                 state: state, piece: piece))
        }
        if let last = instructions.last, last.timeRange.end < total {
            instructions[instructions.count - 1] = SpoolInstruction(
                timeRange: CMTimeRange(start: last.timeRange.start, end: total),
                screenTrackID: screenID, cameraTrackID: cameraID, state: state, piece: last.piece)
        }
        videoComposition.instructions = instructions

        let audioIDs = [micID, systemID, screenAudioID, cameraAudioID].compactMap { $0 }
        return BuiltComposition(composition: composition, videoComposition: videoComposition, state: state,
                                renderSize: renderSize, hasAudio: !audioIDs.isEmpty,
                                hasSystemAudio: systemID != nil || screenAudioID != nil)
    }
}
