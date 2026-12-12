import SwiftUI
import UniformTypeIdentifiers

@main
struct USBPlayerApp: App {
    var body: some Scene { WindowGroup { LibraryView() } }
}

// Folder permission remains security scoped for the open library session.
private struct FolderPicker: UIViewControllerRepresentable {
    let picked: (URL) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(picked) }
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ picker: UIDocumentPickerViewController, context: Context) {}
    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let picked: (URL) -> Void
        init(_ picked: @escaping (URL) -> Void) { self.picked = picked }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            if let first = urls.first { picked(first) }
        }
    }
}

private struct LibraryView: View {
    @StateObject private var model = Playback()
    @State private var picking = false
    @State private var playlist: Int?
    @State private var scrub: Double?

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                if model.loadingLibrary {
                    ProgressView("Reading rekordbox library…")
                    Button("Cancel") { model.close() }
                } else if let library = model.library {
                    Picker("Playlist", selection: $playlist) {
                        Text("All tracks").tag(nil as Int?)
                        ForEach(library.playlists) { list in Text(list.name).tag(Optional(list.id)) }
                    }
                    .onChange(of: playlist) { model.selectPlaylist($0) }

                    List(model.queue.indices, id: \.self) { i in
                        let track = model.queue[i]
                        Button { model.play(i) } label: {
                            VStack(alignment: .leading) {
                                Text(track.title.isEmpty ? (track.filePath as NSString).lastPathComponent : track.title)
                                if !track.artist.isEmpty { Text(track.artist).font(.caption).foregroundStyle(.secondary) }
                            }
                        }
                    }
                    if let i = model.index {
                        VStack {
                            Text(model.queue[i].title).lineLimit(1)
                            Slider(value: Binding(get: { scrub ?? min(model.position, model.duration) },
                                                  set: { scrub = $0 }), in: 0...max(1, model.duration)) { editing in
                                if !editing, let scrub { model.seek(scrub); self.scrub = nil }
                            }.disabled(model.duration == 0).accessibilityLabel("Seek")
                            HStack {
                                Button("Previous") { model.play(i - 1) }.disabled(i == 0)
                                Spacer()
                                Button(model.starting || model.playing ? "Pause" : "Play") { model.toggle() }
                                Spacer()
                                Button("Next") { model.play(i + 1) }.disabled(i + 1 >= model.queue.count)
                            }
                        }.padding(.horizontal)
                    }
                } else {
                    Text("Choose the USB drive containing PIONEER/rekordbox/export.pdb.")
                    Button("Open USB") { picking = true }.buttonStyle(.borderedProminent)
                }
                if let message = model.message { Text(message).font(.callout).padding(.horizontal) }
            }
            .navigationTitle("Rekordbox USB")
            .toolbar {
                if model.library != nil { Button("Close USB") { model.close(); playlist = nil } }
            }
            .sheet(isPresented: $picking) {
                FolderPicker { url in picking = false; playlist = nil; model.open(url) }
            }
        }
    }
}
