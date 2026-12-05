import { describe, expect, it } from "vitest";
import { relocateXml, summariseLocations } from "./xml-relocate";

const track = (loc: string, q = '"') =>
  `<TRACK TrackID="1" Name="x" Location=${q}${loc}${q} Kind="MP3 File"/>`;
const doc = (...tracks: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<DJ_PLAYLISTS Version="1.0.0">\n<COLLECTION Entries="${tracks.length}">\n${tracks.join("\n")}\n</COLLECTION>\n</DJ_PLAYLISTS>\n`;

describe("summariseLocations", () => {
  it("groups by decoded root, sorted by count", () => {
    const xml = doc(
      track("file://localhost/D:/Music/a.mp3"),
      track("file://localhost/d:/Other/b.mp3"),
      track("file://localhost/Volumes/LOS%2002/x.mp3"),
      track("file://localhost/Users/me/c.mp3"),
    );
    expect(summariseLocations(xml)).toEqual({
      total: 4,
      roots: [
        { root: "D:/", count: 2 },
        { root: "/Users/", count: 1 },
        { root: "/Volumes/LOS 02/", count: 1 },
      ],
    });
  });

  it("ignores non-TRACK elements and tracks without Location", () => {
    const xml = `<X Location="file://localhost/D:/a"/><TRACK Key="1"/><TRACK Location='file://localhost/E:/b.mp3'/>`;
    expect(summariseLocations(xml)).toEqual({ total: 1, roots: [{ root: "E:/", count: 1 }] });
  });

  it("counts unreadable values so totals add up", () => {
    const s = summariseLocations(doc(track("file://localhost/D:/%E0%A4%A.mp3"), track("D:/nope")));
    expect(s.total).toBe(2);
    expect(s.roots).toEqual([{ root: "(unreadable)", count: 2 }]);
  });
});

describe("relocateXml", () => {
  it("moves a Windows drive to another drive and folder", () => {
    const xml = doc(track("file://localhost/D:/Music/House/a.mp3"));
    const r = relocateXml(xml, "D:/Music/", "E:/DJ/");
    expect(r.xml).toBe(doc(track("file://localhost/E:/DJ/House/a.mp3")));
    expect(r).toMatchObject({ changed: 1, unchanged: 0 });
  });

  it("matches the drive letter case-insensitively but the rest exactly", () => {
    const xml = doc(track("file://localhost/d:/Music/a.mp3"), track("file://localhost/D:/music/b.mp3"));
    const r = relocateXml(xml, "D:/Music/", "E:/Music/");
    expect(r.xml).toBe(doc(track("file://localhost/E:/Music/a.mp3"), track("file://localhost/D:/music/b.mp3")));
    expect(r).toMatchObject({ changed: 1, unchanged: 1 });
  });

  it("renames a macOS volume", () => {
    const xml = doc(track("file://localhost/Volumes/OLD/Crate/a.mp3"));
    const r = relocateXml(xml, "/Volumes/OLD/", "/Volumes/NEW/");
    expect(r.xml).toBe(doc(track("file://localhost/Volumes/NEW/Crate/a.mp3")));
  });

  it("moves only the matching root in a mixed library", () => {
    const xml = doc(track("file://localhost/D:/a.mp3"), track("file://localhost/C:/b.mp3"));
    const r = relocateXml(xml, "D:/", "E:/");
    expect(r.xml).toBe(doc(track("file://localhost/E:/a.mp3"), track("file://localhost/C:/b.mp3")));
    expect(r).toMatchObject({ changed: 1, unchanged: 1 });
  });

  it("does not match a root that is a prefix of another name", () => {
    const xml = doc(track("file://localhost/Volumes/USB2/a.mp3"), track("file://localhost/Volumes/USB/a.mp3"));
    for (const from of ["/Volumes/USB", "/Volumes/USB/"]) {
      const r = relocateXml(xml, from, "/Volumes/NEW");
      expect(r.xml).toBe(doc(track("file://localhost/Volumes/USB2/a.mp3"), track("file://localhost/Volumes/NEW/a.mp3")));
      expect(r).toMatchObject({ changed: 1, unchanged: 1 });
    }
  });

  it("tolerates backslashes and missing trailing slashes in user input", () => {
    const xml = doc(track("file://localhost/D:/Music/a.mp3"));
    const r = relocateXml(xml, "D:\\Music", "E:\\DJ\\Sets");
    expect(r.xml).toBe(doc(track("file://localhost/E:/DJ/Sets/a.mp3")));
  });

  it("matches a root with spaces, # and unicode, and encodes the new root", () => {
    const xml = doc(track("file://localhost/D:/My%20Music%20%23/Caf%C3%A9/a.mp3"));
    const r = relocateXml(xml, "D:/My Music #/", "E:/Dj & Café/");
    expect(r.xml).toBe(doc(track("file://localhost/E:/Dj%20%26%20Caf%C3%A9/Caf%C3%A9/a.mp3")));
  });

  it("decodes XML entities before comparing and leaves the tail verbatim", () => {
    const loc = "file://localhost/D:/R&amp;B/Don't%20Stop &amp; Go.mp3";
    const r = relocateXml(doc(track(loc)), "D:/R&B/", "E:/Soul/");
    // The tail keeps its original entity and raw characters; it is not re-encoded.
    expect(r.xml).toBe(doc(track("file://localhost/E:/Soul/Don't%20Stop &amp; Go.mp3")));
    expect(r.changed).toBe(1);
  });

  it("matches a percent-encoded multibyte root", () => {
    const r = relocateXml(
      doc(track("file://localhost/Volumes/%E6%97%A5%E6%9C%AC/a.mp3")),
      "/Volumes/日本/",
      "/Volumes/JP/",
    );
    expect(r.xml).toBe(doc(track("file://localhost/Volumes/JP/a.mp3")));
  });

  it("preserves BOM and CRLF line endings", () => {
    const xml =
      "\uFEFF" + doc(track("file://localhost/D:/a.mp3"), track("file://localhost/D:/b.mp3")).replace(/\n/g, "\r\n");
    const r = relocateXml(xml, "D:/", "E:/");
    expect(r.xml.startsWith("\uFEFF<?xml")).toBe(true);
    expect(r.xml).toBe(xml.replace(/D:\//g, "E:/"));
    expect(/[^\r]\n/.test(r.xml)).toBe(false);
  });

  it("is byte-identical outside changed values", () => {
    const xml =
      '\uFEFF<?xml version="1.0"?>\r\n<DJ_PLAYLISTS>\r\n  <TRACK   Name = \'q\'  Location = "file://localhost/D:/a%20b.mp3"\tKind="x" />\r\n  <TRACK Location="file://localhost/C:/keep.mp3" Name="k"/>\r\n<NODE Name="D:/"/>\r\n</DJ_PLAYLISTS>';
    const r = relocateXml(xml, "D:/", "E:/New Dir/");
    const restored = r.xml.replace("file://localhost/E:/New%20Dir/a%20b.mp3", "file://localhost/D:/a%20b.mp3");
    expect(restored).toBe(xml);
    expect(r.xml).not.toBe(xml);
  });

  it("supports single-quoted attributes, escaping an apostrophe in the new root", () => {
    const xml = doc(track("file://localhost/D:/a.mp3", "'"));
    const r = relocateXml(xml, "D:/", "E:/DJ's/");
    expect(r.xml).toBe(doc(track("file://localhost/E:/DJ&apos;s/a.mp3", "'")));
  });

  it("leaves malformed percent-encoding unchanged and counts it", () => {
    const bad = track("file://localhost/D:/bad%ZZ.mp3");
    const trunc = track("file://localhost/D:/trunc%E3%81.mp3");
    const xml = doc(bad, trunc, track("file://localhost/D:/ok.mp3"));
    let r: ReturnType<typeof relocateXml> | undefined;
    expect(() => {
      r = relocateXml(xml, "D:/", "E:/");
    }).not.toThrow();
    expect(r?.xml).toBe(doc(bad, trunc, track("file://localhost/E:/ok.mp3")));
    expect(r).toMatchObject({ changed: 1, unchanged: 2 });
  });

  it("returns the input untouched when nothing matches", () => {
    const xml = doc(track("file://localhost/C:/a.mp3"));
    const r = relocateXml(xml, "D:/", "E:/");
    expect(r.xml).toBe(xml);
    expect(r).toMatchObject({ changed: 0, unchanged: 1 });
  });

  it("does nothing for an empty root", () => {
    const xml = doc(track("file://localhost/C:/a.mp3"));
    expect(relocateXml(xml, "", "E:/")).toEqual({ xml, changed: 0, unchanged: 1 });
  });
});

describe("a file that is not well-formed", () => {
  // The old single regex was quadratic here: 560 KB took 43 seconds.
  it("finishes quickly on thousands of tags that never close", () => {
    const hostile = "<TRACK ".repeat(200_000);
    const started = performance.now();
    const result = relocateXml(hostile, "D:/", "E:/");
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.xml).toBe(hostile);
    expect(result.changed).toBe(0);
  });

  it("still relocates the complete tags before one that is cut off", () => {
    const xml =
      '<TRACK Location="file://localhost/D:/a.mp3"/>\n<TRACK Location="file://localhost/D:/b.mp3';
    const result = relocateXml(xml, "D:/", "E:/");
    expect(result.changed).toBe(1);
    expect(result.xml).toBe(
      '<TRACK Location="file://localhost/E:/a.mp3"/>\n<TRACK Location="file://localhost/D:/b.mp3',
    );
  });

  it("does not mistake a longer element name for a track", () => {
    const xml = '<TRACKLIST Location="file://localhost/D:/a.mp3"/>';
    expect(relocateXml(xml, "D:/", "E:/").xml).toBe(xml);
  });

  it("stays fast on a large well-formed collection", () => {
    const row = '<TRACK TrackID="1" Name="x" Location="file://localhost/D:/Music/x.mp3"/>\n';
    const big = row.repeat(100_000);
    const started = performance.now();
    const result = relocateXml(big, "D:/", "E:/");
    expect(result.changed).toBe(100_000);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
