// The backend: takes one customer reply, runs the agent and streams its steps back.
// The order, prompt, tools and rules all come from the server's own files, so a visitor can only send a reply and settings.
import '../js/data.js';
import '../js/engine.js';
import '../js/agent.js';
import { callGemini } from './gemini.mjs';

const D = globalThis.RescueData, E = globalThis.RescueEngine, A = globalThis.RescueAgent;
A.useModel(callGemini);

const MAX_BODY = 12000, RUN_TIMEOUT = 40000;
const PER_MINUTE = 10, PER_DAY = 300; // for each visitor, and for this server in total
const seen = new Map(); let day = '', used = 0;

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const num = (v, min, max, fallback) => Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

function tooMany(request) {
  const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; seen.clear(); }
  const who = (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  const recent = (seen.get(who) || []).filter(t => now - t < 60000);
  if (recent.length >= PER_MINUTE || used >= PER_DAY) return true;
  recent.push(now); seen.set(who, recent); used++;
  return false;
}

// Keep only what the agent needs, in the right shape. Anything else is dropped.
export function cleanInput(body) {
  const base = D.ORDERS.find(o => o.id === (body && body.order));
  const reply = text(body && body.reply, 300);
  if (!base || !reply) return null;
  const s = body.settings || {}, settings = { ...E.DEFAULT_SETTINGS };
  settings.coupons = s.coupons === true;
  settings.courierChange = s.courierChange !== false;
  settings.couponCap = s.couponCap === 50 ? 50 : 150;
  settings.returnCost = num(s.returnCost, 0, 1000, settings.returnCost);
  const learned = {};
  for (const reason of Object.keys(D.CHANCES)) for (const move of ['link', 'coupon', 'rebook', 'alone']) {
    const l = body.learned && body.learned[reason + ':' + move];
    if (l) { const n = Math.round(num(l.n, 0, 1000, 0)); learned[reason + ':' + move] = { n, ok: Math.round(num(l.ok, 0, n, 0)) }; }
  }
  return { order: { ...base, cost: num(body.cost, 0, base.price, base.cost) }, reply, settings, learned, courier: E.courierFor(settings),
    earlier: (Array.isArray(body.earlier) ? body.earlier : []).slice(-6).map(m => text(m, 400)).filter(Boolean) };
}

export function GET() { return json(200, { live: !!process.env.GEMINI_API_KEY }); }

export async function POST(request) {
  if (!process.env.GEMINI_API_KEY) return json(503, { code: 'model_down' });
  const origin = request.headers.get('origin'), host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (origin && host && new URL(origin).host !== host) return json(403, { code: 'not_allowed' });
  let input = null;
  try { const raw = await request.text(); if (raw.length <= MAX_BODY) input = cleanInput(JSON.parse(raw)); } catch (e) { /* handled below */ }
  if (!input) return json(400, { code: 'bad_request' });
  if (tooMany(request)) return json(429, { code: 'busy' });

  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), RUN_TIMEOUT), enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(out) {
      const send = line => { try { out.enqueue(enc.encode(JSON.stringify(line) + '\n')); } catch (e) { /* the visitor left */ } };
      try { send({ result: await A.runLive({ ...input, signal: stop.signal, onStep: step => send({ step }) }) }); }
      catch (e) {
        if (!e || !e.code) console.error('agent failed:', e && e.message);
        send({ error: e && ['busy', 'unfinished'].includes(e.code) ? e.code : 'model_down' });
      }
      clearTimeout(timer);
      try { out.close(); } catch (e) { /* already closed */ }
    },
    cancel() { clearTimeout(timer); stop.abort(); }
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
