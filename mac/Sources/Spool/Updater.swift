import Foundation
import Sparkle

/// In-app updates through Sparkle. Once a day Spool reads the appcast named in Info.plist
/// (the official download: https://spool.cam/appcast.xml; builds from source have none);
/// when a newer build is listed it shows "A new version of Spool is available" with
/// Install Update, then downloads, checks the signature, installs and relaunches.
@MainActor
final class Updater {
    static let shared = Updater()

    private let controller: SPUStandardUpdaterController?

    private init() {
        // Only an app built with a feed and a key has updates to read; `swift run`, builds
        // from source and the snapshot self-check do not.
        let info = Bundle.main.infoDictionary ?? [:]
        let packaged = info["SUFeedURL"] != nil && info["SUPublicEDKey"] != nil
        let snapshot = ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"] != nil
        controller = packaged && !snapshot
            ? SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
            : nil
    }

    var isEnabled: Bool { controller != nil }

    var canCheck: Bool { controller?.updater.canCheckForUpdates ?? false }

    func checkForUpdates() {
        controller?.checkForUpdates(nil)
    }
}
