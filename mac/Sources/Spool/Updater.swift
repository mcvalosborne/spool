import Foundation
import Sparkle

/// In-app updates through Sparkle. Spool reads the appcast named in Info.plist (the official
/// download: https://spool.cam/appcast.xml; builds from source have none) at launch when the last
/// check was over a day ago, then daily. When a newer build is listed:
///   - just after launch, Sparkle shows "A new version of Spool is available" straight away;
///   - otherwise it waits quietly, and the library sidebar shows an "Update available" pill
///     (`availableVersion`) until the person installs it. Clicking the pill opens Sparkle's window.
@MainActor
final class Updater: NSObject, ObservableObject {
    static let shared = Updater()

    /// The newer version on offer, e.g. "0.5.5", or nil when Spool is up to date.
    @Published private(set) var availableVersion: String?

    private var controller: SPUStandardUpdaterController?

    private override init() {
        super.init()
        // Only an app built with a feed and a key has updates to read; `swift run`, builds
        // from source and the snapshot self-check do not.
        guard Self.isPackaged, ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"] == nil else { return }
        controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: self, userDriverDelegate: self)
        checkIfDue()
    }

    /// The official build names a feed and a signing key; builds from source don't.
    nonisolated static var isPackaged: Bool {
        let info = Bundle.main.infoDictionary ?? [:]
        return info["SUFeedURL"] != nil && info["SUPublicEDKey"] != nil
    }

    var isEnabled: Bool { controller != nil }

    var canCheck: Bool { controller?.updater.canCheckForUpdates ?? false }

    /// "0.5.4 (91)", for Settings.
    nonisolated static var versionText: String {
        let info = Bundle.main.infoDictionary ?? [:]
        let version = info["CFBundleShortVersionString"] as? String ?? "dev"
        let build = info["CFBundleVersion"] as? String
        return build.map { "\(version) (\($0))" } ?? version
    }

    /// Snapshot mode only: pretend Sparkle found `version`, to check how the pill looks.
    func showForSnapshot(_ version: String) { availableVersion = version }

    func checkForUpdates() {
        controller?.checkForUpdates(nil)
    }

    /// Sparkle's own schedule waits a full day after the first launch. Check now if it's been
    /// longer than that, so someone who installs an old copy hears about the new one today.
    private func checkIfDue() {
        guard let updater = controller?.updater, updater.automaticallyChecksForUpdates else { return }
        let last = updater.lastUpdateCheckDate ?? .distantPast
        if Date().timeIntervalSince(last) > 24 * 60 * 60 {
            updater.checkForUpdatesInBackground()
        }
    }
}

extension Updater: SPUUpdaterDelegate {
    func updater(_ updater: SPUUpdater, didFindValidUpdate item: SUAppcastItem) {
        availableVersion = item.displayVersionString
    }

    func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        availableVersion = nil
    }
}

extension Updater: @preconcurrency SPUStandardUserDriverDelegate {
    var supportsGentleScheduledUpdateReminders: Bool { true }

    /// Right after launch Sparkle may show its window; later on, the sidebar pill does the asking
    /// so an update never pops up in the middle of a recording or an edit.
    func standardUserDriverShouldHandleShowingScheduledUpdate(_ update: SUAppcastItem, andInImmediateFocus immediateFocus: Bool) -> Bool {
        immediateFocus && !AppModel.shared.isRecording
    }

    func standardUserDriverWillHandleShowingUpdate(_ handleShowingUpdate: Bool, forUpdate update: SUAppcastItem, state: SPUUserUpdateState) {
        availableVersion = update.displayVersionString
    }
}
