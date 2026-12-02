import Foundation
import Security
@preconcurrency import AVFoundation
import ImageIO
import UniformTypeIdentifiers

// MARK: - Settings

/// Where finished videos are uploaded. The URL is a plain preference; the
/// token lives in the login Keychain.
public enum ShareSettings {
    private static let urlKey = "shareServerURL"
    private static let service = "app.spool.share"
    private static let account = "api-token"

    public static var serverURL: String {
        get { UserDefaults.standard.string(forKey: urlKey) ?? "" }
        set { UserDefaults.standard.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: urlKey) }
    }

    private static let lock = NSLock()
    private nonisolated(unsafe) static var cachedToken: String?

    /// Read from the Keychain once and remembered, so the Keychain is not
    /// asked (and cannot put up a prompt) every time a view redraws.
    public static var token: String {
        get {
            lock.lock()
            defer { lock.unlock() }
            if let cachedToken { return cachedToken }
            // The developer self-check must never touch the Keychain.
            // (SPOOL_SNAPSHOT_TOKEN lets it show a local test server's links.)
            if ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_DIR"] != nil {
                return ProcessInfo.processInfo.environment["SPOOL_SNAPSHOT_TOKEN"] ?? ""
            }
            let value = readToken()
            cachedToken = value
            return value
        }
        set {
            lock.lock()
            defer { lock.unlock() }
            writeToken(newValue)
            cachedToken = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private static func readToken() -> String {
        do {
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
                kSecReturnData as String: true,
                kSecMatchLimit as String: kSecMatchLimitOne,
            ]
            var item: CFTypeRef?
            guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
                  let data = item as? Data else { return "" }
            return String(data: data, encoding: .utf8) ?? ""
        }
    }

    private static func writeToken(_ newValue: String) {
        do {
            let base: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
            ]
            SecItemDelete(base as CFDictionary)
            let value = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !value.isEmpty else { return }
            var add = base
            add[kSecValueData as String] = Data(value.utf8)
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    public static var isConfigured: Bool { !serverURL.isEmpty && !token.isEmpty }
}

// MARK: - Client

public enum ShareError: Error, LocalizedError {
    case notConfigured
    case badURL
    case insecure
    case http(Int, String)
    case badResponse

    public var errorDescription: String? {
        switch self {
        case .notConfigured: return "Connect Spool to your share site first: open Settings (⌘,) and press Connect."
        case .badURL: return "The share server address is not a valid URL."
        case .insecure: return "The share server must use https (http is only allowed for this Mac or your private network)."
        case .http(let code, let body):
            switch code {
            case 401, 403: return "The share server rejected the token."
            case 413: return "The share server says the file is too large."
            default: return "The share server answered \(code). \(body)"
            }
        case .badResponse: return "The share server sent an answer Spool could not read."
        }
    }
}

public struct UploadTarget: Decodable, Sendable {
    public let url: String
    public let method: String?
    public let headers: [String: String]?
}

public struct CreatedVideo: Decodable, Sendable {
    public let id: String
    public let shareUrl: String
    public let upload: UploadTarget
    public let posterUpload: UploadTarget?
}

/// A video on the share site, whichever Mac uploaded it.
public struct RemoteVideo: Decodable, Identifiable, Equatable, Sendable {
    public struct Stats: Decodable, Equatable, Sendable {
        public let views: Int
        public let comments: Int
    }
    public let id: String
    public let shareUrl: String
    public let title: String
    public let folder: String?
    public let linkStatus: String
    public let durationSec: Double
    public let hasPoster: Bool
    public let createdAt: String
    public let stats: Stats

    public var created: Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: createdAt) ?? ISO8601DateFormatter().date(from: createdAt)
    }
}

public struct LinkSettings: Encodable, Equatable, Sendable {
    /// nil leaves the password as it is; empty string removes it.
    public var password: String?
    public var expiresAt: Date?
    public var clearExpiry: Bool = false
    public var requireEmail: Bool?
    public var allowComments: Bool?
    public var allowDownload: Bool?
    public var revoked: Bool?
    public var title: String?

    public init() {}

    private enum CodingKeys: String, CodingKey {
        case password, expiresAt, requireEmail, allowComments, allowDownload, revoked, title
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let password {
            if password.isEmpty { try c.encodeNil(forKey: .password) } else { try c.encode(password, forKey: .password) }
        }
        if let expiresAt {
            try c.encode(ISO8601DateFormatter().string(from: expiresAt), forKey: .expiresAt)
        } else if clearExpiry {
            try c.encodeNil(forKey: .expiresAt)
        }
        try c.encodeIfPresent(requireEmail, forKey: .requireEmail)
        try c.encodeIfPresent(allowComments, forKey: .allowComments)
        try c.encodeIfPresent(allowDownload, forKey: .allowDownload)
        try c.encodeIfPresent(revoked, forKey: .revoked)
        try c.encodeIfPresent(title, forKey: .title)
    }
}

/// The part of the share site's brand the Mac app uses: its name and colours.
public struct SiteBrand: Codable, Equatable, Sendable {
    public var name: String
    public var accent: String
    public var background: String

    public init(name: String, accent: String, background: String) {
        self.name = name
        self.accent = accent
        self.background = background
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        accent = try c.decodeIfPresent(String.self, forKey: .accent) ?? ""
        background = try c.decodeIfPresent(String.self, forKey: .background) ?? ""
    }

    /// The canvas background made from these colours, or nil when the site has no accent colour.
    public var preset: BackgroundPreset? {
        BackgroundPreset.brand(name: name, accent: accent, background: background)
    }

    private static let cacheKey = "spool.siteBrand"

    /// The brand last fetched from the share site, so the editor can show it straight away and offline.
    public static var cached: SiteBrand? {
        guard let data = UserDefaults.standard.data(forKey: cacheKey) else { return nil }
        return try? JSONDecoder().decode(SiteBrand.self, from: data)
    }

    public static func cache(_ brand: SiteBrand?) {
        if let brand, let data = try? JSONEncoder().encode(brand) {
            UserDefaults.standard.set(data, forKey: cacheKey)
        } else {
            UserDefaults.standard.removeObject(forKey: cacheKey)
        }
    }
}

public struct ShareClient: Sendable {
    public let base: URL
    private let token: String

    public init(serverURL: String, token: String) throws {
        var text = serverURL.trimmingCharacters(in: .whitespacesAndNewlines)
        while text.hasSuffix("/") { text.removeLast() }
        guard !text.isEmpty, !token.isEmpty else { throw ShareError.notConfigured }
        guard let url = URL(string: text), let scheme = url.scheme?.lowercased(), let host = url.host else {
            throw ShareError.badURL
        }
        guard scheme == "https" || (scheme == "http" && Self.isPrivate(host)) else { throw ShareError.insecure }
        base = url
        self.token = token
    }

    public init() throws {
        try self.init(serverURL: ShareSettings.serverURL, token: ShareSettings.token)
    }

    /// Plain http is acceptable only where the traffic never leaves the user's own machines.
    static func isPrivate(_ host: String) -> Bool {
        let h = host.lowercased()
        if h == "localhost" || h == "127.0.0.1" || h == "::1" || h.hasSuffix(".local") || h.hasSuffix(".ts.net") {
            return true
        }
        let parts = h.split(separator: ".").compactMap { Int($0) }
        guard parts.count == 4 else { return false }
        if parts[0] == 10 || (parts[0] == 192 && parts[1] == 168) { return true }
        if parts[0] == 172 && (16...31).contains(parts[1]) { return true }
        if parts[0] == 100 && (64...127).contains(parts[1]) { return true } // Tailscale
        return false
    }

    public func dashboardURL(id: String) -> URL {
        base.appendingPathComponent("dashboard").appendingPathComponent(id)
    }

    private func request(_ method: String, _ path: String, body: Data? = nil) -> URLRequest {
        var r = URLRequest(url: base.appendingPathComponent(path))
        r.httpMethod = method
        r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            r.httpBody = body
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        r.timeoutInterval = 30
        return r
    }

    private func send(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ShareError.badResponse }
        guard (200..<300).contains(http.statusCode) else {
            throw ShareError.http(http.statusCode, String(String(data: data, encoding: .utf8)?.prefix(200) ?? ""))
        }
        return data
    }

    public func health() async throws {
        _ = try await send(request("GET", "api/v1/health"))
    }

    public func create(title: String, duration: Double, width: Int, height: Int, sizeBytes: Int64,
                       hasPoster: Bool, folder: String? = nil) async throws -> CreatedVideo {
        var body: [String: Any] = [
            "title": title, "durationSec": duration, "width": width, "height": height,
            "sizeBytes": sizeBytes, "contentType": "video/mp4", "hasPoster": hasPoster,
        ]
        if let folder { body["folder"] = folder }
        let data = try await send(request("POST", "api/v1/videos", body: JSONSerialization.data(withJSONObject: body)))
        guard let created = try? JSONDecoder().decode(CreatedVideo.self, from: data) else { throw ShareError.badResponse }
        return created
    }

    /// Every video on the share site, newest first.
    public func list() async throws -> [RemoteVideo] {
        struct Body: Decodable { let videos: [RemoteVideo] }
        let data = try await send(request("GET", "api/v1/videos"))
        guard let body = try? JSONDecoder().decode(Body.self, from: data) else { throw ShareError.badResponse }
        return body.videos
    }

    /// The poster picture for a shared video.
    public func poster(id: String) async throws -> Data {
        var r = request("GET", "api/v1/videos/\(id)/poster")
        r.setValue("image/*", forHTTPHeaderField: "Accept")
        return try await send(r)
    }

    public func complete(id: String) async throws {
        _ = try await send(request("POST", "api/v1/videos/\(id)/complete", body: Data("{}".utf8)))
    }

    public func update(id: String, settings: LinkSettings) async throws {
        _ = try await send(request("PATCH", "api/v1/videos/\(id)", body: JSONEncoder().encode(settings)))
    }

    /// Keeps the share site's folder in step with the Mac library. nil takes it out of any folder.
    public func setFolder(id: String, folder: String?) async throws {
        let body = try JSONSerialization.data(withJSONObject: ["folder": folder ?? ""])
        _ = try await send(request("PATCH", "api/v1/videos/\(id)", body: body))
    }

    /// Sends what the viewer page shows around the video: captions, chapters and the button.
    /// Empty lists and empty strings clear what was there.
    /// `captionsHidden` keeps the captions as the owner's transcript on the dashboard, with no CC button for viewers.
    /// Captions and chapters, trimmed to what the site accepts (5,000 cues of 300
    /// characters, 200 chapters of 200 characters) so a long recording never fails.
    public func setExtras(id: String, captions: [[Any]]?, captionsHidden: Bool, chapters: [[Any]]) async throws {
        func trimText(_ row: [Any], at index: Int, to limit: Int) -> [Any] {
            var row = row
            if row.count > index, let text = row[index] as? String { row[index] = String(text.prefix(limit)) }
            return row
        }
        var body: [String: Any] = [
            "chapters": chapters.prefix(200).map { trimText($0, at: 1, to: 200) },
            "captionsHidden": captionsHidden,
        ]
        if let captions {
            body["captions"] = captions.prefix(5_000).map { trimText($0, at: 2, to: 300) }
        } else {
            body["captions"] = NSNull()
        }
        _ = try await send(request("PATCH", "api/v1/videos/\(id)", body: JSONSerialization.data(withJSONObject: body)))
    }

    /// The share site's brand colours (Settings → Brand). Empty strings where none is set.
    public func brand() async throws -> SiteBrand {
        let data = try await send(request("GET", "api/v1/brand"))
        guard let brand = try? JSONDecoder().decode(SiteBrand.self, from: data) else { throw ShareError.badResponse }
        return brand
    }

    /// The site's tags, and whether the site tags new videos itself with the owner's AI key.
    public func tags() async throws -> (tags: [SiteTag], serverTagging: Bool) {
        struct Body: Decodable { let tags: [SiteTag]; let serverTagging: Bool }
        let data = try await send(request("GET", "api/v1/tags"))
        guard let body = try? JSONDecoder().decode(Body.self, from: data) else { throw ShareError.badResponse }
        return (body.tags, body.serverTagging)
    }

    /// Sends on-device tag suggestions. The site keeps them as suggestions for the owner to accept,
    /// once per video. Returns how many were added.
    @discardableResult
    public func sendSuggestions(id: String, moments: [TagMoment], topics: [TopicIdea] = []) async throws -> Int {
        struct Reply: Decodable { let added: Int }
        let rows: [[String: Any]] = moments.map {
            ["tagId": $0.tagId, "startSec": $0.start, "endSec": $0.end, "quote": String($0.quote.prefix(600))]
        }
        let ideas: [[String: String]] = topics.prefix(10).map { ["name": String($0.name.prefix(80)), "description": String($0.description.prefix(300))] }
        let body = try JSONSerialization.data(withJSONObject: ["moments": Array(rows.prefix(200)), "topics": ideas])
        let data = try await send(request("POST", "api/v1/videos/\(id)/suggestions", body: body))
        return (try? JSONDecoder().decode(Reply.self, from: data))?.added ?? 0
    }

    /// The button under the video, sent on its own so a bad link can't take the captions with it.
    public func setButton(id: String, label: String, url: String) async throws {
        let body: [String: Any] = ["ctaLabel": label, "ctaUrl": url]
        _ = try await send(request("PATCH", "api/v1/videos/\(id)", body: JSONSerialization.data(withJSONObject: body)))
    }

    /// A typed link as a full web address: "calendly.com/me" becomes "https://calendly.com/me".
    public static func webAddress(_ raw: String) -> String {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty || text.lowercased().hasPrefix("https://") || text.lowercased().hasPrefix("http://") { return text }
        return "https://" + text
    }

    public func delete(id: String) async throws {
        _ = try await send(request("DELETE", "api/v1/videos/\(id)"))
    }

    /// Streams a file from disk to an upload target. The file is never loaded into memory.
    public func upload(file: URL, contentType: String, to target: UploadTarget,
                       progress: @escaping @Sendable (Double) -> Void) async throws {
        guard let url = URL(string: target.url) else { throw ShareError.badResponse }
        var r = URLRequest(url: url)
        r.httpMethod = target.method ?? "PUT"
        r.setValue(contentType, forHTTPHeaderField: "Content-Type")
        for (k, v) in target.headers ?? [:] { r.setValue(v, forHTTPHeaderField: k) }
        // Our own server needs the token; a presigned storage URL must not receive it.
        if url.host == base.host, url.port == base.port, url.scheme == base.scheme {
            r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        r.timeoutInterval = 3600
        let delegate = UploadProgress(progress)
        let (data, response) = try await URLSession.shared.upload(for: r, fromFile: file, delegate: delegate)
        guard let http = response as? HTTPURLResponse else { throw ShareError.badResponse }
        guard (200..<300).contains(http.statusCode) else {
            throw ShareError.http(http.statusCode, String(String(data: data, encoding: .utf8)?.prefix(200) ?? ""))
        }
    }
}

private final class UploadProgress: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let handler: @Sendable (Double) -> Void
    init(_ handler: @escaping @Sendable (Double) -> Void) { self.handler = handler }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                    totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        guard totalBytesExpectedToSend > 0 else { return }
        handler(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
    }
}

// MARK: - Poster

public enum Poster {
    /// Saves a JPEG of the video about a second in. Returns false if no frame could be read.
    public static func write(from video: URL, to output: URL, maxSide: CGFloat = 1280) async -> Bool {
        let asset = AVURLAsset(url: video)
        let duration = (try? await asset.load(.duration).seconds) ?? 0
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: maxSide, height: maxSide)
        let at = CMTime(seconds: min(1.0, duration / 2), preferredTimescale: 600)
        guard let (image, _) = try? await gen.image(at: at),
              let dest = CGImageDestinationCreateWithURL(output as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
        else { return false }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        return CGImageDestinationFinalize(dest)
    }
}
