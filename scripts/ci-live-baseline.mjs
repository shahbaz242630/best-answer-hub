/**
 * ci-live-baseline.mjs — rebuilds the IndexNow baseline from the live site.
 *
 * The deploy state lives in the Actions cache, which GitHub deletes after about a week
 * without use. The committed fallback is as old as its last commit, so after a quiet
 * spell every page would look changed and be re-submitted. The live HTML is the truth
 * about what was last deployed, so hash that instead. CI runs this on a cache miss,
 * BEFORE uploading. Read-only against the site; writes .indexnow-state.json.
 *
 *   live page exists  → its hash is the baseline (submitted only if the build differs)
 *   404 / 410         → new page, no baseline, will be submitted
 *   any other failure → treated as unchanged: a missed ping beats a false one
 */
import { computeManifest, writeManifest, diffManifest, hashHtml } from '../indexnow.mjs';

const CONCURRENCY = 8;
const built = computeManifest();
const baseline = {};
const unreadable = [];

const queue = Object.keys(built);
const total = queue.length;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (queue.length) {
    const url = queue.shift();
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'manual' });
        if (res.status === 404 || res.status === 410) break;
        if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
        baseline[url] = hashHtml(Buffer.from(await res.arrayBuffer()));
        break;
      } catch (err) {
        if (attempt < 3) continue;
        unreadable.push(`${url} (${err.message})`);
        baseline[url] = built[url];
        break;
      }
    }
  }
}));

writeManifest(baseline);
console.log(`🌐 IndexNow baseline rebuilt from the live site: ${Object.keys(baseline).length}/${total} pages, ${diffManifest(baseline, built).length} differ from this build.`);
if (unreadable.length) console.log(`⚠️  ${unreadable.length} page(s) could not be read and will not be submitted:\n   ${unreadable.join('\n   ')}`);
