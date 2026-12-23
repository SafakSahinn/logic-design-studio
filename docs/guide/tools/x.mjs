// Exploration helper: evaluates a page expression on the app over CDP and optionally saves a screenshot.
//   node docs/guide/tools/x.mjs "<js expr>" [out.png]
process.env.CDP_PORT ??= '9401';
const { connect } = await import(new URL('../../../tests/fpga-ui/cdp.mjs', import.meta.url).href);
const { writeFileSync } = await import('node:fs');
const c = await connect('');
const expr = process.argv[2];
if (expr) {
  const v = await c.ev(expr);
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
}
if (process.argv[3]) {
  await new Promise((r) => setTimeout(r, 400));
  const r = await c.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(process.argv[3], Buffer.from(r.result.data, 'base64'));
}
c.close();
