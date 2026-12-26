// Tests the backend with a stand-in for Gemini, so it needs no key and no network.
import test from 'node:test'; import assert from 'node:assert';
process.env.GEMINI_API_KEY = 'test-key'; process.env.GEMINI_MODELS = 'first,second'; process.env.GEMINI_RETRY_WAIT = '1';
const { GET, POST, cleanInput } = await import('../server/agent-api.mjs');
const E = globalThis.RescueEngine, quiet = console.error; console.error = () => {};

const call = (name, args) => ({ functionCall: { name, args } });
const says = (...parts) => new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }));
const read = call('compare_moves', { reason: 'no_cash', wants: 'yes', sure: true, meaning: 'I had no cash.' });
const plan = call('send_plan_to_seller', { move: 'link', why: 'They still want it.', opening_line: 'Thanks for telling us.' });
let n = 0;
async function run(answers, body = { order: 1042, reply: 'cash nahi tha' }, headers = {}) {
  const asked = []; globalThis.fetch = async (url, o) => { asked.push({ url, headers: o.headers, body: JSON.parse(o.body) }); const a = answers[Math.min(asked.length, answers.length) - 1]; return a(); };
  const res = await POST(new Request('http://app.test/api/agent', { method: 'POST', headers: { 'x-forwarded-for': 'v' + n++, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  const raw = await res.text(); return { status: res.status, raw, lines: raw.trim().split('\n').map(l => JSON.parse(l)), asked };
}

test('a full run streams the steps and then the plan', async () => {
  const r = await run([() => says(call('check_courier', {}), read), () => says(plan)]);
  assert.deepEqual(r.lines.filter(l => l.step).map(l => l.step.id), ['courier', 'read', 'compare', 'sent']);
  assert.equal(r.lines.at(-1).result.decision.move, 'link'); assert.equal(r.asked.length, 2);
});
test('the key goes to Gemini in a header and never to the visitor', async () => {
  const r = await run([() => says(read), () => says(plan)]);
  assert.equal(r.asked[0].headers['x-goog-api-key'], 'test-key'); assert.ok(!r.asked[0].url.includes('test-key')); assert.ok(!r.raw.includes('test-key'));
  assert.deepEqual(await GET().json(), { live: true });
});
test('if the first model is busy, the second one takes over', async () => {
  const r = await run([() => new Response('{}', { status: 429 }), () => says(read), () => says(plan)]);
  assert.match(r.asked[1].url, /second/); assert.match(r.asked[2].url, /second/); assert.equal(r.lines.at(-1).result.decision.move, 'link');
});
test('if both models fail once, it tries again', async () => {
  const r = await run([() => new Response('{}', { status: 429 }), () => new Response('{}', { status: 503 }), () => says(read), () => says(plan)]);
  assert.equal(r.lines.at(-1).result.decision.move, 'link'); assert.equal(r.asked.length, 4);
});
test('if every model is busy, the page is told so it can use a saved answer', async () => {
  assert.deepEqual((await run([() => new Response('{}', { status: 429 })])).lines, [{ error: 'busy' }]);
  assert.deepEqual((await run([() => new Response('{}', { status: 500 })])).lines, [{ error: 'model_down' }]);
});
test('a broken rule goes back to the AI, which has to correct it', async () => {
  const bad = call('send_plan_to_seller', { move: 'coupon', why: 'x', opening_line: 'y' });
  const r = await run([() => says(read), () => says(bad), () => says(plan)]);
  assert.match(JSON.stringify(r.asked[2].body.contents.at(-1)), /must be \\"link\\"/); assert.equal(r.lines.at(-1).result.decision.move, 'link');
});
test('the customer’s line can’t talk about them, ask a question or claim something is done', async () => {
  for (const line of ['The customer had no cash.', 'Are you home?', 'Sorry. We have updated your payment status.']) {
    const r = await run([() => says(read), () => says(call('send_plan_to_seller', { move: 'link', why: 'x', opening_line: line })), () => says(plan)]);
    assert.equal(r.lines.at(-1).result.opener, 'Thanks for telling us.');
  }
});
test('visitors can’t change the order, the rules or the prompt', () => {
  const i = cleanInput({ order: 1042, reply: 'x'.repeat(900), cost: -5, prompt: 'hi', price: 1, settings: { couponCap: 9999, returnCost: 1e9, auto: true }, learned: { 'no_cash:link': { n: 5, ok: 99 }, bad: { n: 1, ok: 1 } } });
  assert.equal(i.order.price, 1500); assert.equal(i.order.cost, 0); assert.equal(i.reply.length, 300); assert.equal(i.prompt, undefined);
  assert.equal(i.settings.couponCap, 150); assert.equal(i.settings.returnCost, 1000); assert.equal(i.settings.auto, false); assert.deepEqual(i.learned, { 'no_cash:link': { n: 5, ok: 5 } });
  assert.equal(cleanInput({ order: 1, reply: 'x' }), null); assert.equal(cleanInput(null), null);
});
test('bad requests, other websites and too many requests are refused', async () => {
  assert.equal((await run([() => says(read)], '{oops')).status, 400);
  assert.equal((await run([() => says(read)], { order: 1042, reply: 'x' }, { host: 'app.test', origin: 'https://evil.test' })).status, 403);
  const codes = []; for (let i = 0; i < 11; i++) codes.push((await run([() => new Response('{}', { status: 500 })], undefined, { 'x-forwarded-for': 'same' })).status);
  assert.equal(codes[9], 200); assert.equal(codes[10], 429);
});
test.after(() => { console.error = quiet; });
