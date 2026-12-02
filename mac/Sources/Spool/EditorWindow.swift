import SwiftUI
import AppKit
@preconcurrency import AVFoundation
import SpoolCore

struct EditorWindow: View {
    let folder: URL
    @StateObject private var model: EditorModel

    init(folder: URL) {
        self.folder = folder
        _model = StateObject(wrappedValue: EditorModel(folder: folder))
    }

    var body: some View {
        Group {
            if let error = model.loadError {
                VStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.system(size: 30, weight: .light))
                        .foregroundStyle(Theme.muted)
                        .accessibilityHidden(true)
                    Text(error)
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.text)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 420)
                    Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([folder]) }
                        .buttonStyle(SecondaryButtonStyle())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                EditorBody(model: model)
            }
        }
        .background(Theme.ground)
        .navigationTitle(model.project.title)
        .onDisappear { model.close() }
    }
}

private struct EditorBody: View {
    @ObservedObject var model: EditorModel
    @Environment(\.openSettings) private var openSettings
    @FocusState private var previewFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            topBar
            Divider().overlay(Theme.hairline)
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    PlayerView(player: model.player)
                        .padding(24)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .contentShape(Rectangle())
                        .onTapGesture {
                            previewFocused = true
                            model.togglePlay()
                        }
                        .focusable()
                        .focusEffectDisabled()
                        .focused($previewFocused)
                        .onKeyPress(.space) {
                            model.togglePlay()
                            return .handled
                        }
                        .accessibilityLabel("Preview")
                    Divider().overlay(Theme.hairline)
                    VStack(spacing: 10) {
                        Transport(model: model, playhead: model.playhead)
                        TimelineView(model: model, playhead: model.playhead)
                    }
                    .background(DeleteKeyMonitor { model.deleteSelectedSegment() })
                    .padding(.horizontal, 20)
                    .padding(.vertical, 12)
                    .background(Theme.panel)
                }
                Divider().overlay(Theme.hairline)
                SidePanel(model: model)
                    .frame(width: 320)
            }
        }
        .onAppear { previewFocused = true }
        .alert("Spool", isPresented: Binding(get: { model.message != nil }, set: { if !$0 { model.message = nil } })) {
            Button("OK") { model.message = nil }
        } message: {
            Text(model.message ?? "")
        }
        .alert("Set up your share site first", isPresented: $model.needsShareSetup) {
            Button("Open Settings") { openSettings() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Share links are hosted on a share site you run yourself (free, about half an hour to set up). Add its address in Settings and press Connect, then try again. You can still export the video as a file.")
        }
    }

    private var topBar: some View {
        HStack(spacing: 10) {
            TextField("Title", text: $model.project.title)
                .textFieldStyle(.plain)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(maxWidth: 320)
                .accessibilityLabel("Title")
            Text(formatTime(model.project.playDuration))
                .font(.system(size: 13).monospacedDigit())
                .foregroundStyle(Theme.muted)
            Spacer(minLength: 12)

            if let job = model.job {
                HStack(spacing: 10) {
                    Text(job.label).font(.system(size: 12)).foregroundStyle(Theme.text)
                    ProgressView(value: min(max(job.progress, 0), 1))
                        .progressViewStyle(.linear)
                        .tint(Theme.accent)
                        .frame(width: 160)
                    Text("\(Int((job.progress * 100).rounded()))%")
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.muted)
                        .frame(width: 36, alignment: .trailing)
                    Button("Cancel") { model.cancelJob() }
                        .buttonStyle(SecondaryButtonStyle())
                }
            } else {
                if let share = model.project.share {
                    HStack(spacing: 6) {
                        Image(systemName: "link").foregroundStyle(Theme.green).accessibilityHidden(true)
                        Text(Self.short(share.url))
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.text)
                            .lineLimit(1)
                            .truncationMode(.middle)
                            .frame(maxWidth: 220)
                            .help(share.url)
                    }
                    .padding(.horizontal, 10)
                    .frame(height: 32)
                    .background(Theme.panel, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.hairline))
                    Button(model.copied ? "Copied" : "Copy link") { model.copyLink() }
                        .buttonStyle(PrimaryButtonStyle())
                    PasswordButton(model: model, protected: share.hasPassword == true)
                    Button("Viewing data") { model.openInsights() }
                        .buttonStyle(SecondaryButtonStyle())
                        .help("Views, comments and link settings on your share site")
                    Menu {
                        Button("Export file…") { model.exportFile() }
                        Button("Upload again as a new link") { model.share() }
                    } label: {
                        Image(systemName: "ellipsis")
                            .frame(width: 20, height: 20)
                    }
                    .menuStyle(.borderlessButton)
                    .menuIndicator(.hidden)
                    .frame(width: 32, height: 32)
                    .accessibilityLabel("More")
                } else {
                    Button("Export file…") { model.exportFile() }
                        .buttonStyle(SecondaryButtonStyle())
                    Button {
                        model.share()
                    } label: {
                        Label("Share link", systemImage: "link")
                    }
                    .buttonStyle(PrimaryButtonStyle())
                }
            }
        }
        .padding(.horizontal, 20)
        .frame(height: 56)
        .background(Theme.panel)
    }

    private static func short(_ url: String) -> String {
        url.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
    }
}

// MARK: - Link password

private struct PasswordButton: View {
    @ObservedObject var model: EditorModel
    let protected: Bool
    @State private var open = false
    @State private var password = ""
    @State private var saving = false

    var body: some View {
        Button {
            password = ""
            open = true
        } label: {
            Label(protected ? "Password on" : "Add password", systemImage: protected ? "lock.fill" : "lock.open")
        }
        .buttonStyle(SecondaryButtonStyle())
        .help("Ask viewers for a password before they can watch")
        .popover(isPresented: $open, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 12) {
                Text(protected ? "This link asks for a password" : "Protect this link")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.text)
                Text("Viewers must type it before the video loads. Send it to them separately from the link.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                SecureField(protected ? "New password" : "Password", text: $password)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { save(password) }
                HStack {
                    if protected {
                        Button("Remove password") { save(nil) }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                    Spacer()
                    if saving { ProgressView().controlSize(.small) }
                    Button(protected ? "Change" : "Set password") { save(password) }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(password.trimmingCharacters(in: .whitespacesAndNewlines).count < 4)
                }
                .disabled(saving)
            }
            .padding(16)
            .frame(width: 320)
            .preferredColorScheme(.dark)
        }
    }

    private func save(_ value: String?) {
        if let value, value.trimmingCharacters(in: .whitespacesAndNewlines).count < 4 { return }
        saving = true
        Task {
            let ok = await model.setLinkPassword(value)
            saving = false
            if ok { open = false }
        }
    }
}

// MARK: - Transport

private struct Transport: View {
    @ObservedObject var model: EditorModel
    @ObservedObject var playhead: Playhead

    var body: some View {
        HStack(spacing: 12) {
            Button {
                model.togglePlay()
            } label: {
                Image(systemName: playhead.playing ? "pause.fill" : "play.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.onAccent)
                    .frame(width: 34, height: 34)
                    .background(Theme.accent, in: Circle())
            }
            .buttonStyle(.plain)
            .help(playhead.playing ? "Pause (Space)" : "Play (Space)")
            .accessibilityLabel(playhead.playing ? "Pause" : "Play")

            Text("\(formatTime(model.project.playTime(atSource: playhead.time))) / \(formatTime(model.project.playDuration))")
                .font(.system(size: 13).monospacedDigit())
                .foregroundStyle(Theme.text)

            Spacer()

            if model.cursor != nil {
                Button("Zoom on clicks") { model.autoZoom() }
                    .buttonStyle(SecondaryButtonStyle())
                    .help("Add a zoom around every click. Zooms you made yourself are kept.")
            }
            Button {
                model.addZoom()
            } label: {
                Label("Add zoom", systemImage: "plus.magnifyingglass")
            }
            .buttonStyle(SecondaryButtonStyle())
            .help("Add a zoom at the playhead")
            if model.cursor != nil {
                Button {
                    model.addLoupe()
                } label: {
                    Label("Add loupe", systemImage: "magnifyingglass.circle")
                }
                .buttonStyle(SecondaryButtonStyle())
                .help("Add a round magnifier that follows the pointer, starting at the playhead")
            }
        }
    }
}

// MARK: - Player

struct PlayerView: NSViewRepresentable {
    let player: AVPlayer

    func makeNSView(context: Context) -> PlayerNSView {
        let view = PlayerNSView()
        view.playerLayer.player = player
        return view
    }

    func updateNSView(_ nsView: PlayerNSView, context: Context) {
        if nsView.playerLayer.player !== player { nsView.playerLayer.player = player }
    }
}

final class PlayerNSView: NSView {
    let playerLayer = AVPlayerLayer()

    init() {
        super.init(frame: .zero)
        wantsLayer = true
        playerLayer.videoGravity = .resizeAspect
        layer?.addSublayer(playerLayer)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        playerLayer.frame = bounds
        CATransaction.commit()
    }
}

// MARK: - Side panel

private struct SidePanel: View {
    @ObservedObject var model: EditorModel
    @AppStorage("editor.sideTab") private var tab = "style"

    var body: some View {
        VStack(spacing: 0) {
            Picker("Panel", selection: $tab) {
                Text("Style").tag("style")
                Text("Transcript").tag("transcript")
                Text("Share page").tag("share")
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
            Divider().overlay(Theme.hairline)
            if tab == "transcript" {
                TranscriptPanel(model: model, playhead: model.playhead)
            } else if tab == "share" {
                SharePagePanel(model: model)
            } else {
                Inspector(model: model)
            }
        }
        .background(Theme.panel)
    }
}

// MARK: - Inspector

private struct Inspector: View {
    @ObservedObject var model: EditorModel

    private let swatchColumns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 4)

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if let id = model.selectedZoom, let zoom = model.project.zooms.first(where: { $0.id == id }) {
                    zoomSection(zoom)
                    Divider().overlay(Theme.hairline)
                }
                if let id = model.selectedLoupe, let loupe = model.project.loupes.first(where: { $0.id == id }) {
                    loupeSection(loupe)
                    Divider().overlay(Theme.hairline)
                }
                backgroundSection
                windowSection
                if model.project.camera != nil { cameraSection }
                if model.cursor != nil {
                    pointerSection
                }
                speedSection
                StyleDefaultsSection(style: $model.project.style)
                Divider().overlay(Theme.hairline)
                exportSection
            }
            .padding(18)
        }
        .background(Theme.panel)
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: title)
            content()
        }
    }

    private var backgroundSection: some View {
        section("Background") {
            if let brand = model.brandBackground {
                let selected = model.project.style.backgroundID == BackgroundPreset.brandID
                Button {
                    model.useBrandBackground(brand)
                } label: {
                    HStack(spacing: 10) {
                        BackgroundSwatch(preset: brand)
                            .frame(width: 56, height: 32)
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Your brand").font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.text)
                            Text(brand.name == "Your brand" ? "From your share site" : brand.name)
                                .font(.system(size: 11)).foregroundStyle(Theme.muted)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(6)
                    .contentShape(Rectangle())
                    .overlay(RoundedRectangle(cornerRadius: 8)
                        .strokeBorder(selected ? Theme.text : Theme.border, lineWidth: selected ? 2 : 1))
                }
                .buttonStyle(.plain)
                .help("Colours from Settings → Brand on your share site")
                .accessibilityLabel("Your brand background")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
            LazyVGrid(columns: swatchColumns, spacing: 8) {
                ForEach(BackgroundPreset.all) { preset in
                    let selected = model.project.style.backgroundID == preset.id
                    Button {
                        model.project.style.backgroundID = preset.id
                    } label: {
                        BackgroundSwatch(preset: preset)
                            .frame(height: 40)
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                            .overlay(RoundedRectangle(cornerRadius: 7)
                                .strokeBorder(selected ? Theme.text : Theme.border, lineWidth: selected ? 2 : 1))
                    }
                    .buttonStyle(.plain)
                    .help(preset.name)
                    .accessibilityLabel("\(preset.name) background")
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            ToggleRow(label: "Slow drift", isOn: $model.project.style.backgroundMotion)
            if model.project.style.backgroundMotion {
                Text("A moving background makes the file roughly twice as big.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .task { await model.refreshBrand() }
    }

    private var windowSection: some View {
        section("Frame") {
            HStack {
                Text("Shape").font(.system(size: 12)).foregroundStyle(Theme.muted)
                Spacer()
                Picker("Shape", selection: $model.project.style.aspect) {
                    ForEach(CanvasAspect.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }
                .labelsHidden()
                .frame(width: 150)
            }
            LabeledSlider(label: "Padding", value: $model.project.style.padding, range: 0...0.2)
            LabeledSlider(label: "Corner roundness", value: $model.project.style.cornerRadius, range: 0...0.06)
            LabeledSlider(label: "Shadow", value: $model.project.style.shadow, range: 0...1)
        }
    }

    private var cameraSection: some View {
        section("Camera") {
            Picker("Camera shape", selection: $model.project.style.cameraShape) {
                Text("Circle").tag(CameraShape.circle)
                Text("Rounded").tag(CameraShape.rounded)
                Text("Hidden").tag(CameraShape.hidden)
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            if model.project.style.cameraShape != .hidden {
                LabeledSlider(label: "Size", value: $model.project.style.cameraSize, range: 0.1...0.45)
                HStack {
                    Text("Position").font(.system(size: 12)).foregroundStyle(Theme.muted)
                    Spacer()
                    CornerPicker(corner: $model.project.style.cameraCorner)
                }
                ToggleRow(label: "Mirror", isOn: $model.project.style.cameraMirror)
                ToggleRow(label: "Shrink when zoomed in", isOn: $model.project.style.cameraShrinkOnZoom)
            }
            if model.project.screen != nil { layoutRows }
        }
    }

    @ViewBuilder private var layoutRows: some View {
        Text("Layouts")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.text)
            .padding(.top, 4)
        if model.project.layouts.isEmpty {
            Text("Switch to your face full screen for an intro, or put it beside the screen. Layouts slide in and out.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        ForEach(model.project.layouts) { segment in
            HStack(spacing: 8) {
                Button {
                    model.seek(to: segment.start)
                } label: {
                    Text("\(formatTime(segment.start)) to \(formatTime(segment.end))")
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Theme.text)
                }
                .buttonStyle(.plain)
                .help("Jump to this layout")
                Spacer()
                Picker("Layout", selection: Binding(
                    get: { model.project.layouts.first { $0.id == segment.id }?.layout ?? segment.layout },
                    set: { value in model.updateLayout(segment.id) { $0.layout = value } })) {
                    Text("Full camera").tag(CameraLayout.cameraFull)
                    Text("Side by side").tag(CameraLayout.sideBySide)
                }
                .labelsHidden()
                .frame(width: 118)
                Button {
                    model.deleteLayout(segment.id)
                } label: {
                    Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.muted)
                }
                .buttonStyle(.plain)
                .help("Back to the usual bubble")
                .accessibilityLabel("Remove layout at \(formatTime(segment.start))")
            }
        }
        HStack(spacing: 8) {
            Button("Full camera") { model.addLayout(.cameraFull) }
                .buttonStyle(SecondaryButtonStyle())
                .help("Your face fills the frame for four seconds from the playhead. Drag its ends on the timeline.")
            Button("Side by side") { model.addLayout(.sideBySide) }
                .buttonStyle(SecondaryButtonStyle())
                .help("Screen and camera next to each other for four seconds from the playhead.")
        }
    }

    private var speedSection: some View {
        section("Speed up") {
            if model.project.speeds.isEmpty {
                Text("Play typing, loading or waiting faster. Sound is muted while a stretch is sped up.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            ForEach(model.project.speeds) { range in
                HStack(spacing: 8) {
                    Button {
                        model.seek(to: range.start)
                    } label: {
                        Text("\(formatTime(range.start)) to \(formatTime(range.end))")
                            .font(.system(size: 12).monospacedDigit())
                            .foregroundStyle(Theme.text)
                    }
                    .buttonStyle(.plain)
                    .help("Jump to this stretch")
                    Spacer()
                    Picker("Speed", selection: Binding(
                        get: { model.project.speeds.first { $0.id == range.id }?.rate ?? range.rate },
                        set: { value in model.updateSpeed(range.id) { $0.rate = value } })) {
                        Text("2×").tag(2.0)
                        Text("3×").tag(3.0)
                        Text("4×").tag(4.0)
                        Text("6×").tag(6.0)
                    }
                    .labelsHidden()
                    .frame(width: 64)
                    Button {
                        model.deleteSpeed(range.id)
                    } label: {
                        Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Theme.muted)
                    }
                    .buttonStyle(.plain)
                    .help("Play at normal speed again")
                    .accessibilityLabel("Remove speed-up at \(formatTime(range.start))")
                }
            }
            HStack(spacing: 8) {
                Button("Quiet stretches") { model.speedUpQuietStretches() }
                    .buttonStyle(SecondaryButtonStyle())
                    .help("Find stretches of four seconds or more with no speech and play them at 3×")
                Button("At playhead") { model.addSpeedAtPlayhead() }
                    .buttonStyle(SecondaryButtonStyle())
                    .help("Speed up the next five seconds. Drag its ends on the timeline to adjust.")
            }
            if !model.project.speeds.isEmpty {
                ToggleRow(label: "Show a speed label", isOn: $model.project.style.speedBadge)
            }
        }
    }

    private var pointerSection: some View {
        section("Pointer and clicks") {
            ToggleRow(label: "Highlight clicks", isOn: $model.project.style.clickHighlight)
            if model.project.style.clickHighlight {
                Picker("Click effect", selection: $model.project.style.clickEffect) {
                    Text("Ring").tag(ClickEffect.ring)
                    Text("Pulse").tag(ClickEffect.pulse)
                    Text("Spotlight").tag(ClickEffect.spotlight)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                if model.project.style.clickEffect != .spotlight {
                    HStack(spacing: 8) {
                        Text("Colour").font(.system(size: 12)).foregroundStyle(Theme.muted)
                        Spacer()
                        ForEach(ClickColor.allCases, id: \.self) { color in
                            let selected = model.project.style.clickColor == color
                            Button {
                                model.project.style.clickColor = color
                            } label: {
                                Circle()
                                    .fill(Self.swatch(color))
                                    .frame(width: 18, height: 18)
                                    .overlay(Circle().strokeBorder(selected ? Theme.text : Theme.border, lineWidth: selected ? 2 : 1))
                            }
                            .buttonStyle(.plain)
                            .help(color.rawValue.capitalized)
                            .accessibilityLabel("\(color.rawValue.capitalized) clicks")
                            .accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }
                }
            }
            if model.project.drawsPointer {
                Picker("Pointer shape", selection: $model.project.style.pointerShape) {
                    Text("Arrow").tag(PointerShape.arrow)
                    Text("Dot").tag(PointerShape.dot)
                    Text("Ring").tag(PointerShape.ring)
                }
                .pickerStyle(.segmented)
                .labelsHidden()
                LabeledSlider(label: String(format: "Pointer size · %.1f×", model.project.style.pointerSize),
                              value: $model.project.style.pointerSize, range: 0.8...3)
                ToggleRow(label: "Smooth movement", isOn: $model.project.style.pointerSmooth)
                ToggleRow(label: "Hide when still", isOn: $model.project.style.pointerHideWhenIdle)
            } else {
                Text("This recording has the Mac's own pointer in the picture, so its size and shape can't change. New recordings let Spool draw the pointer (Settings › Recording).")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private static func swatch(_ color: ClickColor) -> Color {
        switch color {
        case .white: return .white
        case .orange: return Color(red: 1, green: 0.42, blue: 0.24)
        case .yellow: return Color(red: 1, green: 0.84, blue: 0.2)
        case .blue: return Color(red: 0.3, green: 0.55, blue: 1)
        }
    }

    private func zoomSection(_ zoom: ZoomSegment) -> some View {
        section("Selected zoom") {
            Text("\(formatTime(zoom.start)) to \(formatTime(zoom.end))")
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(Theme.muted)
            LabeledSlider(label: String(format: "Amount · %.1f×", zoom.scale),
                          value: zoomBinding(zoom, \.scale), range: 1.2...3.5)
            if model.cursor != nil {
                ToggleRow(label: "Follow the pointer", isOn: zoomBinding(zoom, \.followCursor))
            }
            if !zoom.followCursor || model.cursor == nil {
                LabeledSlider(label: "Focus left to right", value: zoomBinding(zoom, \.centerX), range: 0...1)
                LabeledSlider(label: "Focus top to bottom", value: zoomBinding(zoom, \.centerY), range: 0...1)
            }
            Button("Remove zoom", role: .destructive) { model.deleteZoom(zoom.id) }
                .help("Or select it on the timeline and press Delete")
                .buttonStyle(SecondaryButtonStyle())
        }
    }

    private func zoomBinding<T>(_ zoom: ZoomSegment, _ path: WritableKeyPath<ZoomSegment, T>) -> Binding<T> {
        Binding(
            get: { model.project.zooms.first { $0.id == zoom.id }?[keyPath: path] ?? zoom[keyPath: path] },
            set: { value in model.updateZoom(zoom.id) { $0[keyPath: path] = value } }
        )
    }

    private func loupeSection(_ loupe: LoupeSegment) -> some View {
        section("Selected loupe") {
            Text("\(formatTime(loupe.start)) to \(formatTime(loupe.end))")
                .font(.system(size: 12).monospacedDigit())
                .foregroundStyle(Theme.muted)
            LabeledSlider(label: String(format: "Magnification · %.1f×", loupe.magnification),
                          value: loupeBinding(loupe, \.magnification), range: 1.2...4)
            LabeledSlider(label: "Size · \(Int((loupe.size * 100).rounded()))%",
                          value: loupeBinding(loupe, \.size), range: 0.1...0.5)
            Button("Remove loupe", role: .destructive) { model.deleteLoupe(loupe.id) }
                .help("Or select it on the timeline and press Delete")
                .buttonStyle(SecondaryButtonStyle())
        }
    }

    private func loupeBinding<T>(_ loupe: LoupeSegment, _ path: WritableKeyPath<LoupeSegment, T>) -> Binding<T> {
        Binding(
            get: { model.project.loupes.first { $0.id == loupe.id }?[keyPath: path] ?? loupe[keyPath: path] },
            set: { value in model.updateLoupe(loupe.id) { $0[keyPath: path] = value } }
        )
    }

    private var exportSection: some View {
        section("Quality") {
            Picker("Quality", selection: $model.presetID) {
                ForEach(ExportPreset.all) { Text($0.name).tag($0.id) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            Text(model.preset.detail)
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
            let size = Exporter.outputSize(for: model.project, preset: model.preset)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("About \(formatBytes(Exporter.estimatedBytes(project: model.project, preset: model.preset)))")
                    .font(.system(size: 15, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Theme.text)
                Text("\(Int(size.width)) × \(Int(size.height))")
                    .font(.system(size: 12).monospacedDigit())
                    .foregroundStyle(Theme.muted)
            }
            if let share = model.project.share {
                Text("Shared \(share.uploadedAt.formatted(date: .abbreviated, time: .shortened)) · \(formatBytes(share.sizeBytes)). Changes made since then are not in the shared video.")
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private struct CornerPicker: View {
    @Binding var corner: Corner

    private let rows: [[(Corner, String)]] = [
        [(.topLeft, "Top left"), (.topRight, "Top right")],
        [(.bottomLeft, "Bottom left"), (.bottomRight, "Bottom right")],
    ]

    var body: some View {
        VStack(spacing: 3) {
            ForEach(0..<rows.count, id: \.self) { row in
                HStack(spacing: 3) {
                    ForEach(rows[row], id: \.0) { item in
                        let selected = corner == item.0
                        Button {
                            corner = item.0
                        } label: {
                            RoundedRectangle(cornerRadius: 4)
                                .fill(selected ? Theme.accent : Theme.raised)
                                .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(selected ? .clear : Theme.border))
                                .frame(width: 30, height: 20)
                        }
                        .buttonStyle(.plain)
                        .help(item.1)
                        .accessibilityLabel(item.1)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
            }
        }
    }
}
