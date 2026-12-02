import AppKit
import SwiftUI

/// Pay-what-you-want support, matching Chinwag. spool.cam/tip forwards to the Stripe page, so the
/// payment link can change without an app release.
enum ChipIn {
    static let url = URL(string: "https://spool.cam/tip")!
    static func open() { NSWorkspace.shared.open(url) }
}

/// A small "chip in" card at the bottom of the library sidebar. It only appears once Spool has been
/// useful (5 recordings), and goes away for 60 days when closed, or a year after the button is clicked.
struct ChipInCard: View {
    @EnvironmentObject private var app: AppModel
    @AppStorage("chipInHideUntil") private var hideUntil: Double = 0
    static var forceShow = false   // snapshot mode

    private var show: Bool {
        if ChipInCard.forceShow { return true }
        guard Date().timeIntervalSince1970 > hideUntil else { return false }
        return app.items.count >= 5
    }

    private func hide(days: Double) { hideUntil = Date().addingTimeInterval(days * 86400).timeIntervalSince1970 }

    var body: some View {
        if show {
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .top) {
                    Text("Enjoying Spool?").font(.system(size: 12, weight: .semibold)).foregroundStyle(Theme.text)
                    Spacer()
                    Button {
                        withAnimation(.easeOut(duration: 0.2)) { hide(days: 60) }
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
                Button("Chip in") {
                    ChipIn.open()
                    withAnimation { hide(days: 365) }
                }
                .buttonStyle(.plain)
                .font(.system(size: 11.5, weight: .semibold))
                .padding(.horizontal, 10).padding(.vertical, 4)
                .background(Capsule().fill(Theme.accent))
                .foregroundStyle(Theme.onAccent)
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
