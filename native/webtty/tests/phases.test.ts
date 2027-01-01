// where the time goes: phases of "the shell waits for its only tab", with has() as it is and with one that searches only what is new
import { test, setDefaultTimeout } from 'bun:test';
import fs from 'node:fs'; import path from 'node:path';
import { startServer, tempHome, until } from './servers';
import { Client, open, SHELL } from './terminals';
setDefaultTimeout(170000);
const MUCH = 24_000_000;
async function fresh(c: Client, part: string) { let i = 0, rest = ''; await until(() => { while (i < c.messages.length) { const t = rest + c.messages[i++]; if (t.includes(part)) return true; rest = t.slice(1 - part.length); } return false; }, 150000); }
for (const name of ['node', 'native'] as const) for (const how of ['old', 'new']) test(`${name} ${how}`, async () => {
  const shellHome = tempHome(); const shell = path.join(shellHome, 'shell'); fs.writeFileSync(shell, SHELL, { mode: 0o755 });
  const s = await startServer(name, JSON.stringify({ shell })); const has = (c: Client, p: string) => how === 'old' ? c.has(p, 150000) : fresh(c, p);
  const t = [performance.now()]; const cpu = process.cpuUsage(); const mark = () => t.push(performance.now());
  const tab = await open(s, 'wait'); tab.acks = false;
  tab.ws.send(`yes 0123456789 | head -c ${MUCH}; : > written; echo DONE\n`);
  await until(() => tab.text.length > 2_000_000); mark();
  const other = await open(s, 'meanwhile'); other.ws.send(`yes 0123456789 | head -c ${MUCH}; echo DONE\n`);
  await has(other, 'DONE\n'); mark(); const written = fs.existsSync(path.join(s.home, 'written')); await other.close(); mark();
  tab.acks = true; tab.ws.send(JSON.stringify({ type: 'ack', chars: tab.text.length })); await has(tab, 'DONE\n'); mark();
  const u = process.cpuUsage(cpu); const srv = Bun.spawnSync(['ps', '-o', 'time=', '-p', String(s.process.pid)]).stdout.toString().trim();
  console.log(`PHASES ${name} ${how}: ` + ['2 MB', 'other 24 MB', 'close', 'rest 22 MB'].map((n, i) => `${n} ${((t[i + 1] - t[i]) / 1000).toFixed(2)}`).join(', ') + ` s; test's own cpu ${((u.user + u.system) / 1e6).toFixed(1)}, server cpu ${srv}; held ${!written}, ${tab.text.length - 5 - MUCH} extra`);
  await tab.close(); await s.stop(); fs.rmSync(shellHome, { recursive: true });
});
