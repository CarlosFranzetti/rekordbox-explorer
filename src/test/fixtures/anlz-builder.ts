/** A tiny ANLZ writer, from the spec's byte tables, for tests. Shared by the rebuild and attach-analysis tests. */
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const utf16 = (s: string) => [...s].flatMap((c) => be16(c.charCodeAt(0)));
const section = (tag: string, rest: number[], payload: number[]) => {
  const lh = 12 + rest.length;
  return [...ascii(tag), ...be32(lh), ...be32(lh + payload.length), ...rest, ...payload];
};
const anlzFile = (...s: number[][]) => {
  const body = s.flat();
  return new Uint8Array([...ascii('PMAI'), ...be32(28), ...be32(28 + body.length), ...new Array(16).fill(0), ...body]);
};
const ppth = (p: string) => {
  const t = [...utf16(p), 0, 0];
  return section('PPTH', be32(t.length), t);
};
const pqtz = (beats: [number, number, number][]) =>
  section('PQTZ', [...be32(0), ...be32(0x80000), ...be32(beats.length)], beats.flatMap(([n, t, ms]) => [...be16(n), ...be16(t), ...be32(ms)]));
const pcpt = (hot: number, time: number) => [
  ...ascii('PCPT'), ...be32(28), ...be32(56), ...be32(hot), ...be32(1), ...be32(0x10000), ...be16(0xffff), ...be16(0xffff),
  1, 0, 3, 232, ...be32(time), ...be32(0xffffffff), ...new Array(16).fill(0),
];
const pcob = (cues: [number, number][]) =>
  section('PCOB', [...be32(1), 0, 0, ...be16(cues.length), ...be32(cues.length)], cues.flatMap(([h, t]) => pcpt(h, t)));

export const dat = (path: string, cues: [number, number][] = [], grid: [number, number, number][] = [[1, 12800, 100], [2, 12800, 569]]) =>
  anlzFile(ppth(path), pqtz(grid), pcob(cues));

