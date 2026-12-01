import SwiftUI
import AppKit
import CoreGraphics
@preconcurrency import AVFoundation
import SpoolCore

/// What macOS has allowed Spool to do. Reading these never shows a prompt.
struct PermissionState: Equatable {
    var screen: Bool
    var camera: AVAuthorizationStatus
    var microphone: AVAuthorizationStatus

    static func current() -> PermissionState {
        PermissionState(screen: ScreenAccess.granted,
                        camera: AVCaptureDevice.authorizationStatus(for: .video),
                        microphone: AVCaptureDevice.authorizationStatus(for: .audio))
    }
}

/// First-run walkthrough: one row per permission, each with its own button,
/// and the quit-and-reopen step that Screen Recording needs.
struct PermissionsView: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var state = PermissionState.current()
    /// True once the user has been sent to System Settings for Screen Recording.
    @State private var askedForScreen = false
    @State private var relaunching = false

    private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Set up Spool")
                .font(.system(size: 19, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text("macOS asks before any app can record. Spool only records when you press Start, and everything stays on this Mac until you share it.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 6)
                .padding(.bottom, 18)

            VStack(spacing: 10) {
                row(symbol: "rectangle.dashed.badge.record", title: "Screen Recording",
                    detail: screenDetail, required: true, allowed: state.screen) {
                    if askedForScreen && !state.screen {
                        Button("Quit and reopen") { ScreenAccess.relaunch() }
                            .buttonStyle(PrimaryButtonStyle())
                    } else {
                        Button("Allow…") { requestScreen() }
                            .buttonStyle(PrimaryButtonStyle())
                    }
                }
                row(symbol: "video", title: "Camera",
                    detail: "So your face can appear in the video. You can skip this.",
                    required: false, allowed: state.camera == .authorized) {
                    mediaButton(.video, status: state.camera, pane: "Privacy_Camera")
                }
                row(symbol: "mic", title: "Microphone",
                    detail: "So your voice is recorded. You can skip this.",
                    required: false, allowed: state.microphone == .authorized) {
                    mediaButton(.audio, status: state.microphone, pane: "Privacy_Microphone")
                }
            }

            HStack {
                if !state.screen {
                    Text("Screen Recording is needed before you can record.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                }
                Spacer()
                Button(state.screen ? "Done" : "Not now") { finish() }
                    .buttonStyle(SecondaryButtonStyle())
                    .keyboardShortcut(.cancelAction)
                if state.screen {
                    Button("New recording") {
                        finish()
                        app.showSetup = true
                    }
                    .buttonStyle(PrimaryButtonStyle())
                    .keyboardShortcut(.defaultAction)
                }
            }
            .padding(.top, 20)
        }
        .padding(24)
        .frame(width: 520)
        .background(Theme.panel)
        .onReceive(timer) { _ in
            let next = PermissionState.current()
            if next != state { state = next }
            // Once the switch is on in System Settings, restart for the user:
            // macOS only applies Screen Recording to a fresh launch. Only after
            // they pressed Allow in this run, so a restart can never loop.
            if askedForScreen, !CGPreflightScreenCaptureAccess(), !relaunching, ScreenAccess.grantedSinceLaunch() {
                relaunching = true
                ScreenAccess.relaunch()
            }
        }
    }

    private var screenDetail: String {
        if state.screen { return "Spool can record your screen." }
        if askedForScreen {
            return relaunching
                ? "Allowed. Restarting Spool…"
                : "In System Settings, switch Spool on under Screen & System Audio Recording. Spool restarts by itself once it is on. If it doesn't, press Quit and reopen."
        }
        return "Needed to record your screen or a window. macOS opens System Settings so you can switch Spool on."
    }

    private func row<Action: View>(symbol: String, title: String, detail: String, required: Bool, allowed: Bool,
                                   @ViewBuilder action: () -> Action) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 17))
                .foregroundStyle(Theme.text)
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(title).font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.text)
                    if !required {
                        Text("Optional").font(.system(size: 11)).foregroundStyle(Theme.muted)
                    }
                }
                Text(detail)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if allowed {
                Label("Allowed", systemImage: "checkmark.circle.fill")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Theme.green)
                    .frame(minHeight: 32)
            } else {
                action()
            }
        }
        .padding(14)
        .background(Theme.raised, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.hairline))
    }

    @ViewBuilder
    private func mediaButton(_ type: AVMediaType, status: AVAuthorizationStatus, pane: String) -> some View {
        if status == .notDetermined {
            Button("Allow…") {
                Task {
                    _ = await Devices.requestAccess(type)
                    state = .current()
                }
            }
            .buttonStyle(SecondaryButtonStyle())
        } else {
            // Already refused once: macOS will not ask again, so point at the setting.
            Button("Open Settings") { Self.openPrivacy(pane) }
                .buttonStyle(SecondaryButtonStyle())
        }
    }

    private func requestScreen() {
        askedForScreen = true
        // Preflight is false here, so any saved entry is a refusal or a grant
        // pinned to an older build (a self-signed app is matched by cdhash, so
        // every rebuild orphans it while Settings still shows the switch on).
        // Clearing it makes macOS show its real prompt again.
        Self.resetScreenPermission()
        // Shows the system prompt the first time; afterwards it does nothing, so open the pane as well.
        if !CGRequestScreenCaptureAccess() { Self.openPrivacy("Privacy_ScreenCapture") }
    }

    static func resetScreenPermission() {
        guard let id = Bundle.main.bundleIdentifier else { return }
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
        task.arguments = ["reset", "ScreenCapture", id]
        try? task.run()
        task.waitUntilExit()
    }

    private func finish() {
        UserDefaults.standard.set(true, forKey: "didOnboard")
        dismiss()
    }

    static func openPrivacy(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") {
            NSWorkspace.shared.open(url)
        }
    }

}

enum ScreenAccess {
    /// Whether Spool can record the screen. CGPreflightScreenCaptureAccess
    /// alone can answer false while access is in fact on (it keeps its
    /// launch-time answer, and on recent macOS it can lag after a grant), so
    /// a live check backs it up.
    static var granted: Bool { CGPreflightScreenCaptureAccess() || grantedSinceLaunch() }

    /// Window titles of other apps only become readable once Screen
    /// Recording is on, and that check is live.
    static func grantedSinceLaunch() -> Bool {
        let me = ProcessInfo.processInfo.processIdentifier
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]
        else { return false }
        return list.contains { info in
            guard let pid = info[kCGWindowOwnerPID as String] as? pid_t, pid != me,
                  let owner = info[kCGWindowOwnerName as String] as? String,
                  owner != "Window Server", owner != "Dock",
                  let name = info[kCGWindowName as String] as? String, !name.isEmpty
            else { return false }
            return true
        }
    }

    /// Starts a fresh copy of the app, then quits this one.
    static func relaunch() {
        UserDefaults.standard.set(true, forKey: "didOnboard")
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: config) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }
}
