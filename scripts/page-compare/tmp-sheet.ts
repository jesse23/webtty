import fs from 'node:fs'; import path from 'node:path';
const R = process.argv[2], dist = path.resolve(process.argv[3]), out = process.argv[4], scale = Number(process.argv[5] ?? 1);
const { startServer } = await import(`${R}/native/webtty/tests/servers`); const { openChrome } = await import(`${R}/scripts/vt-compare/chrome`); const { fakeShells } = await import(`${R}/scripts/vt-compare/fake-shell`);
const { openPage, runSteps } = await import(`${R}/scripts/vt-compare/page-run`); const { STEPS } = await import(`${R}/scripts/vt-compare/browser-steps`); const { MORE_STEPS } = await import(`${R}/scripts/page-compare/more-steps`);
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const shells = await fakeShells(out); const server = await startServer('native', JSON.stringify({ cursorStyleBlink: false, colorScheme: 'dark', copyOnSelect: false, shell: shells.command }), { WEBTTY_DIST: dist }); const chrome = await openChrome(`${out}/chrome`, false);
try {
  const steps = process.env.SET === 'steps' ? STEPS : MORE_STEPS; const seen = await runSteps(await openPage(chrome.cdp, server.base, shells, scale), steps);
  for (const [i, s] of seen.entries()) { console.log(i + 1, steps[i][0], '|', s.title, '|', s.sent.join(' ').slice(0, 260), s.failed ?? ''); fs.writeFileSync(`${out}/${String(i + 1).padStart(2, '0')}.png`, Buffer.from(s.picture, 'base64')); }
  const cells = seen.map((s: any, i: number) => `<figure><img src="data:image/png;base64,${s.picture}" width=440><figcaption>${i + 1} ${steps[i][0]}</figcaption></figure>`);
  const sheet = async (part: string[], file: string) => { fs.writeFileSync(`${out}/s.html`, `<style>body{margin:4px;display:grid;grid-template-columns:repeat(4,440px);gap:6px;font:13px sans-serif;background:#888}figure{margin:0}</style>${part.join('')}`); await chrome.cdp.send('Emulation.setDeviceMetricsOverride', { width: 1790, height: 330 * Math.ceil(part.length / 4), deviceScaleFactor: 1, mobile: false }); await chrome.cdp.navigate(`file://${out}/s.html`); await new Promise((r) => setTimeout(r, 300)); fs.writeFileSync(file, Buffer.from(await chrome.cdp.screenshot(), 'base64')); };
  for (let i = 0; i * 12 < cells.length; i++) await sheet(cells.slice(i * 12, i * 12 + 12), `${out}/sheet${i + 1}.png`);
} finally { await chrome.close(); await server.stop(); shells.close(); fs.rmSync(`${out}/chrome`, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
