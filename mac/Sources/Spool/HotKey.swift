import AppKit
import Carbon.HIToolbox

/// ⌥⌘S anywhere stops the recording. Uses the Carbon hot key API, which needs
/// no Accessibility permission.
final class HotKey {
    static let shared = HotKey()
    private var ref: EventHotKeyRef?
    private var handler: EventHandlerRef?
    private var action: (() -> Void)?

    func register(_ action: @escaping () -> Void) {
        guard ref == nil else { return }
        self.action = action
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
            guard let userData else { return noErr }
            Unmanaged<HotKey>.fromOpaque(userData).takeUnretainedValue().action?()
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), &handler)
        let id = EventHotKeyID(signature: OSType(0x5350_4C31), id: 1) // "SPL1"
        RegisterEventHotKey(UInt32(kVK_ANSI_S), UInt32(optionKey | cmdKey), id,
                            GetApplicationEventTarget(), 0, &ref)
    }
}
