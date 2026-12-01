import Foundation
import AVFoundation
import CoreImage
import ImageIO
import UniformTypeIdentifiers
import SpoolCore
import ScreenCaptureKit

// spoolctl: a headless way to exercise Spool's renderer and exporter.
// Used for automated checks; the app itself never needs it.

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

func run(_ tool: String, _ args: [String]) throws {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: tool)
    p.arguments = args
    p.standardOutput = FileHandle.nullDevice
    let err = Pipe()
    p.standardError = err
    try p.run()
    let data = err.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    if p.terminationStatus != 0 {
        fail("\(tool) failed: \(String(data: data, encoding: .utf8) ?? "")")
    }
}

func writePNG(_ image: CGImage, to url: URL) {
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fail("cannot create \(url.path)")
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) { fail("cannot write \(url.path)") }
}

/// Builds a fake recording with ffmpeg: a mostly still "app window", a test
/// pattern standing in for the camera, a tone for the mic, and a pointer path
/// with three clicks.
func synth(folder: URL, seconds: Double) throws {
    guard let ffmpeg = Exporter.ffmpegURL else { fail("synth needs ffmpeg") }
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let d = String(seconds)
    let screenFilter = [
        "color=c=0xF7F8F9:s=2560x1600:r=60:d=\(d)",
        "drawbox=x=0:y=0:w=2560:h=90:color=0xE4E7EC:t=fill",
        "drawbox=x=0:y=90:w=420:h=1510:color=0xEEF0F4:t=fill",
        "drawbox=x=60:y=180:w=300:h=44:color=0xC9D3FF:t=fill",
        "drawbox=x=60:y=260:w=240:h=20:color=0xC2C7D0:t=fill",
        "drawbox=x=60:y=310:w=200:h=20:color=0xC2C7D0:t=fill",
        "drawbox=x=520:y=180:w=600:h=40:color=0x2B2F36:t=fill",
        "drawbox=x=520:y=300:w=580:h=300:color=0xFFFFFF:t=fill",
        "drawbox=x=1160:y=300:w=580:h=300:color=0xFFFFFF:t=fill",
        "drawbox=x=1800:y=300:w=580:h=300:color=0xFFFFFF:t=fill",
        "drawbox=x=520:y=680:w=1860:h=760:color=0xFFFFFF:t=fill",
        "drawbox=x=640:y=1100:w=160:h=280:color=0xC9D3FF:t=fill",
        "drawbox=x=900:y=980:w=160:h=400:color=0xC9D3FF:t=fill",
        "drawbox=x=1160:y=860:w=160:h=520:color=0x4C63F0:t=fill",
        "drawbox=x=1420:y=1040:w=160:h=340:color=0xC9D3FF:t=fill",
        "drawgrid=x=520:y=680:w=1860:h=95:color=0xE6E8EB@0.6:t=2",
    ].joined(separator: ",")
    try run(ffmpeg.path, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", screenFilter,
                          "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", "-preset", "fast",
                          folder.appendingPathComponent("screen.mov").path])
    try run(ffmpeg.path, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=\(d)",
                          "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-preset", "fast",
                          folder.appendingPathComponent("camera.mov").path])
    try run(ffmpeg.path, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=220:d=\(d)",
                          "-c:a", "aac", "-b:a", "96k", folder.appendingPathComponent("mic.m4a").path])

    var track = CursorTrack()
    var t = 0.0
    while t <= seconds {
        // A slow figure-of-eight, pausing near the chart.
        let x = 0.5 + 0.3 * sin(t * 0.9)
        let y = 0.55 + 0.25 * sin(t * 1.8)
        track.samples.append(.init(t: t, x: x, y: y))
        t += 1.0 / 60.0
    }
    for ct in [2.0, 2.8, seconds - 2.0] where ct > 0 && ct < seconds {
        let p = track.position(at: ct)!
        track.clicks.append(.init(t: ct, x: Double(p.x), y: Double(p.y)))
    }
    try ProjectStore.saveCursor(track, to: folder)

    var project = Project(title: "Synthetic test")
    project.duration = seconds
    project.screen = MediaRef(file: "screen.mov", width: 2560, height: 1600)
    project.camera = MediaRef(file: "camera.mov", offset: 0.1, width: 1280, height: 720)
    project.micAudio = MediaRef(file: "mic.m4a", offset: 0.05)
    project.cursorFile = "cursor.json"
    project.zooms = track.autoZooms(duration: seconds)
    try ProjectStore.save(project, to: folder)
    print("synthetic project at \(folder.path) with \(project.zooms.count) zoom(s)")
}

func frame(folder: URL, t: Double, out: URL, shortSide: Int) async throws {
    let project = try ProjectStore.load(folder)
    let cursor = ProjectStore.loadCursor(project, folder: folder)
    var captions: [CaptionCue] = []
    if project.style.captionsBurnIn, let transcript = ProjectStore.loadTranscript(project, folder: folder) {
        captions = Captions.cues(transcript: transcript, project: project)
    }
    let state = RenderState(project: project, cursor: cursor, captions: captions)
    let size = project.outputSize(shortSide: shortSide)
    let built = try await CompositionBuilder.build(project: project, folder: folder, state: state,
                                                   renderSize: size, fps: 30)
    let gen = AVAssetImageGenerator(asset: built.composition)
    gen.videoComposition = built.videoComposition
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    let (image, _) = try await gen.image(at: CMTime(seconds: t, preferredTimescale: 600))
    writePNG(image, to: out)
    print("wrote \(out.path) \(image.width)x\(image.height)")
}

func export(folder: URL, out: URL, presetID: String, noFFmpeg: Bool) async throws {
    let project = try ProjectStore.load(folder)
    guard var preset = ExportPreset.all.first(where: { $0.id == presetID }) else {
        fail("unknown preset \(presetID); use one of \(ExportPreset.all.map(\.id))")
    }
    if noFFmpeg { preset.compact = false }
    let started = Date()
    let result = try await Exporter.export(project: project, folder: folder, to: out, preset: preset) { _ in }
    let secs = Date().timeIntervalSince(started)
    let kbps = Double(result.sizeBytes) * 8 / max(0.001, result.duration) / 1000
    print(String(format: "exported %@ %dx%d %.1fs %@ (%.0f kbps) in %.1fs ffmpeg=%@",
                 out.lastPathComponent, result.width, result.height, result.duration,
                 formatBytes(result.sizeBytes), kbps, secs, result.usedFFmpeg ? "yes" : "no"))
}

func setStyle(folder: URL, pairs: [String]) throws {
    var project = try ProjectStore.load(folder)
    for pair in pairs {
        let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
        guard parts.count == 2 else { fail("expected key=value, got \(pair)") }
        let (k, v) = (parts[0], parts[1])
        switch k {
        case "background": project.style.backgroundID = v
        case "motion": project.style.backgroundMotion = v == "true"
        case "padding": project.style.padding = Double(v) ?? project.style.padding
        case "radius": project.style.cornerRadius = Double(v) ?? project.style.cornerRadius
        case "shadow": project.style.shadow = Double(v) ?? project.style.shadow
        case "aspect": project.style.aspect = CanvasAspect(rawValue: v) ?? project.style.aspect
        case "camera": project.style.cameraShape = CameraShape(rawValue: v) ?? project.style.cameraShape
        case "cameraSize": project.style.cameraSize = Double(v) ?? project.style.cameraSize
        case "corner": project.style.cameraCorner = Corner(rawValue: v) ?? project.style.cameraCorner
        case "trimStart": project.trimStart = Double(v) ?? 0
        case "trimEnd": project.trimEnd = Double(v)
        case "cut":
            let parts = v.split(separator: "-").compactMap { Double($0) }
            if v == "none" { project.cuts = [] } else if parts.count == 2 { project.addCut(start: parts[0], end: parts[1]) }
        case "zooms": if v == "none" { project.zooms = [] }
        case "captions": project.style.captionsBurnIn = v == "true"
        case "layout":
            // layout=2-6@sideBySide or layout=0-3@cameraFull; layout=none clears.
            let halves = v.split(separator: "@")
            let ends = (halves.first ?? "").split(separator: "-").compactMap { Double($0) }
            if v == "none" { project.layouts = [] } else if ends.count == 2, halves.count > 1,
                                                             let kind = CameraLayout(rawValue: String(halves[1])) {
                project.addLayout(start: ends[0], end: ends[1], layout: kind)
            }
        case "speed":
            // speed=3-6@4 plays seconds 3 to 6 at 4×; speed=none clears.
            let halves = v.split(separator: "@")
            let ends = (halves.first ?? "").split(separator: "-").compactMap { Double($0) }
            if v == "none" { project.speeds = [] } else if ends.count == 2 {
                project.addSpeed(start: ends[0], end: ends[1], rate: halves.count > 1 ? Double(halves[1]) ?? 3 : 3)
            }
        case "loupe":
            // loupe=2-6 adds a 2× loupe; loupe=2-6@3 sets 3×; loupe=2-6@3@0.3 also sets the size; loupe=none clears.
            let parts = v.split(separator: "@")
            let ends = (parts.first ?? "").split(separator: "-").compactMap { Double($0) }
            if v == "none" { project.loupes = [] } else if ends.count == 2 {
                project.addLoupe(start: ends[0], end: ends[1],
                                 magnification: parts.count > 1 ? Double(parts[1]) ?? 2 : 2,
                                 size: parts.count > 2 ? Double(parts[2]) ?? LoupeSegment.defaultSize : LoupeSegment.defaultSize)
            }
        case "click": project.style.clickEffect = ClickEffect(rawValue: v) ?? project.style.clickEffect
        case "clickColor": project.style.clickColor = ClickColor(rawValue: v) ?? project.style.clickColor
        case "drawsPointer": project.drawsPointer = v == "true"
        case "pointer": project.style.pointerShape = PointerShape(rawValue: v) ?? project.style.pointerShape
        case "pointerSize": project.style.pointerSize = Double(v) ?? project.style.pointerSize
        default: fail("unknown key \(k)")
        }
    }
    try ProjectStore.save(project, to: folder)
}

/// Records the main display for a few seconds. Needs Screen Recording permission
/// for whatever app launched this tool (Terminal, Ghostty, ...).
@MainActor
func capture(seconds: Double, camera: Bool, mic: Bool) async throws {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first else { fail("no display") }
    let cam = camera ? Devices.cameras().first : nil
    if camera, cam != nil, !(await Devices.requestAccess(.video)) { fail("no camera permission") }
    if mic, !(await Devices.requestAccess(.audio)) { fail("no microphone permission") }
    let options = RecordingOptions(title: "Capture test", target: .display(display), camera: cam,
                                   micDeviceID: mic ? "" : nil, systemAudio: false)
    let session = try RecordingSession(options: options)
    try await session.start()
    print("recording \(display.width)x\(display.height) for \(seconds)s ...")
    try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
    let folder = try await session.stop()
    let project = try ProjectStore.load(folder)
    print("saved \(folder.path)")
    print(String(format: "duration %.2fs screen %dx%d camera=%@ mic=%@ zooms=%d size=%@",
                 project.duration, project.screen?.width ?? 0, project.screen?.height ?? 0,
                 project.camera != nil ? String(format: "yes(offset %.3f)", project.camera!.offset) : "no",
                 project.micAudio != nil ? String(format: "yes(offset %.3f)", project.micAudio!.offset) : "no",
                 project.zooms.count, formatBytes(ProjectStore.folderSize(folder))))
}

let args = Array(CommandLine.arguments.dropFirst())
guard let command = args.first else {
    fail("""
    usage:
      spoolctl synth <folder> [seconds]
      spoolctl frame <folder> <seconds> <out.png> [shortSide]
      spoolctl export <folder> <out.mp4> [share|light|crisp] [--no-ffmpeg]
      spoolctl set <folder> key=value ...
      spoolctl capture <seconds> [--camera] [--mic]   (saves under $SPOOL_HOME or ~/Movies/Spool)
      spoolctl icon <out.png> <pixels>
      spoolctl share <folder> [preset]   (needs SPOOL_SERVER and SPOOL_TOKEN in the environment)
    """)
}

/// Exports a project and uploads it to a share site, the same steps the app takes.
func share(folder: URL, presetID: String) async throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["SPOOL_SERVER"], let token = env["SPOOL_TOKEN"] else {
        fail("set SPOOL_SERVER and SPOOL_TOKEN")
    }
    let client = try ShareClient(serverURL: server, token: token)
    try await client.health()
    let project = try ProjectStore.load(folder)
    let preset = ExportPreset.all.first { $0.id == presetID } ?? .share
    let work = FileManager.default.temporaryDirectory.appendingPathComponent("spoolctl-share-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: work) }
    let video = work.appendingPathComponent("video.mp4")
    let poster = work.appendingPathComponent("poster.jpg")
    let result = try await Exporter.export(project: project, folder: folder, to: video, preset: preset) { _ in }
    let hasPoster = await Poster.write(from: video, to: poster)
    let created = try await client.create(title: project.title, duration: result.duration, width: result.width,
                                          height: result.height, sizeBytes: result.sizeBytes, hasPoster: hasPoster)
    try await client.upload(file: video, contentType: "video/mp4", to: created.upload) { _ in }
    if hasPoster, let target = created.posterUpload {
        try await client.upload(file: poster, contentType: "image/jpeg", to: target) { _ in }
    }
    try await client.complete(id: created.id)
    print("shared \(formatBytes(result.sizeBytes)) \(result.width)x\(result.height) id=\(created.id) url=\(created.shareUrl)")
}

/// Draws the app icon: a film spool on a warm gradient tile.
func icon(out: URL, pixels: Int) throws {
    let s = CGFloat(pixels)
    guard let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
                              space: sRGBColorSpace, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
        fail("could not create a drawing context")
    }
    func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
        CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255, alpha: a)
    }
    // macOS icons sit on a rounded tile inset from the canvas edge.
    let tile = CGRect(x: 0, y: 0, width: s, height: s).insetBy(dx: s * 0.098, dy: s * 0.098)
    let path = CGPath(roundedRect: tile, cornerWidth: tile.width * 0.225, cornerHeight: tile.width * 0.225, transform: nil)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.012), blur: s * 0.03, color: color(0x000000, 0.35))
    ctx.addPath(path)
    ctx.setFillColor(color(0xFF6A3D))
    ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()
    let gradient = CGGradient(colorsSpace: sRGBColorSpace, colors: [color(0xFF8A4C), color(0xE8452C)] as CFArray,
                              locations: [0, 1])!
    ctx.drawLinearGradient(gradient, start: CGPoint(x: tile.minX, y: tile.maxY),
                           end: CGPoint(x: tile.maxX, y: tile.minY), options: [])
    ctx.restoreGState()

    let c = CGPoint(x: s / 2, y: s / 2)
    let r = tile.width * 0.33
    ctx.setFillColor(color(0x1A0B05))
    ctx.fillEllipse(in: CGRect(x: c.x - r, y: c.y - r, width: r * 2, height: r * 2))
    // Five holes around the hub, like a film reel.
    ctx.setFillColor(color(0xFF7A45))
    let hole = r * 0.2
    for i in 0..<5 {
        let a = CGFloat(i) / 5 * 2 * .pi + .pi / 2
        let p = CGPoint(x: c.x + cos(a) * r * 0.58, y: c.y + sin(a) * r * 0.58)
        ctx.fillEllipse(in: CGRect(x: p.x - hole, y: p.y - hole, width: hole * 2, height: hole * 2))
    }
    ctx.setFillColor(color(0xFFFFFF))
    let hub = r * 0.17
    ctx.fillEllipse(in: CGRect(x: c.x - hub, y: c.y - hub, width: hub * 2, height: hub * 2))

    guard let image = ctx.makeImage(),
          let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fail("could not write the icon")
    }
    CGImageDestinationAddImage(dest, image, nil)
    guard CGImageDestinationFinalize(dest) else { fail("could not write the icon") }
}

do {
    switch command {
    case "tags":
        // Runs on-device tag suggestions on a JSON file:
        // {"tags":[{"id","name","description"}], "cues":[[start,end,"text"], ...]}
        guard args.count >= 2 else { fail("tags <file.json>") }
        struct Input: Decodable { let tags: [SiteTag]; let cues: [[AnyCodableCue]] }
        struct AnyCodableCue: Decodable {
            let n: Double?; let s: String?
            init(from d: Decoder) throws {
                let c = try d.singleValueContainer()
                n = try? c.decode(Double.self); s = try? c.decode(String.self)
            }
        }
        let input = try JSONDecoder().decode(Input.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
        let cues = input.cues.compactMap { r -> (start: Double, end: Double, text: String)? in
            guard r.count >= 3, let a = r[0].n, let b = r[1].n, let t = r[2].s else { return nil }
            return (a, b, t)
        }
        print("on-device model available:", TagSuggest.isAvailable)
        let started = Date()
        let found = await TagSuggest.suggest(cues: cues, tags: input.tags)
        let names = Dictionary(uniqueKeysWithValues: input.tags.map { ($0.id, $0.name) })
        for m in found { print(String(format: "%6.1f-%6.1f  %@  %@", m.start, m.end, names[m.tagId] ?? "?", m.quote)) }
        print(String(format: "%d moments in %.1f s", found.count, Date().timeIntervalSince(started)))
        let ideas = await TagSuggest.topics(cues: cues, existing: input.tags)
        for t in ideas { print("topic:", t.name, "|", t.description) }
    case "chapters":
        // Prints the caption lines and suggested chapters for a transcribed project.
        guard args.count >= 2 else { fail("chapters <folder>") }
        let folder = URL(fileURLWithPath: args[1])
        let project = try ProjectStore.load(folder)
        guard let transcript = ProjectStore.loadTranscript(project, folder: folder) else { fail("no transcript") }
        let cues = Captions.cues(transcript: transcript, project: project)
        print("\(cues.count) caption lines")
        for cue in cues.prefix(8) { print(String(format: "  %6.2f-%6.2f  %@", cue.start, cue.end, cue.text)) }
        for chapter in await Chapters.suggest(transcript: transcript, project: project) {
            print("chapter \(formatTime(project.playTime(atSource: chapter.time)))  \(chapter.title)")
        }
    case "synth":
        guard args.count >= 2 else { fail("synth <folder> [seconds]") }
        try synth(folder: URL(fileURLWithPath: args[1]), seconds: args.count > 2 ? Double(args[2]) ?? 8 : 8)
    case "frame":
        guard args.count >= 4, let t = Double(args[2]) else { fail("frame <folder> <seconds> <out.png> [shortSide]") }
        try await frame(folder: URL(fileURLWithPath: args[1]), t: t, out: URL(fileURLWithPath: args[3]),
                        shortSide: args.count > 4 ? Int(args[4]) ?? 1080 : 1080)
    case "export":
        guard args.count >= 3 else { fail("export <folder> <out.mp4> [preset] [--no-ffmpeg]") }
        let rest = args.dropFirst(3)
        try await export(folder: URL(fileURLWithPath: args[1]), out: URL(fileURLWithPath: args[2]),
                         presetID: rest.first { !$0.hasPrefix("--") } ?? "share",
                         noFFmpeg: rest.contains("--no-ffmpeg"))
    case "set":
        guard args.count >= 3 else { fail("set <folder> key=value ...") }
        try setStyle(folder: URL(fileURLWithPath: args[1]), pairs: Array(args.dropFirst(2)))
    case "capture":
        guard args.count >= 2, let secs = Double(args[1]) else { fail("capture <seconds> [--camera] [--mic]") }
        try await capture(seconds: secs, camera: args.contains("--camera"), mic: args.contains("--mic"))
    case "share":
        guard args.count >= 2 else { fail("share <folder> [preset]") }
        try await share(folder: URL(fileURLWithPath: args[1]), presetID: args.count > 2 ? args[2] : "share")
    case "zoomcheck":
        guard args.count >= 2 else { fail("zoomcheck <folder>") }
        let folder = URL(fileURLWithPath: args[1])
        let project = try ProjectStore.load(folder)
        let cursor = ProjectStore.loadCursor(project, folder: folder)
        var maxStep = 0.0, maxJerk = 0.0, moving = 0, frames = 0
        var prev: CGPoint?, prevStep = 0.0
        for i in 0..<Int(project.duration * 60) {
            let z = zoomState(at: Double(i) / 60, zooms: project.zooms, cursor: cursor)
            guard z.amount > 0 else { prev = nil; prevStep = 0; continue }
            frames += 1
            if let p = prev {
                let step = hypot(Double(z.focus.x - p.x), Double(z.focus.y - p.y))
                maxStep = max(maxStep, step)
                maxJerk = max(maxJerk, abs(step - prevStep))
                if step > 0.0002 { moving += 1 }
                prevStep = step
            }
            prev = z.focus
        }
        // The earlier behaviour, for comparison: follow a smoothed pointer directly.
        var oldMax = 0.0, oldJerk = 0.0, oldMoving = 0, oldPrevStep = 0.0
        var oldPrev: CGPoint?
        for i in 0..<Int(project.duration * 60) {
            let t = Double(i) / 60
            guard project.zooms.contains(where: { t > $0.start && t < $0.end }),
                  let p = cursor?.smoothedPosition(at: t) else { oldPrev = nil; oldPrevStep = 0; continue }
            if let q = oldPrev {
                let step = hypot(Double(p.x - q.x), Double(p.y - q.y))
                oldMax = max(oldMax, step)
                oldJerk = max(oldJerk, abs(step - oldPrevStep))
                if step > 0.0002 { oldMoving += 1 }
                oldPrevStep = step
            }
            oldPrev = p
        }
        print(String(format: "before: moving=%.0f%% max step/frame=%.4f max change in step=%.5f",
                     frames > 0 ? Double(oldMoving) / Double(frames) * 100 : 0, oldMax, oldJerk))
        print(String(format: "zooms=%d zoomed frames=%d moving=%.0f%% max step/frame=%.4f max change in step=%.5f",
                     project.zooms.count, frames, frames > 0 ? Double(moving) / Double(frames) * 100 : 0, maxStep, maxJerk))
    case "transcribe":
        guard args.count >= 2 else { fail("transcribe <folder> [model]") }
        let folder = URL(fileURLWithPath: args[1])
        var project = try ProjectStore.load(folder)
        let started = Date()
        let useCLI = args.contains("--cli")
        let show: @Sendable (Double) -> Void = { p in
            FileHandle.standardError.write(String(format: "\r%.0f%%", p * 100).data(using: .utf8)!)
        }
        let transcript = useCLI
            ? try await Transcriber.transcribeWithCLI(project: project, folder: folder, progress: show)
            : try await Transcriber.transcribe(project: project, folder: folder,
                                               stage: { print("\n" + $0) }, progress: show)
        try ProjectStore.saveTranscript(transcript, to: folder)
        project.transcriptFile = ProjectStore.transcriptFile
        try ProjectStore.save(project, to: folder)
        let fillers = transcript.words.filter { Transcript.fillers.contains($0.bare) }.count
        print(String(format: "\n%d words, %d filler words, language %@, %.0fs of audio in %.0fs", transcript.words.count,
                     fillers, transcript.language ?? "?", project.duration, Date().timeIntervalSince(started)))
        print(transcript.words.prefix(40).map(\.text).joined(separator: " "))
    case "silences":
        guard args.count >= 2 else { fail("silences <folder>") }
        let folder = URL(fileURLWithPath: args[1])
        let project = try ProjectStore.load(folder)
        let quiet = try await SilenceDetector.silences(project: project, folder: folder)
        let total = quiet.reduce(0) { $0 + ($1.end - $1.start) }
        print(String(format: "%d pauses of 1s or more, %.1fs in total of %.0fs", quiet.count, total, project.duration))
        if let transcript = ProjectStore.loadTranscript(project, folder: folder) {
            let inside = transcript.words.filter { w in quiet.contains { w.middle > $0.start + 0.25 && w.middle < $0.end - 0.25 } }
            print("words whose middle falls inside a pause (after the 0.25s margin): \(inside.count) " +
                  inside.prefix(12).map { String(format: "%@@%.1f", $0.text, $0.middle) }.joined(separator: " "))
        }
        print(quiet.prefix(12).map { String(format: "%.1f-%.1f", $0.start, $0.end) }.joined(separator: " "))
    case "icon":
        guard args.count >= 3, let px = Int(args[2]) else { fail("icon <out.png> <pixels>") }
        try icon(out: URL(fileURLWithPath: args[1]), pixels: px)
    default:
        fail("unknown command \(command)")
    }
} catch {
    fail("error: \(error.localizedDescription)")
}
