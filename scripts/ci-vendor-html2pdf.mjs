/**
 * ci-vendor-html2pdf.mjs — rebuilds public/html2pdf.bundle.min.js.
 *
 * The official html2pdf.js bundle embeds its own copies of jsPDF and DOMPurify, and
 * those copies lag behind their security fixes. This bundles the same html2pdf.js
 * source with the exact patched versions pinned below. Same global, same API.
 *
 * html2canvas stays at 1.0.0 on purpose: 1.4.x draws text about 6pt too low on our pages
 * (headings touch their underlines). It has no known advisories. Compare exported PDFs
 * by eye before changing it.
 *
 * Usage:  node scripts/ci-vendor-html2pdf.mjs
 * Then update the entry in scripts/ci-vendor-libs.mjs (version, components, sha256)
 * and any page that pins this file with an integrity hash.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const VERSIONS = { 'html2pdf.js': '0.14.0', jspdf: '4.2.1', dompurify: '3.5.2', html2canvas: '1.0.0' };
const ESBUILD = '0.25.12';
const OUT = path.resolve('public/html2pdf.bundle.min.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-html2pdf-'));
try {
  fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({
    private: true,
    dependencies: { ...VERSIONS, esbuild: ESBUILD },
    overrides: { jspdf: '$jspdf', dompurify: '$dompurify', html2canvas: '$html2canvas' },
  }));
  execSync('npm install --omit=optional --ignore-scripts --no-audit --no-fund --silent', { cwd: tmp, stdio: 'inherit' });
  // esbuild's own binary is an optional dependency, so it is fetched explicitly.
  const bin = `@esbuild/${process.platform}-${process.arch}`;
  execSync(`npm install --no-save --ignore-scripts --no-audit --no-fund --silent ${bin}@${ESBUILD}`, { cwd: tmp, stdio: 'inherit' });

  for (const [name, want] of Object.entries(VERSIONS)) {
    const got = JSON.parse(fs.readFileSync(path.join(tmp, 'node_modules', name, 'package.json'), 'utf8')).version;
    if (got !== want) throw new Error(`${name}: expected ${want}, installed ${got}`);
  }

  const { build, stop } = createRequire(path.join(tmp, 'package.json'))('esbuild');
  fs.writeFileSync(path.join(tmp, 'entry.js'),
    "import html2pdf from 'html2pdf.js/src/index.js';\nglobalThis.html2pdf = html2pdf;\n");
  await build({
    entryPoints: [path.join(tmp, 'entry.js')],
    outfile: OUT,
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2019'],
    external: ['canvg'], // jsPDF's optional SVG path, never used by html2pdf.js
    banner: { js: `/*! html2pdf.js ${VERSIONS['html2pdf.js']} + jsPDF ${VERSIONS.jspdf} + DOMPurify ${VERSIONS.dompurify} + html2canvas ${VERSIONS.html2canvas} | licences: MIT, MIT, MPL-2.0 OR Apache-2.0, MIT | built by scripts/ci-vendor-html2pdf.mjs */` },
    legalComments: 'none',
    logLevel: 'warning',
  });
  await stop(); // release esbuild's binary so the temp folder can be removed on Windows
  console.log(`wrote ${path.relative(process.cwd(), OUT)} (${fs.statSync(OUT).size} bytes)`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
