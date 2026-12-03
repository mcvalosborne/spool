import SwiftUI

/// "Update available" at the foot of the library sidebar, shown from the moment Sparkle finds a
/// newer Spool until it's installed. Clicking it opens Sparkle's install window.
struct UpdatePill: View {
    @ObservedObject private var updater = Updater.shared

    var body: some View {
        if let version = updater.availableVersion {
            Button {
                updater.checkForUpdates()
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "arrow.down.circle.fill")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.accent)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Update available")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(Theme.text)
                        Text("Spool \(version) · Install now")
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Theme.accent.opacity(0.12)))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Theme.accent.opacity(0.45)))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help("Install Spool \(version)")
            .padding(.bottom, 8)
        }
    }
}
