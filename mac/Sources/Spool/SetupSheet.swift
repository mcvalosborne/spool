import SwiftUI
import AppKit
@preconcurrency import AVFoundation
@preconcurrency import ScreenCaptureKit
import SpoolCore

/// The "New recording" sheet: what to record, which camera and microphone.
struct SetupSheet: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.dismiss) private var dismiss

    private enum Mode: String, CaseIterable { case display = "Full screen", window = "One window" }

    @State private var mode: Mode = .display
    @State private var title = ""
    @State private var displays: [SCDisplay] = []
    @State private var windows: [SCWindow] = []
    @State private var displayID: CGDirectDisplayID?
    @State private var windowID: CGWindowID?
    /// Small live pictures of each window, so the user can see what they pick.
    @State private var thumbnails: [CGWindowID: NSImage] = [:]
    @State private var cameras: [AVCaptureDevice] = []
    @State private var mics: [AVCaptureDevice] = []
    @AppStorage("setup.cameraID") private var cameraID = "default"
    @AppStorage("setup.micID") private var micID = "default"
    @AppStorage("setup.systemAudio") private var systemAudio = false
    @State private var preview: CameraPreview?
    @State private var loading = true
    @State private var screenError: String?
    @State private var cameraNote: String?
    @State private var micNote: String?
    @State private var handedOff = false

    private static let none = "none"
    private static let auto = "default"

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("New recording")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Theme.text)
                .padding(.bottom, 16)

            HStack(alignment: .top, spacing: 24) {
                VStack(alignment: .leading, spacing: 16) {
                    field("Name") {
                        TextField("Optional. Named automatically if left empty", text: $title)
                            .textFieldStyle(.roundedBorder)
                    }
                    field("Record") {
                        Picker("Record", selection: $mode) {
                            ForEach(Mode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                        sourcePicker
                    }
                    field("Camera") {
                        Picker("Camera", selection: $cameraID) {
                            Text("No camera").tag(Self.none)
                            ForEach(cameras, id: \.uniqueID) { Text($0.localizedName).tag($0.uniqueID) }
                            if cameraID == Self.auto { Text("Default camera").tag(Self.auto) }
                        }
                        .labelsHidden()
                        note(cameraNote)
                    }
                    field("Microphone") {
                        Picker("Microphone", selection: $micID) {
                            Text("No microphone").tag(Self.none)
                            Text("System default").tag(Self.auto)
                            ForEach(mics, id: \.uniqueID) { Text($0.localizedName).tag($0.uniqueID) }
                        }
                        .labelsHidden()
                        note(micNote)
                    }
                    ToggleRow(label: "Record computer sound", isOn: $systemAudio)
                }
                .frame(width: 320)

                VStack(alignment: .leading, spacing: 10) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 12).fill(Theme.ground)
                        if let preview {
                            CameraPreviewView(session: preview.recorder.session)
                                .clipShape(Circle())
                                .overlay(Circle().strokeBorder(.white.opacity(0.9), lineWidth: 3))
                                .padding(28)
                        } else {
                            VStack(spacing: 8) {
                                Image(systemName: "video.slash")
                                    .font(.system(size: 26, weight: .light))
                                    .accessibilityHidden(true)
                                Text("Camera off").font(.system(size: 12))
                            }
                            .foregroundStyle(Theme.muted)
                        }
                    }
                    .frame(width: 240, height: 240)
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Theme.hairline))
                    Text("Screen and camera are saved as separate tracks, so you can move, resize or hide your face after recording.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: 240, alignment: .leading)
                }
            }

            if let screenError {
                VStack(alignment: .leading, spacing: 8) {
                    Text(screenError)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.text)
                        .fixedSize(horizontal: false, vertical: true)
                    HStack {
                        Button("Open System Settings") {
                            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                                NSWorkspace.shared.open(url)
                            }
                        }
                        .buttonStyle(SecondaryButtonStyle())
                        Button("Check again") { Task { await loadSources() } }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.red.opacity(0.5)))
                .padding(.top, 16)
            }

            HStack {
                Text("3 second countdown · stop with ⌥⌘S")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(SecondaryButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button("Start recording") { start() }
                    .buttonStyle(PrimaryButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    .disabled(target == nil)
            }
            .padding(.top, 20)
        }
        .padding(24)
        .frame(width: 632)
        .background(Theme.panel)
        .task { await load() }
        .onChange(of: cameraID) { _, _ in Task { await updatePreview() } }
        .onChange(of: micID) { _, _ in Task { await checkMic() } }
        .onDisappear {
            // If the recording did not take the camera over, switch it off.
            if !handedOff { preview?.recorder.shutdown() }
        }
    }

    // MARK: Pieces

    @ViewBuilder private var sourcePicker: some View {
        if loading {
            HStack(spacing: 6) {
                ProgressView().controlSize(.small)
                Text("Looking for screens…").font(.system(size: 12)).foregroundStyle(Theme.muted)
            }
        } else if mode == .display {
            if displays.count > 1 {
                Picker("Screen", selection: $displayID) {
                    ForEach(Array(displays.enumerated()), id: \.element.displayID) { index, d in
                        Text("Screen \(index + 1) · \(d.width) × \(d.height)").tag(Optional(d.displayID))
                    }
                }
                .labelsHidden()
            }
        } else {
            if windows.isEmpty {
                Text("No open windows found.").font(.system(size: 12)).foregroundStyle(Theme.muted)
            } else {
                windowGrid
            }
        }
    }

    /// Open windows as clickable pictures, like a video call's share picker.
    private var windowGrid: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(windows, id: \.windowID) { w in
                    let selected = w.windowID == windowID
                    Button { windowID = w.windowID } label: {
                        VStack(alignment: .leading, spacing: 5) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 6).fill(Theme.ground)
                                if let image = thumbnails[w.windowID] {
                                    Image(nsImage: image).resizable().scaledToFit().padding(4)
                                } else {
                                    ProgressView().controlSize(.small)
                                }
                            }
                            .frame(height: 84)
                            .overlay(RoundedRectangle(cornerRadius: 6)
                                .strokeBorder(selected ? Theme.accent : Theme.hairline, lineWidth: selected ? 2 : 1))
                            Text(Self.label(for: w))
                                .font(.system(size: 11, weight: selected ? .semibold : .regular))
                                .foregroundStyle(selected ? Theme.text : Theme.muted)
                                .lineLimit(1)
                                .truncationMode(.tail)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Self.label(for: w))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .padding(2)
        }
        .frame(height: 236)
    }

    private func field<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
            content()
        }
    }

    @ViewBuilder private func note(_ text: String?) -> some View {
        if let text {
            Text(text)
                .font(.system(size: 12))
                .foregroundStyle(Theme.accent)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private static func label(for window: SCWindow) -> String {
        let app = window.owningApplication?.applicationName ?? "Window"
        let title = window.title ?? ""
        let text = title.isEmpty ? app : "\(app) · \(title)"
        return text.count > 56 ? String(text.prefix(55)) + "…" : text
    }

    private var target: CaptureTarget? {
        switch mode {
        case .display:
            return displays.first { $0.displayID == displayID }.map { .display($0) }
        case .window:
            return windows.first { $0.windowID == windowID }.map { .window($0) }
        }
    }

    // MARK: Loading

    private func load() async {
        cameras = Devices.cameras()
        mics = Devices.microphones()
        if cameraID == Self.auto {
            cameraID = (AVCaptureDevice.default(for: .video) ?? cameras.first)?.uniqueID ?? Self.none
        } else if cameraID != Self.none, !cameras.contains(where: { $0.uniqueID == cameraID }) {
            cameraID = cameras.first?.uniqueID ?? Self.none
        }
        if micID != Self.none, micID != Self.auto, !mics.contains(where: { $0.uniqueID == micID }) {
            micID = Self.auto
        }
        await loadSources()
        await updatePreview()
        await checkMic()
    }

    private func loadSources() async {
        loading = true
        defer { loading = false }
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            let me = Bundle.main.bundleIdentifier
            let pid = ProcessInfo.processInfo.processIdentifier
            displays = content.displays
            windows = content.windows.filter { w in
                guard w.windowLayer == 0, w.frame.width >= 200, w.frame.height >= 120 else { return false }
                guard let owner = w.owningApplication else { return false }
                if owner.processID == pid { return false }
                if let me, owner.bundleIdentifier == me { return false }
                return true
            }
            if displays.first(where: { $0.displayID == displayID }) == nil {
                let main = CGMainDisplayID()
                displayID = (displays.first { $0.displayID == main } ?? displays.first)?.displayID
            }
            if windows.first(where: { $0.windowID == windowID }) == nil {
                windowID = windows.first?.windowID
            }
            screenError = displays.isEmpty ? CaptureError.noDisplay.localizedDescription : nil
            Task { await loadThumbnails() }
        } catch {
            displays = []
            windows = []
            screenError = CaptureError.noPermission.localizedDescription
        }
    }

    private func loadThumbnails() async {
        let config = SCStreamConfiguration()
        config.showsCursor = false
        for w in windows where thumbnails[w.windowID] == nil {
            let scale = min(1, 360 / max(w.frame.width, 1))
            config.width = max(Int(w.frame.width * scale), 1)
            config.height = max(Int(w.frame.height * scale), 1)
            let filter = SCContentFilter(desktopIndependentWindow: w)
            guard let cg = try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
            else { continue }
            thumbnails[w.windowID] = NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        }
    }

    private func updatePreview() async {
        preview?.recorder.shutdown()
        preview = nil
        cameraNote = nil
        guard cameraID != Self.none, let device = cameras.first(where: { $0.uniqueID == cameraID }) else { return }
        guard await Devices.requestAccess(.video) else {
            cameraNote = "Camera access is off. Turn it on in System Settings › Privacy & Security › Camera."
            return
        }
        // The selection may have changed while the permission prompt was up.
        guard device.uniqueID == cameraID else { return }
        do {
            let p = try CameraPreview(device: device)
            p.recorder.startPreview()
            preview = p
        } catch {
            cameraNote = "Could not start that camera. \(error.localizedDescription)"
        }
    }

    private func checkMic() async {
        micNote = nil
        guard micID != Self.none else { return }
        if !(await Devices.requestAccess(.audio)) {
            micNote = "Microphone access is off. Turn it on in System Settings › Privacy & Security › Microphone."
        }
    }

    private func start() {
        guard let target else { return }
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let mic: String?
        if micID == Self.none || micNote != nil {
            mic = nil
        } else {
            mic = micID == Self.auto ? "" : micID
        }
        let camera = preview.flatMap { p in cameras.first { $0.uniqueID == p.deviceID } }
        let options = RecordingOptions(title: name.isEmpty ? RecordingName.automatic(for: target) : name, target: target,
                                       camera: camera, micDeviceID: mic, systemAudio: systemAudio)
        handedOff = true
        app.begin(options: options, preview: preview)
    }
}
