# ANLZ reader
Pure reader for rekordbox analysis files (`PIONEER/USBANLZ/Pxxx/xxxxxxxx/ANLZ0000.DAT|.EXT|.2EX`).
They survive a corrupt `export.pdb`. Callers hand in bytes; nothing here touches a drive.
Never throws; a bad or overlong section ends parsing with a warning and keeps what came before.

| Tag | File | Holds | Read? |
|---|---|---|---|
| PPTH | all | audio file path, UTF-16BE | yes |
| PQTZ | DAT | beat grid (beat 1-4, BPM x100, ms) | yes |
| PCOB | DAT | memory cues, hot cues A-C, loops | yes |
| PCO2 | EXT | cues with colour, comment, quantised loops, hot cues D-H | yes |
| PWAV | DAT | 400-column waveform preview | raw bytes only |
| PSSI | EXT | phrases (intro, verse, chorus...), XOR-masked in newer files | yes |
| PVBR, PWV2-7, PWVC, PQT2 | all | VBR seek index, other waveforms, extended beat grid | no, name only in `sections` |

`mergeAnlz(dat, ext, twoEx)`: EXT cues replace the DAT cue for the same hot slot (or same
memory position and loop end); DAT-only cues stay, so a damaged EXT loses nothing.

Caveats: no real sample file with cues exists in the public test data, so PCOB/PCO2 are
checked against the spec and synthetic files only. An all-zero PCO2 colour is reported as
"no colour". Beats with a beat number outside 1-4 are dropped with a warning.

Spec (the authority): https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html
and `rekordbox_anlz.ksy` in https://github.com/Deep-Symmetry/crate-digger
Cross-check: https://pyrekordbox.readthedocs.io/en/latest/formats/anlz.html
