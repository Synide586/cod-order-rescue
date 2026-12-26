// Compares three ways to choose the next step for 30 made-up replies. Needs GEMINI_API_KEY. Run: node --env-file=.env tests/compare.mjs
// Each line in replies.json: courier's label, reply, right next step (chosen before running), and the button a customer would tap.
// Buttons get the benefit of the doubt: every customer taps the right one, and "Something else" goes to the seller.
import { readFileSync } from 'node:fs';
import { POST } from '../server/agent-api.mjs';
const list = JSON.parse(readFileSync(new URL('./replies.json', import.meta.url)));
const BY_LABEL = { refused: 'return', away: 'rebook' }, BY_BUTTON = { pay: 'link', later: 'rebook', no: 'return', other: 'ask' };
const good = (want, got) => want.split('|').includes(got);
const rows = await Promise.all(list.map(async ([label, reply, want, button], i) => {
  await new Promise(r => setTimeout(r, i * 4500)); // stays under the free limit
  const t = Date.now(), res = await POST(new Request('http://local/api/agent', { method: 'POST', headers: { 'x-forwarded-for': 'r' + i }, body: JSON.stringify({ order: label === 'away' ? 1047 : 1042, reply }) }));
  const last = (await res.text()).trim().split('\n').map(l => JSON.parse(l)).at(-1), r = last.result;
  const ai = r ? r.decision.move || r.decision.kind : 'error';
  return { reply, want, label: BY_LABEL[label], button: BY_BUTTON[button], ai, reason: r ? r.reading.reason : last.error, days: r && r.reading.days, time: r && r.reading.time, q: r && (r.opener || r.question), s: ((Date.now() - t) / 1000).toFixed(1) };
}));
for (const r of rows) console.log((good(r.want, r.ai) ? 'ok   ' : 'WRONG') + ' ' + r.s + 's want ' + r.want + ', AI ' + r.ai + ' (' + r.reason + (r.days ? ', day ' + r.days : '') + (r.time ? ', ' + r.time : '') + ') | ' + r.reply + ' | ' + (r.q || ''));
for (const k of ['label', 'button', 'ai']) console.log(k, rows.filter(r => good(r.want, r[k])).length + ' of ' + rows.length);
