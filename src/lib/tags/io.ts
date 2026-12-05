/**
 * Ranged reads with a byte counter.
 *
 * Everything in this library goes through `Source`, so `bytesRead` is the
 * honest total of what left the blob. Files are tens of MB on a slow USB stick;
 * the point is that the counter stays in the tens of KB.
 */

/** Hard ceiling on one tag's worth of bytes, whatever a length field claims. */
export const MAX_TAG_BYTES = 1024 * 1024;
/** Hard ceiling on everything fetched for one file. */
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const DEFAULT_WINDOW = 8 * 1024;
const SMALL_FILE = 16 * 1024;

/**
 * Read a byte range. FileReader rather than `Blob.arrayBuffer()`: older Safari
 * lacks the latter, and jsdom's Blob does too (same pattern as `xml-file.ts`).
 */
export function readRange(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  const part = blob.slice(start, end);
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      if (typeof part.arrayBuffer === 'function') {
        part.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject);
      } else {
        reject(new Error('No way to read a Blob here.'));
      }
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(part);
  });
}

export class Source {
  readonly size: number;
  bytesRead = 0;
  readonly warnings: string[] = [];
  private win: { start: number; bytes: Uint8Array } | null = null;
  /** The first window is kept: sniffing and the tag reader both want the start of the file. */
  private headWin: { start: number; bytes: Uint8Array } | null = null;
  private budgetWarned = false;
  /** Whole-file cache for tiny files, so re-reading a few hundred bytes never counts twice. */
  private whole: Uint8Array | null = null;

  constructor(private readonly blob: Blob) {
    this.size = Number.isFinite(blob.size) ? blob.size : 0;
  }

  warn(message: string): void {
    if (!this.warnings.includes(message) && this.warnings.length < 50) this.warnings.push(message);
  }

  /**
   * Exactly `[start, end)`, clamped to the file. A failed read returns empty
   * bytes and a warning rather than throwing: a damaged drive errors mid-file.
   */
  async read(start: number, end: number): Promise<Uint8Array> {
    const s = Math.max(0, Math.min(Math.floor(start), this.size));
    const e = Math.max(s, Math.min(Math.floor(end), this.size));
    if (!(e > s)) return new Uint8Array(0);
    if (this.size <= SMALL_FILE) {
      if (!this.whole) this.whole = await this.fetch(0, this.size);
      return this.whole.slice(s, Math.min(e, this.whole.length));
    }
    return this.fetch(s, e);
  }

  private async fetch(s: number, e: number): Promise<Uint8Array> {
    if (this.bytesRead + (e - s) > MAX_TOTAL_BYTES) {
      if (!this.budgetWarned) this.warn('Stopped reading: this file needed more than 8 MB of metadata.');
      this.budgetWarned = true;
      return new Uint8Array(0);
    }
    try {
      const bytes = await readRange(this.blob, s, e);
      this.bytesRead += bytes.length;
      return bytes;
    } catch {
      this.warn(`The file could not be read at byte ${s}.`);
      return new Uint8Array(0);
    }
  }

  /**
   * `len` bytes from `start`, served from the last fetched window when it
   * covers them. Header walks make many tiny reads; on a USB stick each fetch
   * costs far more than the bytes in it, so fetch a window and reuse it. May be
   * shorter than `len` at the end of the file.
   */
  async peek(start: number, len: number, windowSize = DEFAULT_WINDOW): Promise<Uint8Array> {
    if (!(start >= 0) || !(len > 0) || start >= this.size) return new Uint8Array(0);
    const want = Math.min(len, this.size - start);
    for (const w of [this.win, this.headWin]) {
      if (w && start >= w.start && start + want <= w.start + w.bytes.length) {
        return w.bytes.subarray(start - w.start, start - w.start + want);
      }
    }
    const bytes = await this.read(start, start + Math.max(want, windowSize));
    this.win = { start, bytes };
    if (start === 0 && !this.headWin) this.headWin = this.win;
    return bytes.subarray(0, want);
  }
}
