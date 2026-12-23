// Builds the user guide PDFs (npm run guide:pdf): xelatex twice for each edition (the second pass fills in the
// contents and the references), then copies the results to their published names.
//   node docs/guide/tools/build.mjs [tr|en ...]
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const DIR = fileURLToPath(new URL('..', import.meta.url));
const OUT = { tr: 'LDS-Kullanim-Kilavuzu.pdf', en: 'LDS-User-Guide.pdf' };
const XELATEX = process.env.XELATEX ?? (existsSync('C:/Users/safak/AppData/Local/Programs/MiKTeX/miktex/bin/x64/xelatex.exe')
  ? 'C:/Users/safak/AppData/Local/Programs/MiKTeX/miktex/bin/x64/xelatex.exe' : 'xelatex');
const langs = process.argv.slice(2).length ? process.argv.slice(2) : ['tr', 'en'];
let failed = false;
for (const lang of langs) {
  const main = `guide.${lang}`;
  for (let pass = 1; pass <= 2; pass++) {
    const r = spawnSync(XELATEX, ['-interaction=nonstopmode', '-halt-on-error', `${main}.tex`], { cwd: DIR, encoding: 'utf8' });
    if (r.status !== 0) {
      console.error(`${main}: xelatex failed (pass ${pass})\n` + (r.stdout ?? '').split('\n').filter((l) => /^!|^l\.\d+/.test(l)).slice(0, 20).join('\n'));
      failed = true;
      break;
    }
    if (pass === 2) {
      copyFileSync(join(DIR, `${main}.pdf`), join(DIR, OUT[lang]));
      console.log(`${lang}: ${OUT[lang]}`);
    }
  }
}
process.exit(failed ? 1 : 0);
