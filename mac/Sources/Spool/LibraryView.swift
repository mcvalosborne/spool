import SwiftUI
import AppKit
import SpoolCore

struct LibraryView: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.openWindow) private var openWindow

    private let columns = [GridItem(.adaptive(minimum: 240, maximum: 340), spacing: 20)]

    @State private var prompt: FolderPrompt?
    @State private var folderName = ""
    @State private var confirmDelete: String?

    var body: some View {
        HStack(spacing: 0) {
            FolderSidebar(prompt: $prompt, folderName: $folderName, confirmDelete: $confirmDelete)
                .frame(width: 200)
            Divider().overlay(Theme.hairline)
            VStack(spacing: 0) {
                header
                Divider().overlay(Theme.hairline)
                if app.filter == .shared {
                    SharedLinksView()
                } else if app.items.isEmpty {
                    emptyState
                } else if app.visibleItems.isEmpty {
                    emptyFolder
                } else {
                    ScrollView {
                        LazyVGrid(columns: columns, alignment: .leading, spacing: 24) {
                            ForEach(app.visibleItems) { item in
                                LibraryCard(item: item, prompt: $prompt, folderName: $folderName)
                            }
                        }
                        .padding(24)
                    }
                }
            }
        }
        .background(Theme.ground)
        .alert(prompt?.title ?? "", isPresented: Binding(get: { prompt != nil }, set: { if !$0 { prompt = nil } })) {
            TextField("Folder name", text: $folderName)
            Button(prompt?.action ?? "OK") { finishPrompt() }
            Button("Cancel", role: .cancel) { prompt = nil }
        }
        .confirmationDialog("Delete the folder “\(confirmDelete ?? "")”?",
                            isPresented: Binding(get: { confirmDelete != nil }, set: { if !$0 { confirmDelete = nil } })) {
            Button("Delete folder", role: .destructive) {
                if let name = confirmDelete { app.deleteFolder(name) }
                confirmDelete = nil
            }
        } message: {
            Text("The recordings in it stay in your library, outside any folder.")
        }
        .onAppear {
            app.openEditor = { url in openWindow(id: "editor", value: url) }
            app.openLibrary = { openWindow(id: "library") }
            app.reload()
            if !UserDefaults.standard.bool(forKey: "didOnboard") { app.showPermissions = true }
        }
        .sheet(isPresented: $app.showPermissions) {
            PermissionsView().environmentObject(app).preferredColorScheme(.dark)
        }
        .sheet(isPresented: $app.showSetup) {
            SetupSheet().environmentObject(app).preferredColorScheme(.dark)
        }
        .alert("Spool", isPresented: Binding(get: { app.alert != nil }, set: { if !$0 { app.alert = nil } })) {
            Button("OK") { app.alert = nil }
        } message: {
            Text(app.alert ?? "")
        }
    }

    private func finishPrompt() {
        let name = folderName
        switch prompt {
        case .new(let moving):
            if let created = app.createFolder(name) {
                if let moving { app.move(moving, to: created) } else { app.filter = .folder(created) }
            }
        case .rename(let old):
            app.renameFolder(old, to: name)
        case nil:
            break
        }
        prompt = nil
    }

    private var title: String {
        switch app.filter {
        case .all: return "Library"
        case .unfiled: return "No folder"
        case .folder(let name): return name
        case .shared: return "Shared links"
        }
    }

    private var emptyFolder: some View {
        VStack(spacing: 10) {
            Image(systemName: "folder")
                .font(.system(size: 30, weight: .light))
                .foregroundStyle(Theme.muted)
                .accessibilityHidden(true)
            Text("Nothing here yet")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text(app.filter.folderForNew == nil
                 ? "Every recording is in a folder."
                 : "Drag recordings onto this folder in the sidebar. New recordings made here land here too.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 320)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var header: some View {
        HStack(spacing: 10) {
            Text(title)
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
            if app.filter == .shared {
                Button {
                    app.loadShared(force: true)
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.muted)
                .help("Refresh")
                .accessibilityLabel("Refresh shared links")
            } else if !app.visibleItems.isEmpty {
                Text("\(app.visibleItems.count)")
                    .font(.system(size: 13).monospacedDigit())
                    .foregroundStyle(Theme.muted)
            }
            Spacer()
            if ShareSettings.isConfigured, let client = try? ShareClient() {
                Button {
                    NSWorkspace.shared.open(client.base.appendingPathComponent("dashboard"))
                } label: {
                    Label("Viewing data", systemImage: "chart.bar")
                }
                .buttonStyle(SecondaryButtonStyle())
                .help("Views, viewers and comments for every shared video, on your share site")
            }
            Button("Import video…") { app.importVideo() }
                .buttonStyle(SecondaryButtonStyle())
            Button {
                app.newRecording()
            } label: {
                Label("New recording", systemImage: "record.circle")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(app.isRecording)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 14)
    }

    private var emptyState: some View {
        VStack(spacing: 14) {
            Image(systemName: "video.badge.plus")
                .font(.system(size: 34, weight: .light))
                .foregroundStyle(Theme.muted)
                .accessibilityHidden(true)
            Text("No recordings yet")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Theme.text)
            Text("Record your screen and face, or bring in a video you already have.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
            HStack(spacing: 10) {
                Button("Import video…") { app.importVideo() }
                    .buttonStyle(SecondaryButtonStyle())
                Button("New recording") { app.newRecording() }
                    .buttonStyle(PrimaryButtonStyle())
            }
            .padding(.top, 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// What the folder-name alert is for.
enum FolderPrompt: Equatable {
    /// A new folder; when a recording is given, it moves into the new folder.
    case new(moving: LibraryItem?)
    case rename(String)

    var title: String {
        switch self {
        case .new: return "New folder"
        case .rename: return "Rename folder"
        }
    }
    var action: String {
        switch self {
        case .new: return "Create"
        case .rename: return "Rename"
        }
    }
}

private struct FolderSidebar: View {
    @EnvironmentObject private var app: AppModel
    @Binding var prompt: FolderPrompt?
    @Binding var folderName: String
    @Binding var confirmDelete: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            row(.all, label: "All recordings", icon: "rectangle.stack")
            if !app.folders.isEmpty {
                row(.unfiled, label: "No folder", icon: "tray")
            }
            if ShareSettings.isConfigured {
                row(.shared, label: "Shared links", icon: "link")
            }
            HStack {
                Text("Folders")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(Theme.muted)
                Spacer()
                Button {
                    folderName = ""
                    prompt = .new(moving: nil)
                } label: {
                    Image(systemName: "plus")
                }
                .buttonStyle(.plain)
                .foregroundStyle(Theme.muted)
                .help("New folder")
                .accessibilityLabel("New folder")
            }
            .padding(.horizontal, 10)
            .padding(.top, 16)
            .padding(.bottom, 4)
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(app.folders, id: \.self) { name in
                        row(.folder(name), label: name, icon: "folder")
                            .contextMenu {
                                Button("Rename…") {
                                    folderName = name
                                    prompt = .rename(name)
                                }
                                Button("Delete folder…", role: .destructive) { confirmDelete = name }
                            }
                    }
                    if app.folders.isEmpty {
                        Text("Group recordings by client, project or type. Press + to make one.")
                            .font(.system(size: 12))
                            .foregroundStyle(Theme.muted)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 10)
                    }
                }
            }
            Spacer(minLength: 0)
            UpdatePill()
            ChipInCard()
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 14)
        .background(Theme.panel)
    }

    private func row(_ filter: LibraryFilter, label: String, icon: String) -> some View {
        FolderRow(filter: filter, label: label, icon: icon)
    }
}

private struct FolderRow: View {
    @EnvironmentObject private var app: AppModel
    let filter: LibraryFilter
    let label: String
    let icon: String
    @State private var targeted = false

    var body: some View {
        let on = app.filter == filter
        Button {
            app.filter = filter
        } label: {
            HStack(spacing: 8) {
                Image(systemName: on && icon == "folder" ? "folder.fill" : icon)
                    .frame(width: 16)
                    .foregroundStyle(on ? Theme.accent : Theme.muted)
                Text(label)
                    .lineLimit(1)
                    .truncationMode(.tail)
                Spacer(minLength: 4)
                Text("\(app.count(in: filter))")
                    .font(.system(size: 11).monospacedDigit())
                    .foregroundStyle(Theme.muted)
            }
            .font(.system(size: 13, weight: on ? .medium : .regular))
            .foregroundStyle(Theme.text)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(RoundedRectangle(cornerRadius: 6).fill(on ? Theme.raised : .clear))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(targeted ? Theme.accent : .clear, lineWidth: 1.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .dropDestination(for: URL.self) { urls, _ in
            let target: String?
            switch filter {
            case .all, .shared: return false
            case .unfiled: target = nil
            case .folder(let name): target = name
            }
            let moving = app.items.filter { urls.contains($0.url) }
            for item in moving { app.move(item, to: target, reloading: false) }
            app.reload()
            return !moving.isEmpty
        } isTargeted: { targeted = $0 }
    }
}

private struct LibraryCard: View {
    @EnvironmentObject private var app: AppModel
    let item: LibraryItem
    @Binding var prompt: FolderPrompt?
    @Binding var folderName: String
    @State private var image: NSImage?
    @State private var hovering = false
    @State private var confirmTrash = false

    var body: some View {
        Button {
            app.openEditor?(item.url)
        } label: {
            VStack(alignment: .leading, spacing: 10) {
                ZStack(alignment: .bottomTrailing) {
                    Rectangle().fill(Theme.panel)
                    if let image {
                        Image(nsImage: image).resizable().scaledToFill()
                    }
                    Text(formatTime(item.project.playDuration))
                        .font(.system(size: 11, weight: .medium).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 5))
                        .padding(8)
                }
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(hovering ? Theme.border : Theme.hairline))

                VStack(alignment: .leading, spacing: 3) {
                    Text(item.project.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    HStack(spacing: 6) {
                        Text(item.project.createdAt.formatted(date: .abbreviated, time: .shortened))
                        if item.project.share != nil {
                            Text("·")
                            Label("Shared", systemImage: "link")
                                .foregroundStyle(Theme.green)
                        }
                    }
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.muted)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .draggable(item.url)
        .contextMenu {
            Button("Open") { app.openEditor?(item.url) }
            Menu("Move to folder") {
                ForEach(app.folders, id: \.self) { name in
                    Button(name) { app.move(item, to: name) }
                        .disabled(item.project.folder == name)
                }
                if !app.folders.isEmpty { Divider() }
                Button("New folder…") {
                    folderName = ""
                    prompt = .new(moving: item)
                }
                if item.project.folder != nil {
                    Button("Remove from folder") { app.move(item, to: nil) }
                }
            }
            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([item.url]) }
            if let share = item.project.share {
                Button("Copy share link") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(share.url, forType: .string)
                }
            }
            Divider()
            Button("Move to Trash", role: .destructive) { confirmTrash = true }
        }
        .confirmationDialog("Move “\(item.project.title)” to the Trash?", isPresented: $confirmTrash) {
            Button("Move to Trash", role: .destructive) { app.trash(item) }
        } message: {
            Text(item.project.share == nil
                 ? "You can put it back from the Trash."
                 : "You can put it back from the Trash. The share link keeps working until you delete it on your share site.")
        }
        .task(id: item.project) {
            image = await Thumbnailer.thumbnail(for: item)
        }
    }
}

// MARK: - Shared links

/// Every video on the share site, so each Mac shows the same shared recordings.
private struct SharedLinksView: View {
    @EnvironmentObject private var app: AppModel
    private let columns = [GridItem(.adaptive(minimum: 240, maximum: 340), spacing: 20)]

    var body: some View {
        Group {
            if app.sharedVideos.isEmpty {
                VStack(spacing: 10) {
                    if app.sharedLoading {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "link")
                            .font(.system(size: 30, weight: .light))
                            .foregroundStyle(Theme.muted)
                            .accessibilityHidden(true)
                        Text(app.sharedError == nil ? "No shared links yet" : "Could not load your shared links")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(Theme.text)
                        Text(app.sharedError ?? "Press Share link in the editor and the video appears here, on every Mac you connect.")
                            .font(.system(size: 13))
                            .foregroundStyle(Theme.muted)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: 340)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 24) {
                        ForEach(app.sharedVideos) { video in
                            SharedCard(video: video)
                        }
                    }
                    .padding(24)
                }
            }
        }
        .onAppear { app.loadShared() }
    }
}

private struct SharedCard: View {
    @EnvironmentObject private var app: AppModel
    let video: RemoteVideo
    @State private var image: NSImage?
    @State private var hovering = false
    @State private var copied = false

    private static let posters = NSCache<NSString, NSImage>()

    var body: some View {
        let local = app.localItem(for: video)
        Button {
            if let local { app.openEditor?(local.url) } else { open(video.shareUrl) }
        } label: {
            VStack(alignment: .leading, spacing: 10) {
                ZStack(alignment: .bottomTrailing) {
                    Rectangle().fill(Theme.panel)
                    if let image {
                        Image(nsImage: image).resizable().scaledToFill()
                    } else {
                        Image(systemName: "play.rectangle")
                            .font(.system(size: 26, weight: .light))
                            .foregroundStyle(Theme.muted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    Text(formatTime(video.durationSec))
                        .font(.system(size: 11, weight: .medium).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 3)
                        .background(.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 5))
                        .padding(8)
                }
                .aspectRatio(16.0 / 9.0, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(hovering ? Theme.text.opacity(0.5) : Theme.border))
                VStack(alignment: .leading, spacing: 3) {
                    Text(video.title)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Theme.text)
                        .lineLimit(1)
                    Text(subtitle(local: local != nil))
                        .font(.system(size: 12))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(local != nil ? "Open in the editor" : "Recorded on another Mac. Opens the share page.")
        .contextMenu {
            Button(copied ? "Copied" : "Copy link") { copy() }
            Button("Open share page") { open(video.shareUrl) }
            Button("Viewing data") {
                if let client = try? ShareClient() { NSWorkspace.shared.open(client.dashboardURL(id: video.id)) }
            }
            if let local { Button("Open in the editor") { app.openEditor?(local.url) } }
        }
        .task(id: video.id) { await loadPoster() }
    }

    private func subtitle(local: Bool) -> String {
        var parts: [String] = []
        if let date = video.created { parts.append(date.formatted(date: .abbreviated, time: .omitted)) }
        parts.append(video.stats.views == 1 ? "1 view" : "\(video.stats.views) views")
        if video.linkStatus != "active" { parts.append(video.linkStatus == "expired" ? "expired" : "link off") }
        parts.append(local ? "on this Mac" : "another Mac")
        return parts.joined(separator: " · ")
    }

    private func open(_ string: String) {
        if let url = URL(string: string) { NSWorkspace.shared.open(url) }
    }

    private func copy() {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(video.shareUrl, forType: .string)
        copied = true
    }

    private func loadPoster() async {
        guard video.hasPoster else { return }
        if let cached = Self.posters.object(forKey: video.id as NSString) {
            image = cached
            return
        }
        guard let client = try? ShareClient(), let data = try? await client.poster(id: video.id),
              let picture = NSImage(data: data) else { return }
        Self.posters.setObject(picture, forKey: video.id as NSString)
        image = picture
    }
}
