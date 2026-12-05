# A real rekordbox export

`export.pdb` and `exportExt.pdb` here were written by rekordbox itself, not by this
project. They come from the test data of [pyrekordbox](https://github.com/dylanljones/pyrekordbox)
(`.testdata/export/PIONEER/rekordbox/`), MIT licensed — see `LICENSE-pyrekordbox`.
They describe six demo tracks and three playlists; nobody's library is in them.

Every other fixture in this repository is synthetic, built by our own code. That is
a blind spot: a fixture we generate agrees with whatever we believe about the format.
The first time these files were read, they showed that a perfectly healthy export
was being reported as "truncated — only 85% written", because the header's
`next_unused_page` counts page numbers rekordbox has reserved, not pages in the file.

Do not edit these files. Tests that need damage should copy the bytes and damage the copy.
