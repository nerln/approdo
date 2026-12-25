// A small QR code encoder (ISO/IEC 18004), so that the dashboard can draw the code of a poster without any package and without asking
// another site: byte mode, error correction level M, versions 1 to 10 (up to 213 bytes, far more than a booking address).
// test-generic/qr.test.mjs checks it against the matrices made by the independent "qrcode" package (scripts/make-qr.mjs uses that one).

// Level M, per version: error correction bytes per block, then the blocks as [how many, data bytes each].
const BLOCKS = [null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// ---- the field GF(256) with the polynomial 0x11d ----
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function correction(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) { const next = new Array(g.length + 1).fill(0); g.forEach((c, k) => { next[k] ^= c; next[k + 1] ^= mul(c, EXP[i]); }); g = next; }
  const rest = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) for (let k = 0; k < g.length; k++) rest[i + k] ^= mul(g[k], f); }
  return rest.slice(data.length);
}

// Data bytes, padded and interleaved with their correction bytes.
function codewords(bytes, version) {
  const [ec, ...groups] = BLOCKS[version];
  const size = groups.reduce((t, [n, d]) => t + n * d, 0);
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4); put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, size * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < size; pad ^= 0xec ^ 0x11) data.push(pad);
  const blocks = [];
  let at = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) { blocks.push(data.slice(at, at + d)); at += d; }
  const checks = blocks.map((b) => correction(b, ec));
  const out = [];
  const longest = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < longest; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ec; i++) for (const c of checks) out.push(c[i]);
  return out;
}

const MASKS = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2, (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];
const bch = (value, poly, n) => { let v = value << n; const top = 31 - Math.clz32(poly); while (v && 31 - Math.clz32(v) >= top) v ^= poly << (31 - Math.clz32(v) - top); return (value << n) | v; };

// How hard a matrix is to read (the four rules of the standard): the mask with the lowest figure is used.
function penalty(m) {
  const n = m.length;
  let p = 0, dark = 0;
  const lines = [...m, ...m.map((_, c) => m.map((row) => row[c]))];
  for (const l of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) { if (i < n && l[i] === l[i - 1]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = l.join("");
    for (const pat of ["10111010000", "00001011101"]) for (let i = s.indexOf(pat); i >= 0; i = s.indexOf(pat, i + 1)) p += 40;
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    dark += m[r][c];
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}

// The matrix of a text: rows of 0 and 1 (1 = dark), without the light border. mask: only for the tests. null when it does not fit.
export function qrMatrix(textIn, mask = null) {
  const bytes = [...new TextEncoder().encode(textIn)];
  let version = 1;
  const room = (v) => BLOCKS[v].slice(1).reduce((t, [n, d]) => t + n * d, 0) - (v < 10 ? 2 : 3);
  while (version <= 10 && room(version) < bytes.length) version++;
  if (version > 10) return null;
  const n = 17 + 4 * version;
  const m = Array.from({ length: n }, () => new Array(n).fill(null));
  const set = (r, c, v) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = v ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]]) for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
    const edge = Math.max(Math.abs(r - 3), Math.abs(c - 3));
    set(r0 + r, c0 + c, edge !== 2 && edge !== 4);
  }
  for (const r0 of ALIGN[version]) for (const c0 of ALIGN[version]) {
    if (m[r0][c0] !== null) continue;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < n - 8; i++) { if (m[6][i] === null) set(6, i, i % 2 === 0); if (m[i][6] === null) set(i, 6, i % 2 === 0); }
  // the places of the format (and version) bits, filled in once the mask is known
  const format = (value) => {
    for (let i = 0; i < 15; i++) {
      const bit = (value >> i) & 1;
      if (i < 6) set(i, 8, bit); else if (i < 8) set(i + 1, 8, bit); else set(n - 15 + i, 8, bit);
      if (i < 8) set(8, n - 1 - i, bit); else if (i < 9) set(8, 7, bit); else set(8, 14 - i, bit);
    }
    set(n - 8, 8, 1);
  };
  format(0);
  if (version >= 7) { const v = bch(version, 0x1f25, 12); for (let i = 0; i < 18; i++) { const bit = (v >> i) & 1; set(Math.floor(i / 3), n - 11 + (i % 3), bit); set(n - 11 + (i % 3), Math.floor(i / 3), bit); } }
  const free = m.map((row) => row.map((v) => v === null));
  const bits = codewords(bytes, version).flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1));
  let k = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) for (const c of [right, right - 1]) { const r = up ? n - 1 - i : i; if (free[r][c]) m[r][c] = bits[k++] || 0; }
  }
  const masked = (i) => {
    const copy = m.map((row, r) => row.map((v, c) => (free[r][c] && MASKS[i](r, c) === 0 ? v ^ 1 : v)));
    const keep = m.map((row) => row.slice());
    copy.forEach((row, r) => { m[r] = row; });
    format(bch(i, 0x537, 10) ^ 0x5412); // level M is 00, so the five bits are the mask alone
    const out = m.map((row) => row.slice());
    keep.forEach((row, r) => { m[r] = row; });
    return out;
  };
  if (mask !== null) return masked(mask);
  return [0, 1, 2, 3, 4, 5, 6, 7].map(masked).map((x) => [penalty(x), x]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
}

// The code as an SVG with its light border of 4 modules. Colours come from presentation attributes: the site allows no style attribute.
export function qrSvg(textIn, label) {
  const m = qrMatrix(textIn);
  if (!m) return "";
  const n = m.length + 8;
  let d = "";
  m.forEach((row, r) => { for (let c = 0; c < row.length; c++) if (row[c]) { let w = 1; while (row[c + w]) w++; d += `M${c + 4} ${r + 4}h${w}v1h-${w}z`; c += w; } });
  const name = String(label).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${name}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
