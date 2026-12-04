/**
 * Re-root track Location URIs in a rekordbox XML export.
 *
 * The file is edited as text, never parsed and re-serialised: a DOM round
 * trip reorders attributes, normalises quoting and line endings, and would
 * rewrite a DJ's whole library to change one drive letter. Only the bytes of
 * a matching Location value are touched; the untouched tail of each value is
 * copied verbatim rather than re-encoded.
 */

export interface LocationSummary {
  total: number;
  roots: { root: string; count: number }[];
}

export interface RelocateResult {
  xml: string;
  changed: number;
  unchanged: number;
}

/** Bucket for values we cannot read, so the counts still add up to `total`. */
const UNREADABLE_ROOT = "(unreadable)";

const ATTR_RE = /(\s)([^\s=/>"']+)(\s*=\s*)("[^"]*"|'[^']*')/g;
const SCHEME_RE = /^file:\/\/(?:localhost)?(?=\/)/i;
const ENTITY_RE = /^&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

interface Unit {
  raw: string;
  decoded: string;
}

/**
 * Splits the raw path into units that each decode on their own, so a decoded
 * prefix can be mapped back to an exact raw offset. Returns null on malformed
 * percent-encoding; callers leave such values alone.
 */
function tokenise(rest: string): Unit[] | null {
  const units: Unit[] = [];
  let i = 0;
  while (i < rest.length) {
    const ch = rest[i];
    if (ch === "&") {
      const m = ENTITY_RE.exec(rest.slice(i, i + 12));
      if (m) {
        let decoded: string;
        const body = m[1];
        if (body[0] === "#") {
          const code = body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
          if (!Number.isFinite(code) || code > 0x10ffff) return null;
          decoded = String.fromCodePoint(code);
        } else {
          decoded = NAMED[body];
        }
        // An entity that yields "%" is kept as a literal percent, not an escape start.
        units.push({ raw: m[0], decoded });
        i += m[0].length;
        continue;
      }
    }
    if (ch === "%") {
      const lead = /^%([0-9A-Fa-f]{2})/.exec(rest.slice(i, i + 3));
      if (!lead) return null;
      const b = parseInt(lead[1], 16);
      const need = b < 0x80 ? 1 : b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 0;
      if (need === 0) return null;
      const raw = rest.slice(i, i + need * 3);
      // A truncated run would otherwise be decoded as a shorter, wrong sequence.
      if (raw.length !== need * 3) return null;
      let decoded: string;
      try {
        decoded = decodeURIComponent(raw);
      } catch {
        return null;
      }
      units.push({ raw, decoded });
      i += raw.length;
      continue;
    }
    units.push({ raw: ch, decoded: ch });
    i += 1;
  }
  return units;
}

interface ParsedLocation {
  scheme: string;
  units: Unit[];
  decoded: string;
}

function parseLocation(value: string): ParsedLocation | null {
  const m = SCHEME_RE.exec(value);
  if (!m) return null;
  const units = tokenise(value.slice(m[0].length));
  if (!units) return null;
  return { scheme: m[0], units, decoded: units.map((u) => u.decoded).join("") };
}

/** Accept what a person types: backslashes, no trailing slash, no leading slash on a drive. */
function normaliseRoot(input: string): string {
  let r = input.trim().replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  if (r === "") return "";
  if (!r.startsWith("/")) r = "/" + r;
  // The trailing slash is what stops /Volumes/USB matching /Volumes/USB2.
  if (!r.endsWith("/")) r += "/";
  return r;
}

const isDriveRoot = (r: string) => /^\/[A-Za-z]:\//.test(r);

function rootOf(decoded: string): string {
  const drive = /^\/([A-Za-z]):\//.exec(decoded);
  if (drive) return `${drive[1].toUpperCase()}:/`;
  const vol = /^\/Volumes\/([^/]+)\//.exec(decoded);
  if (vol) return `/Volumes/${vol[1]}/`;
  const seg = /^\/([^/]+)\//.exec(decoded);
  return seg ? `/${seg[1]}/` : "/";
}

function escapeXml(s: string, quote: string): string {
  const out = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return quote === '"' ? out.replace(/"/g, "&quot;") : out.replace(/'/g, "&apos;");
}

function encodeRoot(root: string, quote: string): string {
  const path = root
    .split("/")
    .map((seg, i) => (i === 1 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join("/");
  return escapeXml(path, quote);
}

/** Visits every Location attribute on a TRACK start tag; returning a string replaces the value. */
function mapLocations(xml: string, fn: (value: string, quote: string) => string | null): string {
  // A hand-written scan rather than one regex over the file. The regex was
  // quadratic on a tag that never closes: every `<TRACK ` ran to the end of the
  // file looking for its `>`, and half a megabyte of garbled XML froze the tab
  // for most of a minute. This reads each character once.
  let out = "";
  let copied = 0;
  let at = 0;
  for (;;) {
    const start = xml.indexOf("<TRACK", at);
    if (start < 0) break;
    const tagNameEnd = start + 6;
    // `<TRACK` must be the whole element name, not the front of a longer one.
    if (/[\w.:-]/.test(xml.charAt(tagNameEnd))) {
      at = tagNameEnd;
      continue;
    }
    // Quote-aware, so a ">" inside an attribute value cannot end the tag early.
    let end = -1;
    let quote = 0;
    for (let i = tagNameEnd; i < xml.length; i++) {
      const c = xml.charCodeAt(i);
      if (quote) {
        if (c === quote) quote = 0;
      } else if (c === 34 || c === 39) {
        quote = c;
      } else if (c === 62) {
        end = i;
        break;
      }
    }
    // Never closed: the rest of the file is inside this tag, so there is no
    // further complete tag to find. Everything from here is left untouched.
    if (end < 0) break;

    const tag = xml.slice(start, end + 1);
    const mapped = tag.replace(ATTR_RE, (whole, ws: string, name: string, eq: string, quoted: string) => {
      if (name !== "Location") return whole;
      const quoteChar = quoted[0];
      const replaced = fn(quoted.slice(1, -1), quoteChar);
      return replaced === null ? whole : `${ws}${name}${eq}${quoteChar}${replaced}${quoteChar}`;
    });
    if (mapped !== tag) {
      out += xml.slice(copied, start) + mapped;
      copied = end + 1;
    }
    at = end + 1;
  }
  return copied === 0 ? xml : out + xml.slice(copied);
}

export function summariseLocations(xml: string): LocationSummary {
  const counts = new Map<string, number>();
  let total = 0;
  mapLocations(xml, (value) => {
    total += 1;
    const parsed = parseLocation(value);
    const root = parsed ? rootOf(parsed.decoded) : UNREADABLE_ROOT;
    counts.set(root, (counts.get(root) ?? 0) + 1);
    return null;
  });
  const roots = [...counts].map(([root, count]) => ({ root, count }));
  roots.sort((a, b) => b.count - a.count || a.root.localeCompare(b.root));
  return { total, roots };
}

export function relocateXml(xml: string, fromRoot: string, toRoot: string): RelocateResult {
  const from = normaliseRoot(fromRoot);
  const to = normaliseRoot(toRoot);
  let changed = 0;
  let unchanged = 0;

  const out = mapLocations(xml, (value, quote) => {
    const parsed = from && to ? parseLocation(value) : null;
    if (!parsed) {
      unchanged += 1;
      return null;
    }
    // Only the drive letter is case-folded; the rest of a path stays exact on purpose.
    const head = parsed.decoded.slice(0, from.length);
    const matches = isDriveRoot(from)
      ? head.slice(0, 2).toLowerCase() === from.slice(0, 2).toLowerCase() && head.slice(2) === from.slice(2)
      : head === from;
    if (!matches) {
      unchanged += 1;
      return null;
    }
    // Walk whole units until the decoded length equals the root's; a unit that
    // straddles the boundary means the root ends mid-character, so no match.
    let len = 0;
    let rawLen = 0;
    for (const u of parsed.units) {
      if (len >= from.length) break;
      len += u.decoded.length;
      rawLen += u.raw.length;
    }
    if (len !== from.length) {
      unchanged += 1;
      return null;
    }
    changed += 1;
    const tail = parsed.units
      .map((u) => u.raw)
      .join("")
      .slice(rawLen);
    return parsed.scheme + encodeRoot(to, quote) + tail;
  });

  return { xml: out, changed, unchanged };
}
