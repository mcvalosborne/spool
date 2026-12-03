import AppKit
import Darwin

/// Offers to move Spool into /Applications when it's opened from the disk image or Downloads.
///
/// Without this, people drag a new Spool over the old one while the old one is still open (which
/// fails without saying so), or keep opening the copy on the disk image. Then they run an old
/// version without knowing. When they agree, this:
///   1. quits any other copy of Spool that's running (a recording in it is finished first),
///   2. moves the old /Applications/Spool.app to the Bin and copies this one in its place,
///   3. relaunches from /Applications and ejects the disk image.
/// Recordings and settings live outside the app, so nothing is lost.
///
/// Only the official build asks; builds from source and `swift run` never do.
@MainActor
enum AppMover {
    static let dontAskKey = "appMoverDontAsk"

    static func offerIfNeeded() {
        guard Updater.isPackaged,
              ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"] == nil,
              !UserDefaults.standard.bool(forKey: dontAskKey) else { return }
        let here = Bundle.main.bundleURL.resolvingSymlinksInPath()
        guard here.pathExtension == "app", !isInApplications(here) else { return }

        let original = originalURL(of: here)
        let destination = URL(fileURLWithPath: "/Applications").appendingPathComponent(here.lastPathComponent)
        let older = installedVersion(at: destination)

        let alert = NSAlert()
        alert.messageText = "Move Spool to your Applications folder?"
        let from = original.path.hasPrefix("/Volumes/") ? "the disk image" : "your \(original.deletingLastPathComponent().lastPathComponent) folder"
        var info = "Spool is running from \(from). In Applications it stays up to date and opens from Launchpad and Spotlight."
        if let older {
            info += "\n\nThis replaces the older Spool (\(older)) in Applications. Your recordings and settings stay as they are."
        }
        alert.informativeText = info
        alert.addButton(withTitle: "Move to Applications")
        alert.addButton(withTitle: "Not Now")
        alert.showsSuppressionButton = true
        alert.suppressionButton?.title = "Don't ask again"
        NSApp.activate(ignoringOtherApps: true)
        let response = alert.runModal()
        if alert.suppressionButton?.state == .on { UserDefaults.standard.set(true, forKey: dontAskKey) }
        guard response == .alertFirstButtonReturn else { return }

        Task { await move(from: here, original: original, to: destination) }
    }

    private static func move(from here: URL, original: URL, to destination: URL) async {
        // 1. Quit other copies. Each one finishes any recording before it quits.
        let me = ProcessInfo.processInfo.processIdentifier
        let others = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "app.spool.mac")
            .filter { $0.processIdentifier != me }
        others.forEach { $0.terminate() }
        for _ in 0..<50 where others.contains(where: { !$0.isTerminated }) {
            try? await Task.sleep(for: .milliseconds(200))
        }
        if others.contains(where: { !$0.isTerminated }) {
            fail("Another copy of Spool is still open. Quit it, then open this one again.")
            return
        }

        // 2. Replace the copy in Applications. The old one goes to the Bin, so it can be restored.
        let fm = FileManager.default
        do {
            if fm.fileExists(atPath: destination.path) {
                try fm.trashItem(at: destination, resultingItemURL: nil)
            }
            // Copy from where the app really is when macOS allows it; the hidden copy works too.
            let source = fm.isReadableFile(atPath: original.path) ? original : here
            try fm.copyItem(at: source, to: destination)
        } catch {
            fail("Spool couldn't be copied to Applications (\(error.localizedDescription)). Drag Spool from the disk image to the Applications folder instead.")
            return
        }
        // A copy made by an app keeps the download's quarantine flag, and macOS would then run it
        // from a hidden read-only folder again. Spool is notarised and was already opened once.
        let xattr = Process()
        xattr.executableURL = URL(fileURLWithPath: "/usr/bin/xattr")
        xattr.arguments = ["-dr", "com.apple.quarantine", destination.path]
        try? xattr.run()
        xattr.waitUntilExit()

        // 3. Once this copy has quit, open the new one and eject the disk image.
        var script = "while /bin/kill -0 \"$1\" 2>/dev/null; do /bin/sleep 0.2; done; /usr/bin/open \"$2\""
        var args = ["\(me)", destination.path]
        if let volume = diskImageVolume(of: original) {
            script += "; /usr/bin/hdiutil detach \"$3\" -quiet"
            args.append(volume.path)
        }
        let relaunch = Process()
        relaunch.executableURL = URL(fileURLWithPath: "/bin/sh")
        relaunch.arguments = ["-c", script, "sh"] + args
        do {
            try relaunch.run()
        } catch {
            fail("Spool was copied to Applications, but couldn't reopen itself. Open it from Applications.")
            return
        }
        NSApp.terminate(nil)
    }

    private static func isInApplications(_ url: URL) -> Bool {
        let parent = url.deletingLastPathComponent().path
        let home = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications").path
        return parent == "/Applications" || parent.hasPrefix("/Applications/") || parent == home || parent.hasPrefix(home + "/")
    }

    /// "0.5.2", or nil when there's no Spool at that path.
    private static func installedVersion(at url: URL) -> String? {
        guard let info = NSDictionary(contentsOf: url.appendingPathComponent("Contents/Info.plist")) else { return nil }
        return info["CFBundleShortVersionString"] as? String
    }

    /// The top folder of a mounted disk image, e.g. /Volumes/Spool, if the app came from one.
    private static func diskImageVolume(of url: URL) -> URL? {
        let parts = url.pathComponents
        guard parts.count > 2, parts[1] == "Volumes" else { return nil }
        let volume = URL(fileURLWithPath: "/Volumes").appendingPathComponent(parts[2])
        let values = try? volume.resourceValues(forKeys: [.volumeIsReadOnlyKey, .volumeIsInternalKey])
        // Only eject read-only external volumes (a disk image), never an internal or writable disk.
        return values?.volumeIsReadOnly == true && values?.volumeIsInternal != true ? volume : nil
    }

    /// macOS runs a freshly downloaded app from a hidden read-only folder ("App Translocation").
    /// This finds where it really is, such as /Volumes/Spool/Spool.app, or returns `url` unchanged.
    private static func originalURL(of url: URL) -> URL {
        guard url.path.contains("/AppTranslocation/"),
              let handle = dlopen("/System/Library/Frameworks/Security.framework/Security", RTLD_LAZY) else { return url }
        defer { dlclose(handle) }
        typealias Original = @convention(c) (CFURL, UnsafeMutablePointer<Unmanaged<CFError>?>?) -> Unmanaged<CFURL>?
        guard let symbol = dlsym(handle, "SecTranslocateCreateOriginalPathForURL") else { return url }
        let fn = unsafeBitCast(symbol, to: Original.self)
        guard let result = fn(url as CFURL, nil)?.takeRetainedValue() else { return url }
        return result as URL
    }

    private static func fail(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Spool couldn't move itself"
        alert.informativeText = message
        alert.runModal()
    }
}
