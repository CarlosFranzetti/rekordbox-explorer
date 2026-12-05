import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { RelocateXmlDialog } from './RelocateXmlDialog';
import { readXmlExactly, relocatedName } from '@/lib/xml-file';
import { relocateXml } from '@/lib/xml-relocate';
import { render, cleanup } from '@/test/render';

afterEach(cleanup);

const bytesOf = (...parts: (string | number[])[]) => {
  const chunks = parts.map((p) => (typeof p === 'string' ? new TextEncoder().encode(p) : new Uint8Array(p)));
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
};

describe('readXmlExactly', () => {
  // File.text() drops the byte order mark. rekordbox may or may not write one,
  // and the file handed back must not differ from the original either way.
  it('keeps a byte order mark so it survives the round trip', async () => {
    const original = bytesOf([0xef, 0xbb, 0xbf], '<DJ_PLAYLISTS>\r\n</DJ_PLAYLISTS>');
    const text = await readXmlExactly(new Blob([original]));
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(Array.from(new TextEncoder().encode(text))).toEqual(Array.from(original));
  });

  it('refuses bytes it could not hand back unchanged', async () => {
    // Invalid UTF-8 would be silently replaced, corrupting names on the way out.
    await expect(readXmlExactly(new Blob([bytesOf('<a>', [0xff, 0xfe], '</a>')]))).rejects.toThrow();
  });

  it('returns a file with only the requested paths changed, byte for byte', async () => {
    const before = '\ufeff<COLLECTION>\r\n  <TRACK Name="Caf\u00e9" Location="file://localhost/D:/Music/Caf%C3%A9.mp3"/>\r\n</COLLECTION>\r\n';
    const text = await readXmlExactly(new Blob([before]));
    const { xml, changed } = relocateXml(text, 'D:/', 'E:/DJ/');
    expect(changed).toBe(1);
    expect(xml).toBe(before.replace('D:/Music', 'E:/DJ/Music'));
  });
});

describe('relocatedName', () => {
  it('marks the new file so it cannot be mistaken for the original', () => {
    expect(relocatedName('rekordbox.xml')).toBe('rekordbox-relocated.xml');
    expect(relocatedName('My Library.XML')).toBe('My Library-relocated.xml');
    expect(relocatedName('export')).toBe('export-relocated.xml');
  });
});

describe('RelocateXmlDialog', () => {
  it('stays out of the way until asked for, then says the original is safe', () => {
    render(<RelocateXmlDialog />);
    const container = document.body;
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    act(() => container.querySelector('button')!.click());
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Your original is not changed');
    expect(dialog.textContent).toContain('nothing is uploaded');
  });
});
