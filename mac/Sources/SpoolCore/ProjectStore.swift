import Foundation

/// Projects live as plain folders under ~/Movies/Spool:
///   2026-11-18 1432 Onboarding.spool/
///     project.json   settings, zooms, trim, share link
///     screen.mov     the screen, untouched
///     camera.mov     the camera, untouched
///     mic.m4a, system.m4a
///     cursor.json    pointer path and clicks
/// The raw tracks are never modified; every edit is stored in project.json.
public enum ProjectStore {
    public static let folderExtension = "spool"
    public static let projectFile = "project.json"

    public static var root: URL {
        if let override = ProcessInfo.processInfo.environment["SPOOL_HOME"], !override.isEmpty {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        let movies = FileManager.default.urls(for: .moviesDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Movies")
        return movies.appendingPathComponent("Spool", isDirectory: true)
    }

    private static var encoder: JSONEncoder {
        let e = JSONEncoder()
        e.outputFormatting = [.prettyPrinted, .sortedKeys]
        e.dateEncodingStrategy = .iso8601
        return e
    }

    private static var decoder: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .iso8601
        return d
    }

    /// Creates a new, empty project folder and returns its URL.
    public static func createFolder(title: String, date: Date = Date()) throws -> URL {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd HHmmss"
        let safe = title.components(separatedBy: CharacterSet(charactersIn: "/\\:?%*|\"<>")).joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let name = "\(f.string(from: date)) \(safe.isEmpty ? "Recording" : String(safe.prefix(60)))"
        let url = root.appendingPathComponent(name).appendingPathExtension(folderExtension)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    public static func load(_ folder: URL) throws -> Project {
        let data = try Data(contentsOf: folder.appendingPathComponent(projectFile))
        return try decoder.decode(Project.self, from: data)
    }

    /// Writes project.json atomically so a crash mid-save cannot corrupt it.
    public static func save(_ project: Project, to folder: URL) throws {
        let data = try encoder.encode(project)
        try data.write(to: folder.appendingPathComponent(projectFile), options: .atomic)
    }

    public static func loadCursor(_ project: Project, folder: URL) -> CursorTrack? {
        guard let name = project.cursorFile,
              let data = try? Data(contentsOf: folder.appendingPathComponent(name)) else { return nil }
        return try? JSONDecoder().decode(CursorTrack.self, from: data)
    }

    public static func saveCursor(_ track: CursorTrack, to folder: URL, name: String = "cursor.json") throws {
        let data = try JSONEncoder().encode(track)
        try data.write(to: folder.appendingPathComponent(name), options: .atomic)
    }

    /// All projects, newest first. Folders that fail to load are skipped.
    public static func list() -> [(url: URL, project: Project)] {
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil) else { return [] }
        return items
            .filter { $0.pathExtension == folderExtension }
            .compactMap { url in (try? load(url)).map { (url, $0) } }
            .sorted { $0.project.createdAt > $1.project.createdAt }
    }

    // MARK: Folders

    private static var foldersFile: URL { root.appendingPathComponent("folders.json") }

    /// Tidy a folder name: one line, trimmed, at most 80 characters. nil when empty.
    public static func cleanFolderName(_ name: String) -> String? {
        let one = name.components(separatedBy: .controlCharacters).joined(separator: " ")
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return one.isEmpty ? nil : String(one.prefix(80))
    }

    /// Folders the user made, kept even while empty. Recordings name their folder in project.json.
    public static func savedFolders() -> [String] {
        guard let data = try? Data(contentsOf: foldersFile),
              let names = try? JSONDecoder().decode([String].self, from: data) else { return [] }
        return names
    }

    public static func saveFolders(_ names: [String]) {
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        if let data = try? encoder.encode(names) { try? data.write(to: foldersFile, options: .atomic) }
    }

    /// Moves a project into a folder (nil = out of any folder) and returns the saved project.
    @discardableResult
    public static func setFolder(_ name: String?, for folder: URL) throws -> Project {
        var project = try load(folder)
        project.folder = name.flatMap(cleanFolderName)
        try save(project, to: folder)
        return project
    }

    /// Moves a project to the Trash (recoverable), never deletes outright.
    public static func trash(_ folder: URL) throws {
        try FileManager.default.trashItem(at: folder, resultingItemURL: nil)
    }

    public static func folderSize(_ folder: URL) -> Int64 {
        guard let e = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.fileSizeKey]) else { return 0 }
        var total: Int64 = 0
        for case let url as URL in e {
            total += Int64((try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        }
        return total
    }
}
