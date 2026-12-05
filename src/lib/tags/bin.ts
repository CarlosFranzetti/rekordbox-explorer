/** Tiny byte readers. All return 0 past the end rather than throwing. */

export const be16 = (b: Uint8Array, at: number): number => ((b[at] << 8) | b[at + 1]) & 0xffff;
export const le16 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8)) & 0xffff;
export const be32 = (b: Uint8Array, at: number): number =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
export const le32 = (b: Uint8Array, at: number): number =>
  ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;
/** 64-bit values as doubles: exact below 2^53, far beyond any real file. */
export const be64 = (b: Uint8Array, at: number): number => be32(b, at) * 4294967296 + be32(b, at + 4);
export const le64 = (b: Uint8Array, at: number): number => le32(b, at + 4) * 4294967296 + le32(b, at);

export function fourcc(b: Uint8Array, at: number): string {
  if (at < 0 || at + 4 > b.length) return '';
  return String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
}

/** Big-endian IEEE 754 80-bit extended float: how AIFF stores its sample rate. */
export function extended80(b: Uint8Array, at: number): number {
  const exponent = (b[at] << 8) | b[at + 1];
  const hi = be32(b, at + 2);
  const lo = be32(b, at + 6);
  const e = exponent & 0x7fff;
  if (e === 0 && hi === 0 && lo === 0) return 0;
  if (e === 0x7fff) return 0; // infinity / NaN: a damaged header
  return (exponent & 0x8000 ? -1 : 1) * (hi * 4294967296 + lo) * 2 ** (e - 16383 - 63);
}
