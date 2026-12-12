import AVFoundation
import SwiftUI

@MainActor
final class Playback: ObservableObject {
    @Published private(set) var library: Library?
    @Published private(set) var queue: [Track] = []
    @Published private(set) var index: Int?
    @Published private(set) var loadingLibrary = false
    @Published private(set) var playing = false
    @Published private(set) var starting = false
    @Published private(set) var position = 0.0
    @Published private(set) var duration = 0.0
    @Published var message: String?

    private var drive: USBFolder?
    private var libraryTask: Task<Void, Never>?
    private var transportTask: Task<Void, Never>?
    private var tracksByID: [Int: Track] = [:]
    private let player = AVPlayer()
    private var lookupTimeout: Task<Void, Never>?
    private var wantsPlayback = false
    private var endedObserver: NSObjectProtocol?

    func open(_ url: URL) {
        close()
        do {
            let selected = try USBFolder(url)
            drive = selected
            loadingLibrary = true
            libraryTask = Task {
                do {
                    let loaded = try await readLibrary(selected)
                    try Task.checkCancellation()
                    library = loaded
                    tracksByID = Dictionary(uniqueKeysWithValues: loaded.tracks.map { ($0.id, $0) })
                    queue = loaded.tracks
                    if queue.isEmpty { message = "This rekordbox library contains no tracks." }
                } catch {
                    guard !Task.isCancelled else { return }
                    drive = nil
                    message = "Choose the USB folder containing PIONEER/rekordbox/export.pdb. " + error.localizedDescription
                }
                loadingLibrary = false
            }
        } catch { message = error.localizedDescription }
    }

    func close() {
        libraryTask?.cancel()
        libraryTask = nil
        stopAudio()
        drive = nil
        library = nil
        tracksByID = [:]
        queue = []
        index = nil
        loadingLibrary = false
        message = nil
    }

    func selectPlaylist(_ id: Int?) {
        stopAudio()
        index = nil
        message = nil
        if let list = library?.playlists.first(where: { $0.id == id }) {
            queue = list.trackIds.compactMap { tracksByID[$0] }
        } else {
            queue = library?.tracks ?? []
        }
    }

    func play(_ offset: Int) {
        guard let drive, queue.indices.contains(offset) else { return }
        stopAudio()
        index = offset
        starting = true
        wantsPlayback = true
        message = nil
        let path = queue[offset].filePath
        // The only media URL given to AVFoundation is the current track. The
        // queue contains database rows, including while moving backward.
        lookupTimeout = Task {
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            stopAudio()
            message = "The USB did not respond. Check the connection and tap Play to retry."
        }
        transportTask = Task {
            do {
                let url = try await Task.detached(priority: .userInitiated) { try drive.file(path) }.value
                try Task.checkCancellation()
                lookupTimeout?.cancel()
                lookupTimeout = nil
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback)
                try session.setActive(true)
                let item = AVPlayerItem(url: url)
                player.replaceCurrentItem(with: item)
                endedObserver = NotificationCenter.default.addObserver(
                    forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
                ) { [weak self, weak item] _ in
                    Task { @MainActor in
                        guard let self, let item, self.player.currentItem === item else { return }
                        if self.queue.indices.contains(offset + 1) {
                            self.play(offset + 1)
                        } else { self.stopAudio() }
                    }
                }
                player.play()
                var lastPosition = -1.0
                var lastProgress = ProcessInfo.processInfo.systemUptime
                while !Task.isCancelled {
                    try await Task.sleep(nanoseconds: 250_000_000)
                    if item.status == .failed { throw item.error ?? USBError("Could not read this track.") }
                    let now = player.currentTime().seconds
                    position = now.isFinite ? max(0, now) : 0
                    let length = item.duration.seconds
                    duration = length.isFinite ? max(0, length) : 0
                    playing = player.timeControlStatus == .playing
                    starting = wantsPlayback && !playing
                    let clock = ProcessInfo.processInfo.systemUptime
                    if !wantsPlayback || position != lastPosition {
                        lastPosition = position
                        lastProgress = clock
                    } else if clock - lastProgress >= 15 {
                        throw USBError("Playback stalled. Check the USB connection and tap Play to retry.")
                    }
                }
            } catch {
                guard !Task.isCancelled else { return }
                stopAudio()
                message = error.localizedDescription
            }
        }
    }

    func toggle() {
        guard let index else { return }
        guard player.currentItem != nil else {
            if starting { stopAudio() } else { play(index) }
            return
        }
        wantsPlayback.toggle()
        if wantsPlayback { player.play() } else { player.pause() }
        starting = wantsPlayback
        playing = false
    }

    func seek(_ seconds: Double) {
        guard duration > 0 else { return }
        player.seek(to: CMTime(seconds: min(max(0, seconds), duration), preferredTimescale: 600))
    }

    private func stopAudio() {
        lookupTimeout?.cancel()
        lookupTimeout = nil
        transportTask?.cancel()
        transportTask = nil
        if let endedObserver { NotificationCenter.default.removeObserver(endedObserver) }
        endedObserver = nil
        player.pause()
        player.replaceCurrentItem(with: nil)
        wantsPlayback = false
        playing = false
        starting = false
        position = 0
        duration = 0
    }
}
