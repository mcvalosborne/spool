import SwiftUI
import AppKit
@preconcurrency import AVFoundation
@preconcurrency import ScreenCaptureKit
import SpoolCore

/// Names a recording when the user has not typed one: what was recorded, plus
/// when. "Google Chrome · 24 Nov, 14:05" or "Screen recording · 24 Nov, 14:05".
enum RecordingName {
    static func automatic(for target: CaptureTarget, at date: Date = Date()) -> String {
        let what: String
        switch target {
        case .window(let w):
            what = w.owningApplication?.applicationName ?? "Window recording"
        case .display:
            what = "Screen recording"
        }
        return "\(what) · \(stamp.string(from: date))"
    }

    private static let stamp: DateFormatter = {
        let f = DateFormatter()
        f.setLocalizedDateFormatFromTemplate("d MMM HH:mm")
        return f
    }()
}

/// One-click recording from the floating button: the screen under the
/// pointer, with the camera, microphone and sound settings the New recording
/// sheet last used. No sheet, no name.
@MainActor
enum QuickRecord {
    static func start(app: AppModel) async {
        guard !app.isRecording, !app.isStarting else { return }
        guard ScreenAccess.granted else {
            app.bringLibraryForward()
            app.showPermissions = true
            return
        }
        let content: SCShareableContent
        do {
            content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        } catch {
            app.bringLibraryForward()
            app.showPermissions = true
            return
        }
        guard let display = displayUnderPointer(content.displays) else {
            app.alert = CaptureError.noDisplay.localizedDescription
            return
        }
        let target = CaptureTarget.display(display)
        let defaults = UserDefaults.standard

        // Camera: the one picked last time, if macOS still allows it.
        var preview: CameraPreview?
        let cameraID = defaults.string(forKey: "setup.cameraID") ?? "default"
        if cameraID != "none", AVCaptureDevice.authorizationStatus(for: .video) == .authorized {
            let cameras = Devices.cameras()
            let device = cameras.first { $0.uniqueID == cameraID }
                ?? AVCaptureDevice.default(for: .video) ?? cameras.first
            if let device { preview = try? CameraPreview(device: device) }
        }

        // Microphone: nil = none, "" = system default, else a device id.
        var mic: String?
        let micID = defaults.string(forKey: "setup.micID") ?? "default"
        if micID != "none", AVCaptureDevice.authorizationStatus(for: .audio) == .authorized {
            mic = (micID == "default" || !Devices.microphones().contains { $0.uniqueID == micID }) ? "" : micID
        }

        let options = RecordingOptions(title: RecordingName.automatic(for: target), target: target,
                                       camera: preview.flatMap { p in Devices.cameras().first { $0.uniqueID == p.deviceID } },
                                       micDeviceID: mic,
                                       systemAudio: defaults.bool(forKey: "setup.systemAudio"))
        app.begin(options: options, preview: preview)
    }

    private static func displayUnderPointer(_ displays: [SCDisplay]) -> SCDisplay? {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first { NSMouseInRect(mouse, $0.frame, false) }
        let id = (screen?.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value
        return displays.first { $0.displayID == id }
            ?? displays.first { $0.displayID == CGMainDisplayID() }
            ?? displays.first
    }
}

/// The small always-on-top bar for starting a recording at any time, like
/// Screen Studio's. Hidden while recording; drag it anywhere. Spool's own
/// windows are left out of every capture, so it never shows in a video.
@MainActor
final class RecordButtonPanel {
    static let settingKey = "showRecordButton"
    private var panel: NSPanel?

    static var enabled: Bool {
        get { UserDefaults.standard.object(forKey: settingKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: settingKey) }
    }

    /// Shows or hides the bar to match the setting and the recording state.
    func update(recording: Bool) {
        if Self.enabled && !recording { show() } else { panel?.orderOut(nil) }
    }

    private func show() {
        if panel == nil { panel = makePanel() }
        panel?.orderFrontRegardless()
    }

    private func makePanel() -> NSPanel {
        let size = NSSize(width: 196, height: 52)
        let visible = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let panel = HUDPanel(contentRect: NSRect(x: visible.maxX - size.width - 24, y: visible.maxY - size.height - 16,
                                                 width: size.width, height: size.height),
                             styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.setFrameAutosaveName("SpoolRecordButton")
        panel.contentView = NSHostingView(rootView: RecordButtonBar().preferredColorScheme(.dark))
        return panel
    }
}

private struct RecordButtonBar: View {
    var body: some View {
        HStack(spacing: 6) {
            Button {
                Task { await QuickRecord.start(app: AppModel.shared) }
            } label: {
                HStack(spacing: 7) {
                    Circle().fill(Theme.red).frame(width: 10, height: 10)
                    Text("Record").font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text)
                }
                .padding(.horizontal, 12)
                .frame(height: 34)
                .background(Theme.hairline, in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .help("Record the screen under the pointer now. Name it later.")

            icon("slider.horizontal.3", "Choose screen, window, camera…") {
                AppModel.shared.newRecordingFromBar()
            }
            icon("xmark", "Hide this bar (turn it back on in Settings)") {
                RecordButtonPanel.enabled = false
                AppModel.shared.updateRecordButton()
            }
        }
        .padding(.horizontal, 8)
        .frame(width: 188, height: 44)
        .background(WindowDragArea())
        .background(Theme.panel, in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.border))
        .padding(4)
    }

    private func icon(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.muted)
                .frame(width: 30, height: 30)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(label)
        .accessibilityLabel(label)
    }
}
