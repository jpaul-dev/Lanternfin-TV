import Foundation
import Security

enum InputError: LocalizedError {
    case address, playlist, tooLarge, unavailable, storage
    var errorDescription: String? {
        switch self {
        case .address: return "Use an HTTPS address, or an HTTP address on your home network."
        case .playlist: return "No playable entries were found. For Xtream, check that your provider offers an M3U export."
        case .tooLarge: return "This playlist exceeds 32 MB."
        case .unavailable: return "Could not load the playlist. Check the connection and account details."
        case .storage: return "Could not update the saved account on this device."
        }
    }
}

func allowedAddress(_ url: URL) -> Bool {
    guard let host = url.host?.lowercased(), !host.isEmpty, url.user == nil, url.password == nil else { return false }
    if url.scheme?.lowercased() == "https" { return true }
    guard url.scheme?.lowercased() == "http" else { return false }
    if host == "localhost" || host.hasSuffix(".local") { return true }
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    let octets = parts.compactMap { UInt8($0) }
    guard parts.count == 4, octets.count == 4, zip(parts, octets).allSatisfy({ String($0.0) == String($0.1) }) else { return false }
    return octets[0] == 10 || octets[0] == 127 || (octets[0] == 192 && octets[1] == 168) ||
        (octets[0] == 172 && (16...31).contains(octets[1]))
}

func address(_ raw: String) throws -> URL {
    guard let url = URL(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)), allowedAddress(url) else { throw InputError.address }
    return url
}

func origin(_ url: URL) -> URL? {
    guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return nil }
    parts.path = ""; parts.query = nil; parts.fragment = nil
    if (parts.scheme == "https" && parts.port == 443) || (parts.scheme == "http" && parts.port == 80) { parts.port = nil }
    return parts.url
}

struct Account: Codable {
    enum Kind: String, Codable, CaseIterable { case playlist = "M3U playlist", xtream = "Xtream account" }
    var kind: Kind = .playlist
    var location = ""
    var username = ""
    var password = ""

    func playlistURL() throws -> URL {
        let server = try address(location)
        if kind == .playlist { return server }
        guard !username.isEmpty, !password.isEmpty, server.query == nil, server.fragment == nil,
              var components = URLComponents(url: server.appendingPathComponent("get.php"), resolvingAgainstBaseURL: false) else { throw InputError.address }
        components.queryItems = [URLQueryItem(name: "username", value: username), URLQueryItem(name: "password", value: password),
                                 URLQueryItem(name: "type", value: "m3u_plus"), URLQueryItem(name: "output", value: "m3u8")]
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let result = components.url else { throw InputError.address }
        return result
    }
}

enum Vault {
    static let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "lanternfin.standalone", kSecAttrAccount as String: "playlist"]
    static func read() -> Account? {
        var find = query
        find[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(find as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Account.self, from: data)
    }
    static func save(_ account: Account) throws {
        let values: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(account),
                                    kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(values) { _, new in new } as CFDictionary, nil) == errSecSuccess else { throw InputError.storage }
        } else if status != errSecSuccess { throw InputError.storage }
    }
    static func forget() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw InputError.storage }
    }
}

struct Stream: Identifiable {
    let id: Int
    let title: String
    let group: String
    let url: URL
}

enum Catalog {
    static func parse(_ text: String, base: URL) throws -> [Stream] {
        let lines = text.trimmingCharacters(in: CharacterSet(charactersIn: "\u{feff}").union(.whitespacesAndNewlines)).components(separatedBy: .newlines)
        guard lines.first?.uppercased().hasPrefix("#EXTM3U") == true else { throw InputError.playlist }
        if lines.contains(where: { $0.hasPrefix("#EXT-X-TARGETDURATION:") || $0.hasPrefix("#EXT-X-STREAM-INF:") }) {
            return [Stream(id: 0, title: "Live stream", group: "", url: base)]
        }
        var streams: [Stream] = [], title = "", group = ""
        for value in lines {
            let line = value.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("#EXTINF:") {
                var quoted = false
                let comma = line.firstIndex { c in
                    if c == "\"" { quoted.toggle() }
                    return c == "," && !quoted
                }
                title = comma.map { String(line[line.index(after: $0)...]).trimmingCharacters(in: .whitespaces) } ?? ""
                group = ""
                if let match = line.range(of: #"group-title="([^"]*)""#, options: [.regularExpression, .caseInsensitive]) {
                    group = String(line[match].dropFirst(13).dropLast())
                }
            } else if line.hasPrefix("#EXTGRP:") { group = String(line.dropFirst(8)) }
            else if !line.isEmpty && !line.hasPrefix("#") {
                defer { title = ""; group = "" }
                guard let url = URL(string: line, relativeTo: base)?.absoluteURL, allowedAddress(url) else { continue }
                streams.append(Stream(id: streams.count, title: title.isEmpty ? "Stream \(streams.count + 1)" : title, group: group, url: url))
            }
        }
        guard !streams.isEmpty else { throw InputError.playlist }
        return streams
    }

    static func load(_ account: Account) async throws -> [Stream] {
        let url = try account.playlistURL()
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25
        config.timeoutIntervalForResource = 90
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (file, response) = try await session.download(from: url)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let base = response.url, allowedAddress(base) else { throw InputError.unavailable }
        guard (try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max) <= 32 * 1024 * 1024 else { throw InputError.tooLarge }
        try Task.checkCancellation()
        let data = try Data(contentsOf: file)
        guard let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else { throw InputError.playlist }
        return try parse(text, base: base)
    }
}
