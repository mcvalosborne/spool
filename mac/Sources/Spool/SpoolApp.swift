import SwiftUI
import AppKit
import SpoolCore

@main
struct SpoolApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var app = AppModel.shared

    var body: some Scene {
        Window("Spool", id: "library") {
            LibraryView()
                .environmentObject(app)
                .preferredColorScheme(.dark)
                .frame(minWidth: 900, minHeight: 480)
        }
        .defaultSize(width: 1160, height: 680)
        .commands {
            CommandGroup(after: .appInfo) {
                // Builds from source have no update feed, so there is nothing to check.
                if Updater.shared.isEnabled {
                    Button("Check for Updates…") { Updater.shared.checkForUpdates() }
                }
            }
            CommandGroup(replacing: .newItem) {
                Button("New Recording") { app.newRecording() }
                    .keyboardShortcut("n")
                Button("Import Video…") { app.importVideo() }
                    .keyboardShortcut("i")
                Divider()
                Button("Permissions…") { app.showPermissions = true }
                Button("Show Record Button") {
                    RecordButtonPanel.enabled = true
                    app.updateRecordButton()
                }
            }
        }

        WindowGroup("Editor", id: "editor", for: URL.self) { $url in
            if let url {
                EditorWindow(folder: url)
                    .environmentObject(app)
                    .preferredColorScheme(.dark)
                    .frame(minWidth: 1080, minHeight: 680)
            }
        }
        .defaultSize(width: 1440, height: 900)

        Settings {
            SettingsView()
                .preferredColorScheme(.dark)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    /// spool:// links (the Connect sign-in) arrive as an Apple Event. Handling it here keeps
    /// SwiftUI from treating the URL as a window to open.
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSAppleEventManager.shared().setEventHandler(
            self,
            andSelector: #selector(handleURLEvent(_:withReply:)),
            forEventClass: AEEventClass(kInternetEventClass),
            andEventID: AEEventID(kAEGetURL)
        )
    }

    @objc private func handleURLEvent(_ event: NSAppleEventDescriptor, withReply reply: NSAppleEventDescriptor) {
        guard let text = event.paramDescriptor(forKeyword: keyDirectObject)?.stringValue,
              let url = URL(string: text) else { return }
        MainActor.assumeIsolated { ConnectModel.shared.handle(url) }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        HotKey.shared.register { Task { @MainActor in AppModel.shared.stopFromHotKey() } }
        DebugSnapshot.runIfRequested()
        _ = MainActor.assumeIsolated { Updater.shared }
        if ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"] == nil {
            MainActor.assumeIsolated { AppModel.shared.updateRecordButton() }
            // Let the library window appear first, then ask.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
                MainActor.assumeIsolated { AppMover.offerIfNeeded() }
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        // Quitting mid-recording would leave unfinished files; finish the recording first.
        if MainActor.assumeIsolated({ AppModel.shared.isRecording }) {
            Task { @MainActor in
                await AppModel.shared.stopRecording()
                NSApp.reply(toApplicationShouldTerminate: true)
            }
            return .terminateLater
        }
        return .terminateNow
    }
}
