import SwiftUI
import Combine
import AppKit
@preconcurrency import AVFoundation
import SpoolCore

@MainActor
final class HUDModel: ObservableObject {
    @Published var countdown: Int?
    @Published var session: RecordingSession?
    @Published var saving = false
    /// Shrunk to a small dot and timer so it hides less of the screen.
    @Published var collapsed = false
    var cancelled = false
    var onStop: () -> Void = {}
    var onDiscard: () -> Void = {}
    var onPause: () -> Void = {}
}

/// The floating bar and camera bubble shown while recording. Both belong to
/// Spool, and Spool's own windows are left out of the capture, so neither
/// appears in the video.
@MainActor
final class RecordingHUD {
    private var bar: NSPanel?
    private var bubble: NSPanel?
    private var watch: AnyCancellable?

    static let fullSize = NSSize(width: 432, height: 64)
    static let smallSize = NSSize(width: 128, height: 52)

    func show(model: HUDModel, camera: AVCaptureSession?) {
        close()
        guard let screen = NSScreen.main else { return }
        let visible = screen.visibleFrame

        let host = NSHostingView(rootView: HUDBar(model: model).preferredColorScheme(.dark))
        let size = Self.fullSize
        let bar = makePanel(frame: NSRect(x: visible.midX - size.width / 2, y: visible.minY + 28,
                                          width: size.width, height: size.height))
        bar.contentView = host
        bar.orderFrontRegardless()
        self.bar = bar
        // Resize around the bar's centre when it is shrunk or opened again.
        watch = model.$collapsed.dropFirst().sink { [weak bar] small in
            guard let bar else { return }
            let size = small ? Self.smallSize : Self.fullSize
            let old = bar.frame
            var frame = NSRect(x: old.midX - size.width / 2, y: old.midY - size.height / 2,
                               width: size.width, height: size.height)
            if let screen = bar.screen?.visibleFrame {
                frame.origin.x = min(max(frame.minX, screen.minX), screen.maxX - frame.width)
                frame.origin.y = min(max(frame.minY, screen.minY), screen.maxY - frame.height)
            }
            bar.setFrame(frame, display: true, animate: false)
        }

        if let camera {
            let side: CGFloat = 180
            let bubble = makePanel(frame: NSRect(x: visible.minX + 28, y: visible.minY + 28, width: side, height: side))
            let view = CameraLayerView(session: camera)
            view.wantsLayer = true
            view.layer?.cornerRadius = side / 2
            view.layer?.masksToBounds = true
            view.layer?.borderWidth = 3
            view.layer?.borderColor = NSColor.white.withAlphaComponent(0.92).cgColor
            bubble.contentView = view
            bubble.orderFrontRegardless()
            self.bubble = bubble
        }
    }

    func close() {
        watch = nil
        bar?.orderOut(nil)
        bubble?.orderOut(nil)
        bar = nil
        bubble = nil
    }

    private func makePanel(frame: NSRect) -> NSPanel {
        let panel = HUDPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel],
                            backing: .buffered, defer: false)
        panel.isFloatingPanel = true
        panel.level = .statusBar
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        return panel
    }
}

/// Borderless panels refuse key status by default, which would make the
/// buttons need two clicks.
final class HUDPanel: NSPanel {
    override var canBecomeKey: Bool { true }
}

/// An NSView that shows a live camera feed, mirrored like a mirror.
final class CameraLayerView: NSView {
    private let preview: AVCaptureVideoPreviewLayer

    init(session: AVCaptureSession) {
        preview = AVCaptureVideoPreviewLayer(session: session)
        super.init(frame: .zero)
        wantsLayer = true
        preview.videoGravity = .resizeAspectFill
        if let connection = preview.connection, connection.isVideoMirroringSupported {
            connection.automaticallyAdjustsVideoMirroring = false
            connection.isVideoMirrored = true
        }
        layer?.addSublayer(preview)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        preview.frame = bounds
        CATransaction.commit()
    }
}

struct CameraPreviewView: NSViewRepresentable {
    let session: AVCaptureSession
    func makeNSView(context: Context) -> CameraLayerView { CameraLayerView(session: session) }
    func updateNSView(_ nsView: CameraLayerView, context: Context) {}
}

/// Drags the window it sits in. Placed behind a bar's buttons, so pressing
/// on any empty part of the bar moves it.
struct WindowDragArea: NSViewRepresentable {
    final class DragView: NSView {
        override func mouseDown(with event: NSEvent) { window?.performDrag(with: event) }
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }
    func makeNSView(context: Context) -> DragView { DragView() }
    func updateNSView(_ nsView: DragView, context: Context) {}
}

private struct HUDBar: View {
    @ObservedObject var model: HUDModel

    var body: some View {
        if model.collapsed, let session = model.session {
            SmallBar(session: session, model: model)
        } else {
            fullBar
        }
    }

    private var fullBar: some View {
        HStack(spacing: 8) {
            if let n = model.countdown {
                Text("Starting in \(n)")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Theme.text)
                    .frame(maxWidth: .infinity)
                Button("Cancel") { model.onDiscard() }
                    .buttonStyle(SecondaryButtonStyle())
            } else if model.saving {
                ProgressView().controlSize(.small)
                Text("Saving…").font(.system(size: 14, weight: .medium)).foregroundStyle(Theme.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else if let session = model.session {
                RunningBar(session: session, model: model)
            } else {
                ProgressView().controlSize(.small)
                Text("Starting…").font(.system(size: 14)).foregroundStyle(Theme.text)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(.horizontal, 14)
        .frame(width: 424, height: 56)
        .background(WindowDragArea())
        .background(Theme.panel, in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.border))
        .padding(4)
    }
}

private struct RunningBar: View {
    @ObservedObject var session: RecordingSession
    let model: HUDModel
    @State private var retakeNote: String?

    var body: some View {
        let paused = session.state == .paused
        Image(systemName: "line.3.horizontal")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Theme.muted)
            .help("Drag to move")
            .accessibilityHidden(true)
        Circle().fill(paused ? Theme.muted : Theme.red).frame(width: 10, height: 10)
            .accessibilityHidden(true)
        if let retakeNote {
            Text(retakeNote)
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.accent)
                .lineLimit(1)
                .frame(width: 96, alignment: .leading)
        } else {
            Text(formatTime(session.elapsed))
                .font(.system(size: 15, weight: .medium).monospacedDigit())
                .foregroundStyle(Theme.text)
                .frame(width: 52, alignment: .leading)
        }
        Spacer(minLength: 0)
        iconButton("arrow.uturn.backward", "Retake: cut the last 10 seconds and say it again. Press again to go back further.") {
            session.retake()
            let note = "Cutting last \(Int(session.retakeSeconds.rounded()))s"
            retakeNote = note
            Task {
                try? await Task.sleep(nanoseconds: 2_500_000_000)
                if retakeNote == note { retakeNote = nil }
            }
        }
        iconButton(paused ? "play.fill" : "pause.fill", paused ? "Resume" : "Pause") { model.onPause() }
        iconButton("trash", "Discard recording") { model.onDiscard() }
        iconButton("arrow.down.right.and.arrow.up.left", "Shrink the bar") { model.collapsed = true }
        Button("Stop") { model.onStop() }
            .buttonStyle(PrimaryButtonStyle(color: Theme.red, foreground: Color(hex: "#1A0505")))
            .help("Stop recording (⌥⌘S)")
    }

    private func iconButton(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(width: 36, height: 36)
                .background(Theme.hairline, in: Circle())
        }
        .buttonStyle(.plain)
        .help(label)
        .accessibilityLabel(label)
    }
}

/// The shrunk bar: a dot and the time. Click to open it again; drag to move.
private struct SmallBar: View {
    @ObservedObject var session: RecordingSession
    let model: HUDModel

    var body: some View {
        let paused = session.state == .paused
        HStack(spacing: 8) {
            Circle().fill(paused ? Theme.muted : Theme.red).frame(width: 10, height: 10)
                .accessibilityHidden(true)
            Text(formatTime(session.elapsed))
                .font(.system(size: 14, weight: .medium).monospacedDigit())
                .foregroundStyle(Theme.text)
            Button { model.collapsed = false } label: {
                Image(systemName: "arrow.up.left.and.arrow.down.right")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(width: 26, height: 26)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .help("Show the full bar (stop any time with ⌥⌘S)")
            .accessibilityLabel("Show the full recording bar")
        }
        .padding(.horizontal, 12)
        .frame(width: 120, height: 44)
        .background(WindowDragArea())
        .background(Theme.panel, in: Capsule())
        .overlay(Capsule().strokeBorder(Theme.border))
        .padding(4)
    }
}
