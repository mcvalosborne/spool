import AppKit
import CryptoKit
import Foundation
import SpoolCore

/// "Connect to <site>": the browser sign-in that gives this Mac its own upload token.
///
/// 1. Spool makes a random verifier and opens <site>/connect with its SHA-256 (PKCE).
/// 2. The owner signs in on the site and presses Connect.
/// 3. The site opens spool://connect?code=…&state=…, which lands in `handle(_:)`.
/// 4. Spool sends the code and the verifier to the site and gets back a token,
///    which goes in the Keychain. A stolen code is useless without the verifier.
@MainActor
final class ConnectModel: ObservableObject {
    static let shared = ConnectModel()
    /// The site Connect opens when no address is typed. Only the official download sets
    /// one (Info.plist `SpoolDefaultSite`); a build from source asks for an address.
    static let defaultServer: String = {
        let value = Bundle.main.object(forInfoDictionaryKey: "SpoolDefaultSite") as? String
        return value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }()

    enum Status: Equatable {
        case idle
        case waiting
        case connected(String)
        case failed(String)
    }

    @Published private(set) var status: Status = .idle

    private struct Pending {
        let server: String
        let verifier: String
        let state: String
        let started: Date
    }
    private var pending: Pending?

    /// Opens the site's approval page in the browser.
    func start(server rawServer: String) {
        var server = rawServer.trimmingCharacters(in: .whitespacesAndNewlines)
        if server.isEmpty { server = Self.defaultServer }
        if server.isEmpty {
            status = .failed("Type your share site's address under Advanced first.")
            return
        }
        while server.hasSuffix("/") { server.removeLast() }
        do {
            _ = try ShareClient(serverURL: server, token: "check-address-only")
        } catch {
            status = .failed(error.localizedDescription)
            return
        }
        let verifier = Self.randomString()
        let state = Self.randomString()
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        var parts = URLComponents(string: server + "/connect")
        parts?.queryItems = [
            URLQueryItem(name: "challenge", value: challenge),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "name", value: Host.current().localizedName ?? "Mac"),
        ]
        guard let url = parts?.url else {
            status = .failed(ShareError.badURL.localizedDescription)
            return
        }
        pending = Pending(server: server, verifier: verifier, state: state, started: Date())
        status = .waiting
        NSWorkspace.shared.open(url)
    }

    func cancel() {
        pending = nil
        status = .idle
    }

    /// Forget the token on this Mac. The site still lists the Mac until it is disconnected there.
    func disconnect() {
        ShareSettings.token = ""
        status = .idle
    }

    /// Called with every spool:// link the system hands the app.
    func handle(_ url: URL) {
        if url.scheme == "spool", url.host == "supporter" { ChipIn.markSupporter(); return }
        guard url.scheme == "spool", url.host == "connect" else { return }
        NSApp.activate(ignoringOtherApps: true)
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value ?? "" }
        // The link must answer the request this Mac started, and only within 15 minutes.
        guard let pending, value("state") == pending.state,
              Date().timeIntervalSince(pending.started) < 15 * 60 else {
            status = .failed("That sign-in link doesn’t match a Connect you started here. Press Connect again.")
            return
        }
        self.pending = nil
        let code = value("code")
        Task { await exchange(code: code, pending: pending) }
    }

    private func exchange(code: String, pending: Pending) async {
        struct Reply: Decodable {
            struct Device: Decodable { let name: String }
            let token: String
            let device: Device
        }
        // Always the site the Connect started with, never an address taken from the link.
        guard let url = URL(string: pending.server + "/api/v1/connect/token") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(["code": code, "verifier": pending.verifier])
        request.timeoutInterval = 30
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard statusCode == 200, let reply = try? JSONDecoder().decode(Reply.self, from: data) else {
                let message = (try? JSONDecoder().decode([String: String].self, from: data))?["message"]
                status = .failed(message ?? "The site answered \(statusCode). Press Connect again.")
                return
            }
            ShareSettings.serverURL = pending.server
            ShareSettings.token = reply.token
            status = .connected(reply.device.name)
        } catch {
            status = .failed(error.localizedDescription)
        }
    }

    private static func randomString() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URL
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
