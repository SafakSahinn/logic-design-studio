// Builds the user guide PDFs (npm run guide:pdf): xelatex for each edition until the log no longer asks for a rerun
// (contents, references and the page positions of the chapter bands settle; at most four passes), then copies the
// results to their published names.
//   node docs/guide/tools/build.mjs [tr|en ...]
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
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
  for (let pass = 1; pass <= 4; pass++) {
    const r = spawnSync(XELATEX, ['-interaction=nonstopmode', '-halt-on-error', `${main}.tex`], { cwd: DIR, encoding: 'utf8' });
    if (r.status !== 0) {
      console.error(`${main}: xelatex failed (pass ${pass})\n` + (r.stdout ?? '').split('\n').filter((l) => /^!|^l\.\d+/.test(l)).slice(0, 20).join('\n'));
      failed = true;
      break;
    }
    const log = readFileSync(join(DIR, `${main}.log`), 'latin1');
    if (pass >= 2 && !/Rerun to get|Label\(s\) may have changed/.test(log)) {
      copyFileSync(join(DIR, `${main}.pdf`), join(DIR, OUT[lang]));
      console.log(`${lang}: ${OUT[lang]} (${pass} passes)`);
      break;
    }
    if (pass === 4) console.warn(`${main}: still asks for a rerun after 4 passes`);
  }
}
process.exit(failed ? 1 : 0);
