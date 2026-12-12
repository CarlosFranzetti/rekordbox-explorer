import Foundation
import WebKit

struct Track: Decodable, Identifiable {
    let id: Int
    let title: String
    let artist: String
    let filePath: String
}

struct Playlist: Decodable, Identifiable {
    let id: Int
    let name: String
    let trackIds: [Int]
}

struct Library: Decodable {
    let tracks: [Track]
    let playlists: [Playlist]
}

// Ownership follows the drive, including in-flight reads when another USB is selected.
final class USBFolder {
    let url: URL

    init(_ selected: URL) throws {
        guard selected.startAccessingSecurityScopedResource() else {
            throw USBError("Access to this folder expired. Choose the USB again.")
        }
        url = selected
    }

    deinit { url.stopAccessingSecurityScopedResource() }

    func file(_ path: String) throws -> URL {
        let parts = path.replacingOccurrences(of: "\\", with: "/").split(separator: "/")
        guard !parts.isEmpty, !parts.contains(".."), !parts.contains(".") else {
            throw USBError("The library contains an invalid file path.")
        }
        let root = url.resolvingSymlinksInPath().standardizedFileURL
        let file = parts.reduce(root) { $0.appendingPathComponent(String($1)) }
            .resolvingSymlinksInPath().standardizedFileURL
        guard file.pathComponents.starts(with: root.pathComponents) else {
            throw USBError("This file is outside the selected USB.")
        }
        return file
    }
}

struct USBError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// Coordinate provider reads off the UI thread. Transfer only the database into the
// existing web parser, in bounded messages to avoid base64-encoding the whole library.
private func databaseBytes(_ drive: USBFolder) throws -> Data {
    let url = try drive.file("PIONEER/rekordbox/export.pdb")
    let coordinator = NSFileCoordinator()
    var coordinationError: NSError?
    var result: Result<Data, Error>?
    coordinator.coordinate(readingItemAt: url, options: [], error: &coordinationError) { file in
        result = Result {
            let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size <= 500 * 1024 * 1024 else { throw USBError("This library exceeds 500 MB.") }
            return try Data(contentsOf: file, options: .mappedIfSafe)
        }
    }
    if let error = coordinationError { throw error }
    guard let result else { throw USBError("Could not open export.pdb. Choose the root folder of the USB.") }
    return try result.get()
}

@MainActor
func readLibrary(_ drive: USBFolder) async throws -> Library {
    let data = try await Task.detached(priority: .userInitiated) { try databaseBytes(drive) }.value
    try Task.checkCancellation()
    guard let script = Bundle.main.url(forResource: "reader", withExtension: "js") else {
        throw USBError("The app is missing its rekordbox reader.")
    }
    let parser = WKWebView()
    _ = try await parser.evaluateJavaScript(String(contentsOf: script, encoding: .utf8) + "\n;true")
    let chunk = 256 * 1024
    for start in stride(from: 0, to: data.count, by: chunk) {
        try Task.checkCancellation()
        let bytes = data[start..<min(start + chunk, data.count)]
        _ = try await parser.callAsyncJavaScript("USBReader.append(bytes); return true",
            arguments: ["bytes": bytes.base64EncodedString()], in: nil, contentWorld: .page)
    }
    guard let json = try await parser.callAsyncJavaScript("return await USBReader.library()",
        arguments: [:], in: nil, contentWorld: .page) as? String else {
        throw USBError("The library could not be read.")
    }
    return try JSONDecoder().decode(Library.self, from: Data(json.utf8))
}
