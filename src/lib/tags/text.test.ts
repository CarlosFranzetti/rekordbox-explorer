import { describe, expect, it } from 'vitest';
import { GENRES, cleanText, decode8, decodeUtf16, parseBpm, parseTrackNumber, parseYear, resolveGenre } from './text';
import { bytesOf, textEnc } from './test-builders';

describe('text helpers', () => {
  it('has the standard genre list in the right places', () => {
    expect(GENRES[0]).toBe('Blues');
    expect(GENRES[17]).toBe('Rock');
    expect(GENRES[52]).toBe('Electronic');
    expect(GENRES[79]).toBe('Hard Rock');
    expect(GENRES[125]).toBe('Dance Hall');
  });

  it('resolves ID3 genre references', () => {
    expect(resolveGenre('(17)')).toBe('Rock');
    expect(resolveGenre('(17)(18)')).toBe('Rock; Techno');
    expect(resolveGenre('(4)Eurodisco')).toBe('Eurodisco');
    expect(resolveGenre('(RX)')).toBe('Remix');
    expect(resolveGenre('17')).toBe('Rock');
    expect(resolveGenre('((not a reference)')).toBe('(not a reference)');
    expect(resolveGenre('Drum & Bass')).toBe('Drum & Bass');
    expect(resolveGenre('(999)')).toBeUndefined();
  });

  it('strips NULs, byte order marks and trailing whitespace only', () => {
    expect(cleanText('Ab\u0000 \n')).toBe('Ab');
    expect(cleanText('\uFEFFx')).toBe('x');
    expect(cleanText(' \u0000 ')).toBeUndefined();
    // Unicode normalisation is left alone: composed and decomposed stay different.
    expect(cleanText('e\u0301')).toBe('e\u0301');
    expect(cleanText('\u00e9')).toBe('\u00e9');
  });

  it('decodes UTF-16 in both byte orders, with and without a mark', () => {
    expect(decodeUtf16(textEnc(1, 'Café ★'), false)).toBe('Café ★');
    expect(decodeUtf16(textEnc(2, 'Café ★'), true)).toBe('Café ★');
    expect(decodeUtf16(Uint8Array.from([0xfe, 0xff, 0x00, 0x41]), false)).toBe('A');
    expect(decodeUtf16(Uint8Array.from([0x41, 0x00, 0x42]), false)).toBe('A'); // odd trailing byte ignored
  });

  it('falls back to Latin-1 when bytes are not UTF-8', () => {
    expect(decode8(bytesOf('Café'))).toBe('Café');
    expect(decode8(new TextEncoder().encode('Café ★'))).toBe('Café ★');
  });

  it('parses numbers defensively', () => {
    expect(parseYear('2019-03-02T10:00')).toBe(2019);
    expect(parseYear('released 1999.')).toBe(1999);
    expect(parseYear('12345')).toBeUndefined();
    expect(parseBpm('128')).toBe(128);
    expect(parseBpm('127,5')).toBe(127.5);
    expect(parseBpm('0')).toBeUndefined();
    expect(parseBpm('99999')).toBeUndefined();
    expect(parseBpm('fast')).toBeUndefined();
    expect(parseTrackNumber('3/12')).toBe(3);
    expect(parseTrackNumber('x')).toBeUndefined();
  });
});
