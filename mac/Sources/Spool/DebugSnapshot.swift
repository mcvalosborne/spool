import AppKit
import SwiftUI
import AVFoundation
import SpoolCore

/// A self-check used while developing: with SPOOL_SNAPSHOT_DIR set, the app
/// opens its windows, saves a picture of each into that folder and quits.
/// It draws the windows itself, so it needs no Screen Recording permission.
/// (The video preview is drawn by the system and shows up blank in these.)
@MainActor
enum DebugSnapshot {
    static func runIfRequested() {
        guard let dir = ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"], !dir.isEmpty else { return }
        let out = URL(fileURLWithPath: dir, isDirectory: true)
        Task { @MainActor in
            try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            let app = AppModel.shared
            app.reload()
            ChipInCard.forceShow = true
            // SPOOL_SNAPSHOT_UPDATE=0.5.9 shows the "Update available" pill and Settings line.
            if let version = ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_UPDATE"] { Updater.shared.showForSnapshot(version) }
            // SPOOL_SNAPSHOT_LIBRARY=shared shows the library's Shared links instead of opening the editor.
            let libraryView = ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_LIBRARY"]
            if libraryView == "shared" {
                app.filter = .shared
                app.loadShared(force: true)
            } else if libraryView == nil, let first = app.items.first {
                app.openEditor?(first.url)
            }
            let settings = NSWindow(contentRect: NSRect(x: 80, y: 80, width: 520, height: 1240),
                                    styleMask: [.titled, .closable], backing: .buffered, defer: false)
            settings.title = "Settings"
            settings.contentView = NSHostingView(rootView: SettingsView().preferredColorScheme(.dark))
            settings.orderFront(nil)
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            if let editor = EditorModel.latest {
                let item = editor.player.currentItem
                let status = item.map { String($0.status.rawValue) } ?? "no item"
                let report = "player item status: \(status) (1 = ready), error: \(item?.error?.localizedDescription ?? "none"), "
                    + "duration: \(item?.duration.seconds ?? -1)\n"
                try? report.write(to: out.appendingPathComponent("player.txt"), atomically: true, encoding: .utf8)
            }
            // SPOOL_SNAPSHOT_SIZE=1440x1400 resizes the editor; SPOOL_SNAPSHOT_SCALE=2 saves Retina-size pictures.
            let env = ProcessInfo.processInfo.environment
            let scale = CGFloat(Double(env["SPOOL_SNAPSHOT_SCALE"] ?? "") ?? 1)
            if let size = env["SPOOL_SNAPSHOT_SIZE"]?.split(separator: "x").compactMap({ Double($0) }), size.count == 2 {
                for window in NSApp.windows where window.isVisible && window.title != "Settings" && window.frame.width > 800 {
                    window.setContentSize(NSSize(width: size[0], height: size[1]))
                }
            }
            if env["SPOOL_SNAPSHOT_SIZE"] != nil || env["SPOOL_SNAPSHOT_SCALE"] != nil {
                // Draw the editor as the active window, so switches show their colour.
                NSApp.activate(ignoringOtherApps: true)
                for window in NSApp.windows where window.isVisible && window.title != "Settings"
                    && (libraryView == nil) == (window.title != "Spool") {
                    window.makeKeyAndOrderFront(nil)
                }
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            }
            var index = 0
            for window in NSApp.windows where window.isVisible {
                guard let view = window.contentView?.superview ?? window.contentView,
                      let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width * scale),
                                                 pixelsHigh: Int(view.bounds.height * scale), bitsPerSample: 8,
                                                 samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                                 colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { continue }
                rep.size = view.bounds.size
                view.cacheDisplay(in: view.bounds, to: rep)
                guard let data = rep.representation(using: .png, properties: [:]) else { continue }
                index += 1
                let name = window.title.isEmpty ? "window" : window.title.replacingOccurrences(of: "/", with: "-")
                try? data.write(to: out.appendingPathComponent("\(index) \(name).png"))
            }
            NSApp.terminate(nil)
        }
    }
}
