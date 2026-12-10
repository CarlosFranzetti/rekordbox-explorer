# Native USB playback on iPhone

Select the USB drive in Files, open a playlist and tap a song. The app opens the folder in place and reads the legacy rekordbox library at `PIONEER/rekordbox/export.pdb`. Only the current track's file URL goes to AVPlayer. Next, Previous, and automatic advance open the corresponding file from the drive. The queue holds track names and paths in memory. The app creates no audio files on the phone. iOS controls playback buffering and file providers may download cloud-backed files. Select the connected USB itself for direct playback.

This is a standalone iOS 16+ app. The web viewer and its Vercel deployment run separately. This first version supports legacy exports containing export.pdb and audio formats supported by AVFoundation. Keep the drive connected during playback. Close USB to release folder access.

## Run on an iPhone

On a Mac with Xcode, Node.js and XcodeGen installed, run from the repository root:

```sh
npm ci
npm run build:ios-reader
(cd ios && xcodegen generate)
open ios/RekordboxUSB.xcodeproj
```

Select the RekordboxUSB target in Xcode, choose your signing team and a bundle identifier available to it, then run on the connected iPhone. Rebuild the reader after changing the shared rekordbox parser. WebKit parses library metadata locally. Swift handles folder permissions, the queue and audio playback.

For a hardware check, select a physical USB containing a known export, play a WAV or AIFF track, seek, skip in both directions, and unplug during playback. Verify that switching drives releases the old library and that a failed read allows a retry.
