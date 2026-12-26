// Drives the live agent with a stand-in model, to test the tools and guards.
const test = require('node:test'); const assert = require('node:assert');
require('../js/data.js'); require('../js/engine.js');
let script;
globalThis.claude = { use: async () => Object.assign(async (prompt, o) => {
  await script(Object.fromEntries(o.tools.map(t => [t.name, i => t.execute(i || {}, {})])), prompt);
  await new Promise(r => setTimeout(r, 5));
  if (o.signal.aborted) throw { code: 'cancelled' };
  return { text: 'done' };
}, { limits: async () => ({ tools: { maxCount: 8 } }) }) };
require('../js/agent.js');
const A = globalThis.RescueAgent, D = globalThis.RescueData, S = { ...globalThis.RescueEngine.DEFAULT_SETTINGS, coupons: true };
const ctx = (id, reply) => { const seen = []; return { seen, order: D.ORDERS.find(o => o.id === id), reply, settings: S, learned: {}, courier: { canChange: true, attemptsLeft: 1 }, onStep: s => seen.push(s.id) }; };

test('normal run sends the best move and stops early', async () => {
  assert.equal(await A.connect(), true);
  script = async t => { t.check_courier(); const r = t.compare_moves({ reason: 'no_cash', wants: 'yes', sure: true, meaning: 'I had no cash.' });
    assert.equal(r.next, 'send_plan'); assert.equal(r.move, 'link');
    t.send_plan_to_seller({ move: 'link', why: 'They still want it.', opening_line: 'Thanks for telling us.' }); };
  const c = ctx(1042, 'x'), r = await A.runLive(c);
  assert.equal(r.decision.move, 'link'); assert.deepEqual(c.seen, ['courier', 'read', 'compare', 'sent']);
});
test('the AI cannot swap the move, promise money off or skip the maths', async () => {
  script = async t => {
    assert.throws(() => t.send_plan_to_seller({ move: 'link', why: 'a', opening_line: 'b' }), /compare_moves first/);
    t.compare_moves({ reason: 'does_not_want', wants: 'no', sure: true, meaning: 'No.' });
    assert.throws(() => t.send_plan_to_seller({ move: 'coupon', why: 'a', opening_line: 'b' }), /must be "return"/);
    assert.throws(() => t.send_plan_to_seller({ move: 'return', why: 'Offer 50% off', opening_line: '' }), /numbers/);
    t.send_plan_to_seller({ move: 'return', why: 'They said no.', opening_line: '' });
  };
  assert.equal((await A.runLive(ctx(1071, 'x'))).decision.move, 'return');
});
test('an unsure reading sends no plan', async () => {
  script = async t => { const r = t.compare_moves({ reason: 'other', wants: 'unsure', sure: false, meaning: '?' }); assert.equal(r.next, 'ask_seller');
    assert.throws(() => t.send_plan_to_seller({ move: 'link', why: 'a', opening_line: 'b' }), /No plan/); assert.throws(() => t.flag_to_seller({ note: 'Offer 10% off' }), /numbers/); t.flag_to_seller({ note: 'The reply is unclear.', question: 'Could you tell us more?' }); };
  const r = await A.runLive(ctx(1042, 'x')); assert.equal(r.decision.kind, 'ask'); assert.equal(r.question, 'Could you tell us more?');
  assert.deepEqual(r.trace.map(x => [x.tool, !!x.blocked]), [['compare_moves', false], ['send_plan_to_seller', true], ['flag_to_seller', true], ['flag_to_seller', false]]);
});
test('a model that never finishes is reported', async () => {
  script = async () => {}; await assert.rejects(A.runLive(ctx(1042, 'x')), e => e.code === 'unfinished');
});
test('a strange delivery time is dropped', async () => {
  script = async t => { t.compare_moves({ reason: 'was_away', wants: 'yes', sure: true, meaning: 'm', preferred_time: '<b>now</b>' }); t.send_plan_to_seller({ move: 'rebook', why: 'They were out.', opening_line: 'Thanks.' }); };
  assert.equal((await A.runLive(ctx(1047, 'x'))).reading.time, '');
});
test('a wrong item sent by the store goes to the seller', async () => {
  script = async t => { assert.equal(t.compare_moves({ reason: 'wrong_sent', wants: 'unsure', sure: true, meaning: '' }).next, 'ask_seller'); assert.throws(() => t.flag_to_seller({ note: 'Check what was packed.', question: 'Should we process a return for the customer?' }), /goes to the customer/); t.flag_to_seller({ note: 'Check what was packed.', question: '' }); };
  assert.equal((await A.runLive(ctx(1047, 'x'))).decision.because, 'store_error');
});
test('a question, damage or a wrong address gets fixed wording, with no second AI call', async () => {
  for (const [reason, because, q] of [['question', 'question', ''], ['damaged', 'damaged', 'Sorry about that. Was only the box damaged, or the item too?'], ['wrong_address', 'address', 'Please send us your full address with the pin code.']]) {
    script = async t => { t.compare_moves({ reason, wants: 'unsure', sure: true, meaning: 'm' }); };
    const c = ctx(1042, 'x'), r = await A.runLive(c); assert.equal(r.decision.because, because); assert.equal(r.question, q); assert.ok(c.seen.includes('asked') || c.seen.includes('sent'));
  }
});
test('days are kept apart from times', async () => {
  script = async t => { t.compare_moves({ reason: 'was_away', wants: 'yes', sure: true, meaning: 'm', preferred_time: 'after next Tuesday', later_date: new Date(Date.now() + 4 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) }); t.send_plan_to_seller({ move: 'rebook', why: 'They are away.', opening_line: 'Thanks.' }); };
  const r = (await A.runLive(ctx(1047, 'x'))).reading; assert.equal(r.time, ''); assert.equal(r.days, 4);
});
test('saved text is not reused when settings change the plan', () => {
  const o = D.ORDERS.find(x => x.id === 1071), rd = A.savedReading(o.reply), on = { ...globalThis.RescueEngine.DEFAULT_SETTINGS, coupons: true }, c = globalThis.RescueEngine.courierFor(on);
  assert.equal(A.solve(o, rd, on, {}, c).decision.move, 'coupon'); assert.notEqual(A.solve(o, rd, on, {}, c).why, rd.why);
  assert.equal(A.solve(o, rd, globalThis.RescueEngine.DEFAULT_SETTINGS, {}, c).why, rd.why);
});
