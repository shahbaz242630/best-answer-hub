/**
 * ci-vendor-libs.mjs — register + checks for third-party code copied into public/.
 *
 * npm audit and Dependabot only see package.json. Files copied into public/ are
 * invisible to them, so every such file is registered here with its real package,
 * version and sha256. maintenance-audit.mjs runs these checks on every audit:
 *
 *   offline (always 🔴): unregistered script/wasm, file changed without updating this
 *     register, registered file missing, integrity hash in a page that matches no file,
 *     a pdf.js call without its required safety option.
 *   online: known security advisories for every registered version (and anything
 *     bundled inside it), the npm dependency tree, and newer releases.
 *     High/critical = 🔴 locally and on the weekly CI run, 🟡 on PRs and deploys, so a
 *     newly published advisory cannot block an unrelated urgent fix.
 *
 * To update a library: copy the new file into public/, update version + sha256 here,
 * update any page that pins its integrity hash, then test the tools that load it.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

// `accepted`: advisory ids reviewed as not exploitable here, each with its reason.
export const LIBS = [
  { file: 'purify.min.js', pkg: 'dompurify', version: '3.5.2', sha256: '4393b00a2550753ce7ea2b54034f88d9a0759242af9d28c4315823ee52aaf4f9' },
  { file: 'html2pdf.bundle.min.js', pkg: 'html2pdf.js', version: '0.14.0', sha256: 'c8766e0a38725ec951a6a3b9a7131e3cd2657913d1e31f59b8af66a2504ea7b3',
    bundles: { jspdf: '4.2.1', dompurify: '3.5.2', html2canvas: '1.0.0' } }, // built by ci-vendor-html2pdf.mjs
  { file: 'jspdf.umd.min.js', pkg: 'jspdf', version: '4.2.1', sha256: 'e6551fcdc32f09d6853b2c5126d18d01d9447e0da618a41a11ebeee0f6c20d54' }, // loaded by js/career-pdf.js
  { file: 'mammoth.browser.min.js', pkg: 'mammoth', version: '1.13.1', sha256: '766d130ab1feed41391ca340ac880f04452688d435d696859b9e2f5c8bbbc10e' },
  { file: 'pdf.min.js', pkg: 'pdfjs-dist', version: '3.11.174', sha256: '5b5799e6f8c680663207ac5b42ee14eed2a406fa7af48f50c154f0c0b1566946',
    accepted: { 'GHSA-wgrm-67xf-hhpq': 'every getDocument call sets isEvalSupported: false (the documented workaround, enforced below) and the CSP has no unsafe-eval' } },
  { file: 'pdf.worker.min.js', pkg: 'pdfjs-dist', version: '3.11.174', sha256: 'feabdf309770ed24bba31a5467836cdc8cf639c705af27d52b585b041bb8527b',
    accepted: { 'GHSA-wgrm-67xf-hhpq': 'see pdf.min.js' } },
  { file: 'marked.min.js', pkg: 'marked', version: '15.0.0', sha256: '82c375b84779649a4a04248d75e1d4a6124e7378c48d516bccf176455e439940' },
  { file: 'highlight.min.js', pkg: 'highlight.js', version: '11.10.0', sha256: '471ef9ae90c407af440fcdc48edfeeb562106b3267bd12d99071c162fb52ed32' },
  { file: 'jszip.min.js', pkg: 'jszip', version: '3.10.1', sha256: 'acc7e41455a80765b5fd9c7ee1b8078a6d160bbbca455aeae854de65c947d59e' },
  { file: 'pdf-lib.min.js', pkg: 'pdf-lib', version: '1.17.1', sha256: '0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f' },
  { file: 'docx.iife.js', pkg: 'docx', version: '9.6.1', sha256: 'ecef72931c98461fc327aa6e95867820aced5db4c3d971ac5ad38ccda21dd360' },
  { file: 'qrcode.min.js', pkg: 'qrcodejs', version: '1.0.0', sha256: 'c541ef06327885a8415bca8df6071e14189b4855336def4f36db54bde8484f36' },
  // SheetJS stopped publishing to npm at 0.18.5; newer versions come from cdn.sheetjs.com.
  { file: 'xlsx.full.min.js', pkg: 'xlsx', version: '0.20.3', npmLatest: false, sha256: 'cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41' },
  { file: 'kokoro-js.js', pkg: 'kokoro-js', version: '1.2.1', sha256: '6067712fe4c43cdb36c762f860a5ab8d96ea1d9c8882466438eb9f3d0d20be8f' },
  { file: 'tesseract/tesseract.min.js', pkg: 'tesseract.js', version: '5.1.1', sha256: 'a8e29918d098b2b06e1012bdaeffb4aec0445c5d5654709023e0bd1f442a80e8' },
  { file: 'tesseract/worker.min.js', pkg: 'tesseract.js', version: '5.1.1', sha256: 'aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc' },
  { file: 'tesseract/tesseract-core-lstm.wasm.js', pkg: 'tesseract.js-core', version: '6.0.0', sha256: '775a35df6f2ae100e02609443e6bd5cafcd07983dd6175454ca4a432a7730687' },
  { file: 'tesseract/tesseract-core-lstm.wasm', pkg: 'tesseract.js-core', version: '6.0.0', sha256: '220e2e87551edccb85519796a170469f8ab2a8055216789e3b8b1ada18b7bc2b' },
  { file: 'tesseract/tesseract-core-simd-lstm.wasm.js', pkg: 'tesseract.js-core', version: '6.0.0', sha256: '9d7c43fb206dc9f48475228b46bf35f888fa9e6259da2e67d5a75c77049f2dc7' },
  { file: 'tesseract/tesseract-core-simd-lstm.wasm', pkg: 'tesseract.js-core', version: '6.0.0', sha256: '187d76742dfc0d8929f0b49a619f145bb6370730776c7bd0d3e20c6b2098808d' },
];

// Our own scripts in public/: not third-party, so no version to track.
export const OWN = ['chat-archive-parser.js', 'js/markdown-editor.js', 'js/career-pdf.js'];

const SERIOUS = new Set(['high', 'critical']);
const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const slash = (p) => p.replace(/\\/g, '/');

/** Offline checks. Returns a list of error strings. */
export function checkFiles(root, libs = LIBS, own = OWN) {
  const out = [];
  const pub = join(root, 'public');
  const known = new Set([...libs.map((l) => l.file), ...own]);
  const files = walk(pub);

  for (const f of files) {
    const rel = slash(relative(pub, f));
    if (/\.(c?m?js|wasm)$/i.test(rel) && !known.has(rel)) {
      out.push(`public/${rel} is not registered in scripts/ci-vendor-libs.mjs, so its version is not being checked`);
    }
  }
  for (const l of libs) {
    const f = join(pub, l.file);
    if (!existsSync(f)) { out.push(`public/${l.file} is registered but missing`); continue; }
    if (createHash('sha256').update(readFileSync(f)).digest('hex') !== l.sha256) {
      out.push(`public/${l.file} does not match its registered hash (${l.pkg} ${l.version}): update version + sha256 together`);
    }
  }

  const sri = new Set(files.filter((f) => /\.(c?m?js|css)$/i.test(f))
    .map((f) => 'sha384-' + createHash('sha384').update(readFileSync(f)).digest('base64')));
  for (const f of walk(join(root, 'src')).filter((x) => /\.(astro|ts|js|mjs)$/.test(x))) {
    const src = readFileSync(f, 'utf8');
    const rel = slash(relative(root, f));
    for (const [, hash] of src.matchAll(/integrity\s*=\s*["'](sha384-[A-Za-z0-9+/=]+)["']/g)) {
      if (!sri.has(hash)) out.push(`${rel} pins an integrity hash that matches no file in public/ (browsers will refuse to load it)`);
    }
    for (const [, args] of src.matchAll(/\bgetDocument\(([^;\n]*)/g)) {
      if (!/isEvalSupported:\s*false/.test(args)) out.push(`${rel} calls pdf.js getDocument without isEvalSupported: false`);
    }
  }
  return out;
}

async function getJson(url, body) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(15000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Advisories for [{ pkg, version }]. One version per package per request, so every hit is exact. */
async function advisoriesFor(list) {
  const rounds = [];
  const seen = new Set();
  for (const { pkg, version } of list) {
    if (seen.has(`${pkg}@${version}`)) continue;
    seen.add(`${pkg}@${version}`);
    let r = rounds.find((x) => !(pkg in x));
    if (!r) rounds.push((r = {}));
    r[pkg] = [version];
  }
  const hits = new Map();
  await Promise.all(rounds.map(async (r) => {
    const res = await getJson('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', r);
    for (const [pkg, advs] of Object.entries(res)) hits.set(`${pkg}@${r[pkg][0]}`, advs);
  }));
  return hits;
}

/** Online checks. Returns { serious, minor, info } message lists; throws if the registry is unreachable. */
export async function checkOnline(root, libs = LIBS) {
  const serious = [], minor = [], info = [];

  const parts = libs.flatMap((l) => [
    { lib: l, pkg: l.pkg, version: l.version },
    ...Object.entries(l.bundles || {}).map(([pkg, version]) => ({ lib: l, pkg, version })),
  ]);
  const hits = await advisoriesFor(parts);
  for (const { lib, pkg, version } of parts) {
    for (const a of hits.get(`${pkg}@${version}`) || []) {
      const id = a.url.split('/').pop();
      if (lib.accepted?.[id]) { info.push(`public/${lib.file}: ${id} accepted (${lib.accepted[id]})`); continue; }
      (SERIOUS.has(a.severity) ? serious : minor)
        .push(`public/${lib.file} (${pkg} ${version}) has a known ${a.severity} vulnerability: ${a.title} ${a.url}`);
    }
  }

  // npm dependency tree: one summary line; `npm audit` has the detail.
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const tree = Object.entries(lock.packages).filter(([p, v]) => p && v.version && !v.link)
    .map(([p, v]) => ({ pkg: v.name || p.split('node_modules/').pop(), version: v.version }));
  const treeHits = [...(await advisoriesFor(tree)).entries()];
  if (treeHits.length) {
    const bad = treeHits.filter(([, advs]) => advs.some((a) => SERIOUS.has(a.severity))).map(([k]) => k);
    minor.push(`${treeHits.length} npm package(s) have known vulnerabilities, ${bad.length} high/critical${bad.length ? `: ${bad.join(', ')}` : ''}. Run npm audit for detail`);
  }

  const current = new Map();
  for (const l of libs) {
    if (l.npmLatest === false) continue;
    current.set(l.pkg, l.version);
    for (const [pkg, version] of Object.entries(l.bundles || {})) current.set(pkg, version);
  }
  const outdated = (await Promise.all([...current].map(async ([pkg, version]) => {
    const { version: latest } = await getJson(`https://registry.npmjs.org/${pkg}/latest`);
    return latest === version ? null : `${pkg} ${version} → ${latest}`;
  }))).filter(Boolean);
  if (outdated.length) info.push(`Newer releases of libraries in public/: ${outdated.join(', ')}`);

  return { serious, minor, info };
}
