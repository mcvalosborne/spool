import AppKit
import SwiftUI

/// Pay-what-you-want support, matching Chinwag. spool.cam/tip forwards to the Stripe page, so the
/// payment link can change without an app release.
///
/// After paying, Stripe sends people to spool.cam/thanks, whose "Open Spool" button opens
/// spool://supporter. That marks this Mac as a supporter and the card stops showing. There is no
/// account or email check: Spool has no accounts, and the honour system is fine for a tip.
///
/// To always see the card (for testing), run:
///   defaults write app.spool.mac chipInAlwaysShow -bool true
enum ChipIn {
    static let url = URL(string: "https://spool.cam/tip")!
    static let supporterKey = "chipInSupporter"
    static let alwaysShowKey = "chipInAlwaysShow"

    static func open() { NSWorkspace.shared.open(url) }

    @MainActor static func markSupporter() {
        UserDefaults.standard.set(true, forKey: supporterKey)
        NSApp.activate(ignoringOtherApps: true)
    }
}

/// Closing the card hides it until Spool next opens.
@MainActor final class ChipInSession: ObservableObject {
    static let shared = ChipInSession()
    @Published var hidden = false
}

/// A small "chip in" card at the bottom of the library sidebar. It shows every time Spool opens,
/// once there's at least one recording, until the person marks themselves as a supporter.
struct ChipInCard: View {
    @EnvironmentObject private var app: AppModel
    @ObservedObject private var session = ChipInSession.shared
    @AppStorage(ChipIn.supporterKey) private var supporter = false
    @AppStorage(ChipIn.alwaysShowKey) private var alwaysShow = false
    static var forceShow = false   // snapshot mode

    private var show: Bool {
        if ChipInCard.forceShow || alwaysShow { return true }
        if supporter || session.hidden { return false }
        return !app.items.isEmpty
    }

    var body: some View {
        if show {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    Text("Enjoying Spool?").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text)
                    Spacer()
                    Button {
                        withAnimation(.easeOut(duration: 0.2)) { session.hidden = true }
                    } label: {
                        Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.muted)
                            .frame(width: 16, height: 16).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("Hide for now")
                    .accessibilityLabel("Hide for now")
                }
                Text("It's free. If it saves you a subscription, you can chip in what you like.")
                    .font(.system(size: 11.5)).foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 10) {
                    Button("Chip in") { ChipIn.open() }
                        .buttonStyle(.plain)
                        .font(.system(size: 11.5, weight: .semibold))
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(Capsule().fill(Theme.accent))
                        .foregroundStyle(Theme.onAccent)
                    Button("I already have") {
                        withAnimation(.easeOut(duration: 0.2)) { supporter = true }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .help("Stop showing this")
                }
                .padding(.top, 2)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.raised))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.border))
            .transition(.opacity.combined(with: .move(edge: .bottom)))
        }
    }
}
