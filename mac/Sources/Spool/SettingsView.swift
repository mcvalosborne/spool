import SwiftUI
import AppKit
import SpoolCore

struct SettingsView: View {
    @State private var serverURL = ShareSettings.serverURL
    // Filled in when the window opens, so launching the app never waits on the Keychain.
    @State private var token = ""
    @State private var testing = false
    @State private var result: TestResult?
    @State private var showAdvanced = false
    @ObservedObject private var connect = ConnectModel.shared
    @ObservedObject private var updater = Updater.shared
    @AppStorage(RecordButtonPanel.settingKey) private var showRecordButton = true
    @AppStorage(StartSound.settingKey) private var startSound = true
    @AppStorage("spoolDrawsPointer") private var drawsPointer = true
    @AppStorage(EditorModel.suggestTagsKey) private var suggestTags = true
    @AppStorage(EditorModel.autoTranscribeKey) private var autoTranscribe = true

    private enum TestResult: Equatable {
        case ok
        case failed(String)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader(title: "Share site")
                if connected {
                    HStack(spacing: 10) {
                        Label("Connected to \(siteHost)", systemImage: "checkmark.circle.fill")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.green)
                        Spacer()
                        Button("Open dashboard") {
                            if let url = URL(string: ShareSettings.serverURL + "/dashboard") { NSWorkspace.shared.open(url) }
                        }
                        .buttonStyle(SecondaryButtonStyle())
                        Button("Disconnect") {
                            connect.disconnect()
                            token = ""
                        }
                        .buttonStyle(SecondaryButtonStyle())
                    }
                    Text("Share links from the editor upload here. To remove this Mac from the site too, use Settings → Connected on the dashboard.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    if serverURL.isEmpty && ConnectModel.defaultServer.isEmpty {
                        Text("Share links come from a share site you run yourself. It's free and takes about half an hour to set up. Type its address below, then press Connect. Recording, editing and exporting work without one.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                            .fixedSize(horizontal: false, vertical: true)
                        Link("How to set up your share site →", destination: URL(string: "https://github.com/mcvalosborne/spool/blob/main/docs/self-hosting.md")!)
                            .font(.system(size: 12, weight: .medium))
                    } else {
                        Text("Connect Spool to \(siteHost) to share recordings as links. Your browser opens so you can sign in and approve this Mac.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    HStack(spacing: 10) {
                        Button(connect.status == .waiting ? "Waiting for the browser…" : "Connect to \(siteHost)") {
                            connect.start(server: serverURL)
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(connect.status == .waiting)
                        if connect.status == .waiting {
                            Button("Cancel") { connect.cancel() }
                                .buttonStyle(SecondaryButtonStyle())
                        }
                    }
                }
                if case .failed(let message) = connect.status {
                    Label(message, systemImage: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.accent)
                        .fixedSize(horizontal: false, vertical: true)
                }

                DisclosureGroup("Advanced: your own site or a pasted token", isExpanded: $showAdvanced) {
                    VStack(alignment: .leading, spacing: 12) {
                        labeled("Address") {
                            TextField(ConnectModel.defaultServer.isEmpty ? "https://share.example.com" : ConnectModel.defaultServer, text: $serverURL)
                                .textFieldStyle(.roundedBorder)
                                .autocorrectionDisabled()
                        }
                        labeled("Upload token (optional)") {
                            SecureField("SPOOL_API_TOKEN", text: $token)
                                .textFieldStyle(.roundedBorder)
                        }
                        HStack(spacing: 10) {
                            Button("Save and test") { saveAndTest() }
                                .buttonStyle(SecondaryButtonStyle())
                                .disabled(testing || token.isEmpty)
                            if testing {
                                ProgressView().controlSize(.small)
                            } else if let result {
                                switch result {
                                case .ok:
                                    Label("Connected", systemImage: "checkmark.circle.fill")
                                        .font(.system(size: 12))
                                        .foregroundStyle(Theme.green)
                                case .failed(let message):
                                    Label(message, systemImage: "exclamationmark.triangle.fill")
                                        .font(.system(size: 12))
                                        .foregroundStyle(Theme.accent)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                        }
                        Text("For a share site you host yourself, change the address, then press Connect. A token pasted here (SPOOL_API_TOKEN) also works. Tokens are kept in your Keychain.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 8)
                }
                .font(.system(size: 12))
                .foregroundStyle(Theme.muted)
            }
            .onChange(of: connect.status) { _, status in
                if case .connected = status {
                    serverURL = ShareSettings.serverURL
                    token = ShareSettings.token
                }
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Record button")
                ToggleRow(label: "Show the floating Record button", isOn: $showRecordButton)
                HStack {
                    ToggleRow(label: "Play a soft chime when recording starts", isOn: $startSound)
                    Button("Preview") { StartSound.play() }
                        .buttonStyle(SecondaryButtonStyle())
                }
                Text("A small bar that stays on top of other windows while Spool is open. Record starts on the screen under the pointer with your last camera and microphone choices.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .onChange(of: showRecordButton) { _, _ in AppModel.shared.updateRecordButton() }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Recording")
                ToggleRow(label: "Let Spool draw the pointer", isOn: $drawsPointer)
                Text("On: you can change the pointer's size and shape and smooth its movement in the editor. It is always drawn as an arrow, dot or ring. Off: the Mac's own pointer is recorded as it looks, including the text and hand cursors, and can't be changed later.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Transcripts and tags")
                ToggleRow(label: "Transcribe recordings automatically", isOn: $autoTranscribe)
                Text("Speech is turned into text on this Mac when a recording opens. Share pages then get the transcript, which powers search, tags and topics.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
                ToggleRow(label: "Suggest tags on this Mac after sharing", isOn: $suggestTags)
                    .disabled(!TagSuggest.isAvailable)
                Text(TagSuggest.isAvailable
                     ? "Apple's on-device model reads the transcript and suggests moments for the tags on your share site. Nothing leaves this Mac except the suggestions, which wait on your dashboard for you to accept."
                     : "Needs Apple Intelligence turned on (macOS 26 or later). You can still tag on the dashboard, or with your own AI key in the site's Settings.")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Recordings")
                HStack {
                    Text(ProjectStore.root.path)
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Spacer()
                    Button("Show in Finder") {
                        try? FileManager.default.createDirectory(at: ProjectStore.root, withIntermediateDirectories: true)
                        NSWorkspace.shared.open(ProjectStore.root)
                    }
                    .buttonStyle(SecondaryButtonStyle())
                }
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 6) {
                SectionHeader(title: "Small files")
                if let ffmpeg = Exporter.ffmpegURL {
                    Label("ffmpeg found at \(ffmpeg.path). Share exports use it to make much smaller files.",
                          systemImage: "checkmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("ffmpeg is not installed. Exports still work, but files are larger. Install it with: brew install ffmpeg")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Chip in")
                HStack(alignment: .top) {
                    Text("Spool is free. If it saves you a subscription, you can pay what you like.")
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button("Chip in…") { ChipIn.open() }
                        .buttonStyle(SecondaryButtonStyle())
                }
            }

            Divider().overlay(Theme.hairline)

            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Version")
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Spool \(Updater.versionText)")
                            .font(.system(size: 13, weight: .medium))
                            .foregroundStyle(Theme.text)
                            .textSelection(.enabled)
                        Text(updater.isEnabled
                             ? (updater.availableVersion.map { "Version \($0) is available." } ?? "Spool checks for updates every day.")
                             : "Built from source, so updates are off. Pull and rebuild to update.")
                            .font(.system(size: 12))
                            .foregroundStyle(updater.isEnabled && updater.availableVersion != nil ? Theme.accent : Theme.muted)
                    }
                    Spacer()
                    if updater.isEnabled {
                        Button(updater.availableVersion == nil ? "Check for Updates…" : "Update…") { updater.checkForUpdates() }
                            .buttonStyle(SecondaryButtonStyle())
                    }
                }
            }
        }
        .padding(24)
        .frame(width: 520)
        .onAppear {
            serverURL = ShareSettings.serverURL.isEmpty ? ConnectModel.defaultServer : ShareSettings.serverURL
            // A build from source has no default site: open the address field straight away.
            if serverURL.isEmpty { showAdvanced = true }
            token = ShareSettings.token
        }
        .background(Theme.panel)
    }

    private var connected: Bool { !token.isEmpty && !ShareSettings.serverURL.isEmpty }

    private var siteHost: String {
        let text = serverURL.isEmpty ? ConnectModel.defaultServer : serverURL
        if text.isEmpty { return "your site" }
        return URL(string: text)?.host ?? text
    }

    private func labeled<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.system(size: 12, weight: .medium)).foregroundStyle(Theme.muted)
            content()
        }
    }

    private func saveAndTest() {
        ShareSettings.serverURL = serverURL
        ShareSettings.token = token
        result = nil
        testing = true
        Task {
            do {
                try await ShareClient().health()
                result = .ok
            } catch {
                result = .failed(error.localizedDescription)
            }
            testing = false
        }
    }
}
