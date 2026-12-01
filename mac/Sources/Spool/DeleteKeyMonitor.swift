import SwiftUI
import AppKit

/// Backspace or Delete removes the selected zoom or loupe in this editor window.
/// A window-level key monitor, so it works after clicking a segment on the timeline
/// (which doesn't take keyboard focus). Ignored while typing in a text field.
struct DeleteKeyMonitor: NSViewRepresentable {
    let onDelete: () -> Bool

    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        context.coordinator.view = view
        context.coordinator.onDelete = onDelete
        context.coordinator.start()
        return view
    }

    func updateNSView(_ view: NSView, context: Context) {
        context.coordinator.onDelete = onDelete
    }

    static func dismantleNSView(_ view: NSView, coordinator: Coordinator) {
        coordinator.stop()
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        weak var view: NSView?
        var onDelete: (() -> Bool)?
        private var monitor: Any?

        /// Backspace (51) and forward delete (117).
        static let keys: Set<UInt16> = [51, 117]

        func start() {
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
                guard let self, let window = self.view?.window, event.window === window,
                      Self.keys.contains(event.keyCode),
                      event.modifierFlags.intersection([.command, .option, .control]).isEmpty else { return event }
                // Typing in a field: let the field have the key.
                if window.firstResponder is NSText { return event }
                return (self.onDelete?() ?? false) ? nil : event
            }
        }

        func stop() {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
        }
    }
}
