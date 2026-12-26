// Run with: node --test tests/*.test.js
const test = require('node:test'); const assert = require('node:assert');
require('../js/data.js'); require('../js/engine.js');
const D = globalThis.RescueData, E = globalThis.RescueEngine, S = { ...E.DEFAULT_SETTINGS, coupons: true };
const order = id => D.ORDERS.find(o => o.id === id);
const saved = id => D.SAVED.find(s => s.reply === order(id).reply);
const run = (id, r, s = S, l, c) => E.decide(order(id), r === undefined ? saved(id) : r, s, l, c);
const gain = (d, m) => Math.round(d.rows.find(r => r.move === m).gain);

test('1042: UPI link, with the gains in the design', () => {
  const d = run(1042); assert.equal(d.move, 'link');
  assert.deepEqual(['link', 'rebook', 'nothing', 'return'].map(m => gain(d, m)), [379, 189, 0, -380]);
});
test('1047: rebook after 7 pm gains 77', () => { const d = run(1047); assert.equal(d.move, 'rebook'); assert.equal(gain(d, 'rebook'), 77); });
test('1051: no reply, small gain, so stay quiet', () => { const d = run(1051, null); assert.equal(d.kind, 'quiet'); assert.equal(gain(d, 'rebook'), 13); });
test('1058: a clear no means return', () => { const d = run(1058); assert.equal(d.move, 'return'); assert.equal(gain(d, 'return'), -9); });
test('1063: the rider asked for extra, so a link for the right amount', () => { const d = run(1063); assert.equal(d.move, 'link'); assert.equal(gain(d, 'link'), 251); assert.equal(gain(d, 'rebook'), 71); });
test('1066: maybe the wrong item, so recommend nothing', () => assert.equal(run(1066).kind, 'ask'));
test('a clear no still means a return, even if the rider asked for extra', () => assert.equal(E.decide(D.ORDERS[4], { ...saved(1063), wants: 'no' }, S, {}).move, 'return'));
test('1071: coupon passes all four checks', () => {
  const d = run(1071); assert.equal(d.move, 'coupon'); assert.equal(gain(d, 'link'), 114); assert.equal(gain(d, 'coupon'), 384);
});
test('agent total on the four design orders is 447', () => {
  assert.equal(gain(run(1042), 'link') + gain(run(1047), 'rebook') + 0 + gain(run(1058), 'return'), 447);
});
test('a no beats the maths even on a costly return', () => {
  const d = run(1071, { reason: 'price_or_unsure', wants: 'no', sure: true }); assert.equal(d.move, 'return');
});
test('small order: coupon adds too little, so no coupon and no message', () => {
  const d = run(1058, { reason: 'price_or_unsure', wants: 'unsure', sure: true });
  assert.equal(d.kind, 'quiet'); assert.equal(gain(d, 'link'), 14); assert.equal(gain(d, 'coupon'), 34);
});
test('coupon off, over the limit, or used before: falls back to a full-price link', () => {
  assert.equal(run(1071, undefined, { ...S, coupons: false }).move, 'link');
  assert.equal(run(1071, undefined, { ...S, couponCap: 0 }).move, 'link');
  assert.equal(E.decide({ ...order(1071), hadCoupon: true }, saved(1071), S).move, 'link');
});
test('courier limits: no link if payment is locked, no plan without an attempt left', () => {
  assert.equal(run(1042, undefined, S, null, { canChange: false, attemptsLeft: 1 }).move, 'rebook');
  assert.equal(run(1042, undefined, S, null, { canChange: true, attemptsLeft: 0 }).kind, 'ask');
});
test('learning: 3 of 10 links delivered makes it 55%, gain 142, and rebooking wins', () => {
  const l = { 'no_cash:link': { n: 10, ok: 3 } }; const d = run(1042, undefined, S, l);
  assert.equal(Math.round(E.chance('no_cash', 'link', l) * 100), 55); assert.equal(gain(d, 'link'), 142); assert.equal(d.move, 'rebook');
});
test('wording guard blocks amounts, links and discounts', () => {
  for (const t of ['Pay 1,500 now', 'Get 10% off', 'See https://x.y', 'We have a discount', '']) assert.equal(E.checkWording(t, 160).ok, false);
  assert.equal(E.checkWording('Thanks for telling us.', 160).ok, true);
});
test('every saved wording passes the guard', () => { for (const s of D.SAVED) { assert.ok(E.checkWording(s.why || s.tip, 160).ok, s.why); if (s.question) assert.ok(E.checkWording(s.question, 160).ok); if (s.opener) assert.ok(E.checkWording(s.opener, 140).ok); } });

test('a bare web address is blocked in AI wording', () => {
  for (const t of ['Pay at www.example.com', 'Go to pay.in now']) assert.equal(E.checkWording(t, 200).ok, false, t);
  assert.ok(E.checkWording('Thanks for telling us. We can send it again.', 200).ok);
});

test('acting alone is off by default and covers only links and delivery times', () => {
  const auto = { ...S, auto: true };
  assert.equal(S.auto, false); const can = (id, set) => E.canAct(run(id), set, saved(id));
  assert.equal(can(1042, S), false); assert.equal(can(1042, auto), true); assert.equal(can(1047, auto), true);
  for (const id of [1058, 1071, 1066]) assert.equal(can(id, auto), false, String(id));
});
test('one retry, and the plan says what happens if it fails', () => {
  assert.equal(E.RETRIES, 1);
  for (const m of ['link', 'coupon', 'rebook']) assert.match(E.planSteps(D.ORDERS.find(o => o.id === 1071), m, S, '').pop(), /come back/);
});
test('returns need their own permission and a clear no', () => {
  const auto = { ...S, auto: true, autoReturn: true }, no = saved(1058), d = run(1058);
  assert.equal(E.canAct(d, auto, no), true);
  assert.equal(E.canAct(d, { ...auto, autoReturn: false }, no), false);
  assert.equal(E.canAct(d, { ...auto, auto: false }, no), false);
  assert.equal(E.canAct(d, auto, { ...no, wants: 'unsure' }), false);
  assert.equal(E.canAct(d, auto, { ...no, reason: 'wrong_item' }), false);
  assert.equal(E.canAct(run(1071), auto, saved(1071)), false);
});
test('a payment that fails at the bank is not counted against links', () => {
  assert.equal(E.isFairTest('link', true, false), false); assert.equal(E.isFairTest('coupon', true, false), false);
  assert.equal(E.isFairTest('link', true, true), true); assert.equal(E.isFairTest('link', false, false), true);
  assert.equal(E.isFairTest('rebook', true, false), true);
});
test('the plan says what happens once a link is paid, and the AI avoids the word prepaid', () => {
  for (const m of ['link', 'coupon']) assert.match(E.planSteps(D.ORDERS.find(o => o.id === 1071), m, S, '')[1], /collect nothing/);
  assert.equal(E.checkWording('Change this order to prepaid.', 200).ok, false);
  assert.ok(E.checkWording('The customer can pay by UPI.', 200).ok);
});
test('coupons start switched off, and then no coupon is compared or suggested', () => {
  assert.equal(E.DEFAULT_SETTINGS.coupons, false); const d = run(1071, undefined, E.DEFAULT_SETTINGS);
  assert.equal(d.move, 'link'); assert.equal(gain(d, 'link'), 114); assert.ok(!d.rows.some(r => r.move === 'coupon'));
});
test('refused and no reply: suggest a return, never a link, and never without asking', () => {
  for (const id of [1042, 1058, 1063, 1071]) {
    const d = E.decide(order(id), null, S, {}); assert.equal(d.kind, 'plan'); assert.equal(d.move, 'return');
    assert.ok(['link', 'coupon', 'rebook'].every(m => !d.rows.some(r => r.move === m) || gain(d, m) < E.MIN_GAIN), 'no other move looks better on order ' + id);
    assert.equal(E.canAct(d, { ...S, auto: true, autoReturn: true }, null), false);
  }
});
test('refused, but nobody asked the customer: leave it to the normal retry', () => {
  const d = E.decide(order(1042), null, { ...S, question: false }, {}); assert.equal(d.kind, 'quiet'); assert.equal(d.because, 'not_asked');
});
test('not available and no reply: the courier retries as normal', () => assert.equal(E.decide(order(1047), null, S, {}).kind, 'quiet'));
test('orders left alone correct the do-nothing chance, and that can change the plan', () => {
  const learned = { 'no_cash:alone': { n: 10, ok: 9 } }, d = run(1042, undefined, S, learned);
  assert.equal(E.chance('no_cash', 'alone', learned), 0.65); assert.equal(gain(d, 'link'), 142);
  assert.equal(run(1047, undefined, S, { 'was_away:alone': { n: 10, ok: 10 } }).kind, 'quiet');
});
test('a question, damage, a wrong item or a wrong address goes to the seller, sure or not', () => {
  for (const [reason, because] of [['question', 'question'], ['damaged', 'damaged'], ['wrong_sent', 'store_error'], ['wrong_address', 'address']]) for (const sure of [true, false])
    assert.equal(run(1042, { reason, wants: 'unsure', sure }).because, because);
});
test('a later day is used, up to what the courier can hold', () => {
  const sat = Date.UTC(2026, 11, 26, 6); assert.equal(E.dayText(0, sat), 'tomorrow'); assert.equal(E.dayText(1, sat), 'tomorrow'); assert.equal(E.dayText(4, sat), 'on Wednesday, 30 December');
  assert.match(E.planSteps(order(1047), 'rebook', S, 'on Wednesday, 30 December')[0], /come again on Wednesday, 30 December and collect ₹900/);
  assert.equal(run(1047, { reason: 'was_away', wants: 'yes', sure: true, days: 5 }).move, 'rebook'); assert.equal(run(1047, { reason: 'was_away', wants: 'yes', sure: true, days: 12 }).because, 'too_late');
});
test('a smaller coupon never looks better than a bigger one', () => {
  const g = cap => run(1071, undefined, { ...S, couponCap: cap }).rows.find(r => r.move === 'coupon').gain;
  assert.ok(g(150) > g(50)); assert.equal(Math.round(g(150)), 384); assert.ok(g(50) > gain(run(1071), 'link'));
});
test('if the courier can’t change the payment, a link or coupon is never suggested', () => {
  const s = { ...S, courierChange: false };
  for (const id of [1042, 1063, 1071]) assert.equal(E.decide(order(id), saved(id), s, {}).move, 'rebook');
});
test('AI wording can’t rush the customer', () => {
  for (const t of ['Hurry, please pay soon.', 'This is your last chance.', 'You must pay today.', 'Jaldi kijiye.']) assert.equal(E.checkWording(t, 160).ok, false, t);
  assert.ok(E.checkWording('Sorry about the trouble. We can send it again.', 160).ok);
});
test('a customer who still wants the parcel never gets a return', () => {
  for (const reason of E.ENDS) assert.equal(run(1066, { reason, wants: 'yes', sure: true }).kind, 'ask', reason);
});
