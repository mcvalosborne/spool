import SwiftUI
import AppKit
import SpoolCore

/// "Save as default": keep this video's look for every new recording.
struct StyleDefaultsSection: View {
    @Binding var style: Style
    @State private var message: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Default style")
            Text("Background, frame, camera and pointer settings. New recordings and imports start with the saved style.")
                .font(.system(size: 11))
                .foregroundStyle(Theme.muted)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button("Save as default") {
                    Style.saveAsDefault(style)
                    message = "Saved. New recordings will use this style."
                }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(style == Style.savedDefault)
                Menu("More") {
                    Button("Apply saved default to this video") {
                        style = Style.savedDefault
                        message = "Applied the saved style."
                    }
                    Button("Use Spool’s original style for new recordings") {
                        Style.clearSavedDefault()
                        message = "New recordings will use Spool’s original style."
                    }
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
            }
            if let message {
                Text(message).font(.system(size: 11)).foregroundStyle(Theme.green)
            }
        }
        .onChange(of: style) { _, _ in message = nil }
    }
}

/// A soft, warm two-note chime played on the last countdown number. Generated
/// in code so there is no sound file to ship. Capture starts once it has
/// faded, so it stays out of the recording.
@MainActor
enum StartSound {
    static let settingKey = "startSound"
    private static var current: NSSound?

    static var enabled: Bool {
        UserDefaults.standard.object(forKey: settingKey) as? Bool ?? true
    }

    /// Seconds after it starts that the chime is too faint for a microphone
    /// to pick up (measured: 43 dB below its peak, -54 dBFS).
    static let quietAfter: TimeInterval = 1.6

    static func play() {
        if current == nil, let sound = NSSound(data: chime()) { current = sound }
        current?.stop()
        current?.play()
    }

    /// 16-bit mono WAV: G5 then C6, sine with a soft octave, quick attack and
    /// gentle decay, at low volume.
    private static func chime() -> Data {
        let rate = 44_100.0
        let length = 1.8
        let count = Int(rate * length)
        var samples = [Int16](repeating: 0, count: count)
        let notes: [(freq: Double, start: Double)] = [(783.99, 0), (1046.5, 0.09)]
        for i in 0..<count {
            let t = Double(i) / rate
            var v = 0.0
            for note in notes where t >= note.start {
                let u = t - note.start
                let env = min(u / 0.006, 1) * exp(-u / 0.42)
                v += env * (sin(2 * .pi * note.freq * u) + 0.18 * sin(4 * .pi * note.freq * u))
            }
            // Ease the last 0.4 s to silence so the tail fades rather than stops.
            let fade = min(1, (length - t) / 0.4)
            samples[i] = Int16(max(-1, min(1, v * 0.16 * fade * fade)) * Double(Int16.max))
        }
        var data = Data()
        func put<T: FixedWidthInteger>(_ v: T) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        let bytes = UInt32(count * 2)
        data.append(contentsOf: Array("RIFF".utf8)); put(36 + bytes)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
        put(UInt32(rate)); put(UInt32(rate) * 2); put(UInt16(2)); put(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); put(bytes)
        samples.forEach { put($0) }
        return data
    }
}
