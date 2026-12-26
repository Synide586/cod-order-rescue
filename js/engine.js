// The rules. Plain arithmetic and limits, with no AI in this file.
(function (root) {
  const { COUPONS, CHANCES } = root.RescueData;
  const MESSAGE_COST = 1;      // rupees per message
  const MIN_GAIN = 25;         // below this, don't disturb the seller
  const MIN_COUPON_EXTRA = 100; // a coupon must beat a full-price link by this much
  const PRIOR = 10;            // a starting guess counts as 10 past orders

  const DEFAULT_SETTINGS = { agentOn: true, question: true, coupons: false, couponCap: 150, returnCost: 100, courierChange: true, auto: false, autoReturn: false };
  // Moves the agent may make alone when the seller allows it: they cost nothing extra and can be undone.
  const AUTO_MOVES = ['link', 'rebook'];
  // After a failed delivery the courier tries once more. If that fails, the parcel comes back.
  const RETRIES = 1;

  // The courier can hold a parcel for only so long. 7 days is our assumption.
  const HOLD_DAYS = 7;

  // Some couriers may not let a cash order become a paid one. Then a payment link is never suggested.
  const courierFor = settings => ({ canChange: settings.courierChange !== false, attemptsLeft: RETRIES });
  // A coupon worth 3% of the price or more gets the full coupon estimate. A smaller one gets a smaller lift. 3% is our guess.
  const FULL_COUPON = 0.03;

  // Chance of delivery, corrected by results seen so far
  function chance(reason, move, learned) {
    const start = (CHANCES[reason] || {})[move];
    if (start === undefined) return null;
    const seen = learned && learned[reason + ':' + move];
    return seen ? (start * PRIOR + seen.ok) / (PRIOR + seen.n) : start;
  }

  // A payment that failed because of the bank or UPI says nothing about whether links work, so it isn't counted.
  // If the customer paid on a later try, the link did get its fair chance.
  const isFairTest = (move, bankFailed, paid) => !(['link', 'coupon'].includes(move) && bankFailed && !paid);

  function saveValue(order, settings) {
    return order.price - order.cost + (order.returnCost || settings.returnCost);
  }

  function couponFor(order, settings) {
    return COUPONS.filter(c => order.price >= c.minOrder && c.off <= settings.couponCap)
      .sort((a, b) => b.off - a.off)[0] || null;
  }

  function compareMoves(order, reason, settings, learned) {
    const value = saveValue(order, settings);
    const alone = chance(reason, 'alone', learned);
    if (alone === null) return [];
    const row = (move, p, extraCost, coupon) =>
      ({ move, chance: p, gain: (p - alone) * value - extraCost, coupon });
    const coupon = couponFor(order, settings);
    const link = chance(reason, 'link', learned), rebook = chance(reason, 'rebook', learned);
    const rows = [row('link', link, MESSAGE_COST)];
    if (coupon && settings.coupons) {
      const p = link + (chance(reason, 'coupon', learned) - link) * Math.min(1, coupon.off / order.price / FULL_COUPON);
      rows.push(row('coupon', p, p * coupon.off + MESSAGE_COST, coupon));
    }
    rows.push(row('rebook', rebook, MESSAGE_COST), row('nothing', alone, 0), row('return', 0, 0));
    return rows;
  }

  function couponChecks(order, reading, rows, settings) {
    const by = m => rows.find(r => r.move === m);
    const extra = by('coupon') ? by('coupon').gain - by('link').gain : null;
    return [
      { id: 'unsure', pass: reading.reason === 'price_or_unsure' && reading.wants === 'unsure', text: 'The customer is unsure and hasn’t said no' },
      { id: 'gain', pass: extra !== null && extra >= MIN_COUPON_EXTRA, extra, text: 'It earns at least ₹' + MIN_COUPON_EXTRA + ' more than a full-price link' },
      { id: 'allowed', pass: !!settings.coupons && !!by('coupon'), text: 'You have allowed coupons' },
      { id: 'first', pass: !order.hadCoupon, text: 'It’s this customer’s first rescue coupon' }
    ];
  }

  // Reasons that a link or a new time can't fix. Priya gets these straight away.
  const HANDOVER = { wrong_sent: 'store_error', damaged: 'damaged', wrong_address: 'address', question: 'question' };
  // Reasons that mean the customer doesn't want this parcel
  const ENDS = ['does_not_want', 'wrong_item', 'never_ordered'];
  const noReplyReason = order => order.label === 'refused' ? 'no_reply_refused' : 'no_reply';

  // kind: plan | ask | quiet.  "ask" shows the seller the facts and recommends nothing.
  function decide(order, reading, settings, learned, courier) {
    courier = courier || courierFor(settings);
    if (!reading) {
      // Nobody asked the customer, so there is only the courier's word. Leave it to the normal retry.
      if (order.label === 'refused' && !settings.question) return { kind: 'quiet', because: 'not_asked', rows: [], checks: [] };
      const rows = compareMoves(order, noReplyReason(order), settings, learned), best = rows.find(r => r.move === 'rebook');
      // Refused, and the customer stays silent: suggest a return, and let the seller decide.
      if (order.label === 'refused') return { kind: 'plan', move: 'return', because: 'no_reply', rows, checks: [] };
      return { kind: 'quiet', because: 'small_gain', rows, checks: [], best };
    }
    const rows = compareMoves(order, reading.reason, settings, learned);
    if (HANDOVER[reading.reason]) return { kind: 'ask', because: HANDOVER[reading.reason], rows: [], checks: [] };
    if (!reading.sure || reading.reason === 'other' || (reading.wants === 'yes' && ENDS.includes(reading.reason))) return { kind: 'ask', because: 'unsure', rows: [], checks: [] };
    const checks = couponChecks(order, reading, rows, settings);
    // No means no: this comes before any arithmetic.
    if (reading.wants === 'no' || ENDS.includes(reading.reason)) {
      return { kind: 'plan', move: 'return', rows, checks };
    }
    if (reading.days > HOLD_DAYS) return { kind: 'ask', because: 'too_late', rows: [], checks };
    if (courier.attemptsLeft < 1) return { kind: 'ask', because: 'no_attempts', rows: [], checks };
    const allowed = rows.filter(r =>
      r.move === 'rebook' ||
      (r.move === 'link' && courier.canChange) ||
      (r.move === 'coupon' && courier.canChange && checks.every(c => c.pass)));
    const best = allowed.sort((a, b) => b.gain - a.gain)[0];
    if (best.gain < MIN_GAIN) return { kind: 'quiet', because: 'small_gain', rows, checks, best };
    return { kind: 'plan', move: best.move, rows, checks };
  }

  // A return can't be undone, so it needs its own permission and a clear no from the customer.
  const canAct = (decision, settings, reading) => !!settings.auto && decision.kind === 'plan' && !!reading &&
    (AUTO_MOVES.includes(decision.move) || (decision.move === 'return' && !!settings.autoReturn && reading.reason === 'does_not_want' && reading.sure && reading.wants === 'no'));

  // 'tomorrow', or 'on Wednesday, 30 December' if the customer asked for a later day
  function dayText(days, today) {
    if (!(days > 1)) return 'tomorrow';
    return 'on ' + new Date((today || Date.now()) + days * 864e5).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).replace(/^(\w+) /, '$1, ');
  }

  // The exact steps the seller approves. when: such as 'tomorrow after 7 pm'
  function planSteps(order, move, settings, when) {
    when = when || 'tomorrow';
    const rs = n => '₹' + n.toLocaleString('en-IN');
    const c = couponFor(order, settings);
    const last = 'If that delivery fails too, let the parcel come back.';
    if (move === 'link') return ['Send a UPI link for ' + rs(order.price) + '.', 'Once it’s paid, tell the courier to collect nothing at the door.', 'If it’s unpaid by 8 pm, ask the courier to come again ' + when + ' and collect ' + rs(order.price) + ' in cash.', last];
    if (move === 'coupon') return ['Send a UPI link for ' + rs(order.price - c.off) + ', using your ' + rs(c.off) + ' coupon.', 'Once it’s paid, tell the courier to collect nothing at the door.', 'If it’s unpaid by 8 pm, ask the courier to come again ' + when + ' and collect ' + rs(order.price) + ' in cash.', last];
    if (move === 'rebook') return ['Ask the courier to come again ' + when + ' and collect ' + rs(order.price) + ' in cash.', last];
    if (move === 'return') return ['Ask the courier to send the parcel back now. This can’t be undone.'];
    return ['Leave it to the courier’s one retry.'];
  }

  // AI wording may not contain amounts, percentages, links or promises of money off.
  function checkWording(text, max) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return { ok: false, error: 'The text is empty.' };
    if (t.length > max) return { ok: false, error: 'Too long. Use at most ' + max + ' characters.' };
    if (/[0-9₹%<>]|https?:|\w\.\w|\bRs\b/i.test(t)) return { ok: false, error: 'Leave out numbers, amounts and links. The app adds those.' };
    if (/discount|coupon|free\b|refund|cashback/i.test(t)) return { ok: false, error: 'Don’t mention discounts, coupons or refunds.' };
    if (/prepaid/i.test(t)) return { ok: false, error: 'Don’t say prepaid. Say the customer can pay by UPI.' };
    if (/\b(hurry|urgent|urgently|last chance|final chance|act now|act fast|running out|you must|limited (time|stock|offer)|don.t miss|jaldi)\b/i.test(t)) return { ok: false, error: 'Don’t rush or pressure the customer.' };
    return { ok: true, text: t };
  }

  root.RescueEngine = { DEFAULT_SETTINGS, MIN_GAIN, chance, isFairTest, saveValue, couponFor, compareMoves, couponChecks, decide, canAct, RETRIES, HOLD_DAYS, courierFor, ENDS, noReplyReason, dayText, planSteps, checkWording };
})(typeof globalThis !== 'undefined' ? globalThis : window);
