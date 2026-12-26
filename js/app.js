// Screens and the demo story. No amounts are decided here: they come from engine.js.
{
  const D = RescueData, E = RescueEngine, A = RescueAgent;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Whole rupees. Exactly half a rupee rounds away from zero, for gains and losses alike.
  const rs = n => { const r = Math.round(Math.abs(n) + 1e-6); return (n < 0 && r ? '−' : '') + '₹' + r.toLocaleString('en-IN'); };
  const T = { fail: '2:40 pm', ask: '2:41 pm', reply: '2:55 pm', plan: '2:57 pm', approve: '3:10 pm', offer: '3:11 pm', pay: '3:40 pm', after: '3:41 pm', night: '8:00 pm', next: 'Next day', ask2: '3:00 pm', reply2: '3:05 pm', plan2: '3:06 pm', auto: '2:58 pm' };
  const QUESTION = (id) => 'Your delivery of order ' + id + ' from Priya’s store didn’t go through today. What happened? If you no longer want it, please tell us why.';
  const order = id => { const o = D.ORDERS.find(x => x.id === +id), c = state && state.costs[+id]; return c === undefined ? o : { ...o, cost: c }; };
  const TIMES = [['', 'Any time'], ['in the morning', 'Morning'], ['in the afternoon', 'Afternoon'], ['after 7 pm', 'After 7 pm']];
  const low = t => /^UPI/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  const tick = '<svg width="12" height="10" viewBox="0 0 12 10" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 5l3.5 3.5L11 1"/></svg>';

  let state, run = null;
  const courier = () => E.courierFor(state.settings);

  // ---------- Order story ----------
  function begin(id) {
    const o = order(id), s = { stage: 'asked', chat: [], msgs: [], steps: [], log: [], reading: null, decision: null, why: '', opener: '', source: '', move: null, picked: null, note: '', tip: '', question: '', trace: null, time: null, line: null, ownText: null, changing: false, follow: '', auto: false };
    state.orders[id] = s;
    log(s, T.fail, 'Delivery failed. Courier’s reason: ' + D.LABELS[o.label].toLowerCase() + '.');
    if (!state.settings.agentOn) { s.stage = 'off'; return s; }
    if (!state.settings.question) { finish(id, noReply(o)); return s; }
    say(s, T.ask, QUESTION(id)); log(s, T.ask, 'Asked the customer what happened.');
    return s;
  }
  const log = (s, t, text) => s.log.push({ t, text });
  const say = (s, t, text, extra) => s.chat.push({ t, text, ...extra });
  function tell(s, t, type, extra) {
    // Keep the last card as Priya saw it, because the agent may plan again later.
    const prev = s.msgs[s.msgs.length - 1];
    if (prev && !prev.snap && ['plan', 'ask'].includes(prev.type)) prev.snap = { reading: s.reading, decision: s.decision, why: s.why, tip: s.tip, question: s.question, chat: s.chat.slice(), time: null };
    s.msgs.push({ t, type, ...extra });
  }
  const NO_REPLY = 'The courier marked it refused, and the customer hasn’t replied to us.';
  const noReply = o => ({ reading: null, decision: E.decide(o, null, state.settings, state.learned, courier()), why: NO_REPLY, opener: '', source: 'rule' });

  function finish(id, r) {
    const s = state.orders[id];
    Object.assign(s, { reading: r.reading, decision: r.decision, why: r.why, opener: r.opener, source: r.source, tip: r.tip || '', question: r.question || '', trace: r.trace || null, picked: r.decision.move || null, time: null, line: null, ownText: null, changing: false });
    const at = s.lastWords ? T.after : s.follow ? T.plan2 : T.plan;
    s.stage = r.decision.kind;
    const auto = actsAlone(s);
    if (r.decision.kind === 'plan' && s.steps.length) s.steps = [...s.steps.filter(x => x.id !== 'sent'), auto ? A.steps.acted() : A.steps.sent()];
    if (auto) return approve(id, r.decision.move, true);
    if (r.decision.kind !== 'quiet') tell(s, at, r.decision.kind);
    log(s, at, r.decision.kind === 'plan' ? 'Sent Priya a plan: ' + low(A.MOVE_NAMES[r.decision.move]) + '.' : r.decision.kind === 'ask' ? 'Showed Priya the facts without a recommendation.' : r.decision.because === 'not_asked' ? 'Left it to the courier, because nobody has asked the customer.' : 'Stayed quiet, because no move gains ' + rs(E.MIN_GAIN) + ' or more.');
  }

  // Once Priya writes to a customer or undoes something, that order stays with Priya.
  const actsAlone = s => E.canAct(s.decision, state.settings, s.reading) && !s.follow && !s.mine;
  // With acting alone switched on, plans that are already waiting go ahead too.
  function actOnWaiting() {
    const tab = state.tab;
    for (const { id } of D.ORDERS) {
      const s = state.orders[id];
      if (s.stage !== 'plan' || !actsAlone(s)) continue;
      if (s.msgs.length && s.msgs[s.msgs.length - 1].type === 'plan') s.msgs.pop();
      s.steps = [...s.steps.filter(x => x.id !== 'sent'), A.steps.acted()];
      approve(id, s.decision.move, true);
    }
    state.tab = tab;
  }
  // Why a plan still comes to Priya while acting alone is on
  const askWhy = s => !state.settings.auto ? '' : s.follow || s.mine ? 'I’m asking because you stepped in on this order.' : !s.reading ? 'I’m asking because the customer hasn’t replied.' : s.decision.move === 'coupon' ? 'I’m asking because a coupon costs you money.' : '';

  const ERR = { not_granted: 'Live AI wasn’t allowed', sampling_disabled: 'Live AI isn’t available here', rate_limited: 'Your Claude limit was reached', session_expired: 'Your Claude session expired', refused: 'The AI declined to read this reply', unfinished: 'The AI didn’t finish', busy: 'Live AI is busy right now', model_down: 'Live AI couldn’t answer' };

  async function customerReplies(id, text) {
    const o = order(id), s = state.orders[id];
    const at = s.follow ? T.reply2 : T.reply, earlier = s.chat.map(m => (m.me ? 'Customer: ' : 'Store: ') + m.text);
    say(s, at, text, { me: true }); log(s, at, 'Customer replied: “' + text + '”');
    Object.assign(s, { stage: 'thinking', steps: [], note: '' }); state.draft = ''; state.tab = 'agent'; render();
    const ctl = run = new AbortController();
    const ctx = { order: o, reply: text, earlier, settings: state.settings, learned: state.learned, courier: courier(), signal: ctl.signal,
      onStep: st => { if (state.orders[id] === s && !(st.id === 'sent' && state.settings.auto) && !s.steps.some(x => x.id === st.id)) { s.steps.push(st); render(); } } };
    try {
      let r;
      if (A.isLive() && state.live) {
        try { r = await A.runLive(ctx); }
        catch (e) {
          const code = e && e.code;
          if (code === 'cancelled') throw e;
          if (['not_granted', 'sampling_disabled'].includes(code)) state.live = false;
          const why = ERR[code] || 'Live AI had a problem';
          if (!A.savedReading(text)) throw { code: 'failed', why };
          s.steps = []; s.note = why + ', so this is a saved answer.'; r = await A.runSaved(ctx);
        }
      } else r = await A.runSaved(ctx);
      if (state.orders[id] !== s) return;
      finish(id, r); state.tab = s.auto && s.stage !== 'returning' ? 'customer' : s.auto ? 'seller' : r.decision.kind === 'quiet' ? 'agent' : 'seller';
    } catch (e) {
      if (state.orders[id] !== s) return;
      if (s.follow) { s.chat.pop(); s.log.pop(); Object.assign(s, { stage: 'asked', steps: [] }); } else begin(id);
      state.tab = 'customer';
      if (e && e.code === 'failed') state.orders[id].note = e.why + '. Try again, or pick one of the sample replies.';
      else if (e && e.code === 'no_saved') state.orders[id].note = 'Typing your own reply needs live AI. Pick one of the sample replies.';
      else if (!e || e.code !== 'cancelled') console.error(e);
    }
    if (run === ctl) run = null;
    render();
  }

  // The one place that writes messages with amounts to a customer
  function offerText(o, move, open, when) {
    const c = E.couponFor(o, state.settings);
    if (move === 'rebook') return open + '\n\nThe courier will try once more ' + when + '. Please keep ' + rs(o.price) + ' ready.';
    return open + (move === 'coupon' ? '\n\nYou can use our ' + rs(c.off) + ' coupon and pay ' + rs(o.price - c.off) + ' by UPI. ' : '\n\nYou can pay ' + rs(o.price) + ' by UPI now. ') + 'The link is open until 8 pm. Cash is also fine.' + (when ? ' Either way, the courier will come again ' + when + '.' : '');
  }
  const timeOf = s => s.time !== null ? s.time : (s.reading && s.reading.time) || '';
  const dayOf = s => E.dayText(s.reading && s.reading.days);
  // Couriers let sellers pick a day, but we found no promise of a time slot. So never promise one.
  const whenOf = s => dayOf(s) + (timeOf(s) ? ' (' + timeOf(s) + ' if possible)' : '');
  // For a link, mention the visit only if the customer asked for a day or a time
  const askedWhen = s => timeOf(s) || (s.reading && s.reading.days > 1) ? whenOf(s) : '';
  const openLine = (s, move) => (s.line !== null && s.line.trim()) || (s.decision && s.decision.move === move && s.opener) || (s.reading ? 'Thanks for telling us. We can send your parcel again.' : 'If you’d still like your parcel, we can send it again.');
  // Priya's own question or message. The customer can answer, and the agent reads that answer too.
  function askCustomer(id, text) {
    const s = state.orders[id]; if (!text.trim()) return;
    tell(s, T.ask2, 'approved', { me: true, own: text.trim() }); say(s, T.ask2, text.trim()); log(s, T.ask2, 'Priya wrote to the customer: “' + text.trim() + '”');
    Object.assign(s, { stage: 'asked', follow: text.trim(), steps: [], changing: false, ownText: null }); state.tab = 'customer';
  }
  // alone = true when the agent acts alone, which Priya can allow for links and delivery times
  function approve(id, move, alone) {
    const o = order(id), s = state.orders[id], c = E.couponFor(o, state.settings);
    const changed = !(s.decision && s.decision.move === move);
    s.move = move; s.changing = false; s.auto = !!alone; s.bankFailed = false;
    const sentAt = !alone ? T.offer : s.lastWords ? T.after : T.auto;
    if (alone) tell(s, sentAt, 'auto', { move, snap: { reading: s.reading, decision: s.decision, why: s.why, chat: s.chat.slice() } });
    else tell(s, T.approve, 'approved', { me: true, move });
    log(s, !alone ? T.approve : s.lastWords ? T.after : T.plan, alone ? 'Went ahead without asking, as Priya allowed in Settings.' : 'Priya ' + (changed ? 'chose' : 'approved') + ': ' + low(A.MOVE_NAMES[move]) + '.');
    const open = openLine(s, move);
    if (move === 'link' || move === 'coupon') {
      const amt = o.price - (move === 'coupon' ? c.off : 0); s.due = amt; s.stage = 'offered';
      say(s, sentAt, offerText(o, move, open, askedWhen(s)), { offer: true });
      log(s, sentAt, 'Sent the customer a Razorpay UPI link for ' + rs(amt) + '.'); state.tab = 'customer';
    } else if (move === 'rebook') {
      s.stage = 'booked'; const when = whenOf(s);
      say(s, sentAt, offerText(o, move, open, when));
      log(s, sentAt, 'Asked the courier to come again ' + when + ' and collect ' + rs(o.price) + ' in cash.'); state.tab = 'customer';
    } else if (move === 'return') {
      s.stage = 'returning'; if (!alone) tell(s, T.offer, 'text', { title: 'Order ' + id + ': return requested', text: 'The courier will send the parcel back. The customer won’t get any more messages.' });
      log(s, sentAt, 'Asked the courier to send the parcel back.');
    } else skip(id);
  }
  // Priya takes back something the agent did alone. The order goes back to Priya to decide.
  function undo(id) {
    const s = state.orders[id], link = s.stage === 'offered';
    say(s, T.approve, link ? 'This payment link has been cancelled. Please don’t pay. We’ll message you again soon.' : 'Please ignore the delivery time above. We’ll message you again soon.');
    log(s, T.approve, 'Priya undid it. ' + (link ? 'Cancelled the payment link.' : 'Withdrew the new delivery time.'));
    Object.assign(s, { stage: 'plan', auto: false, mine: true, move: null, changing: true }); s.steps = s.steps.filter(x => x.id !== 'sent'); tell(s, T.approve, 'plan'); state.tab = 'seller';
  }
  function skip(id) {
    const s = state.orders[id]; s.stage = 'skipped'; s.move = null; s.changing = false;
    tell(s, T.approve, 'text', { title: 'Order ' + id + ' skipped', text: 'I’ve sent nothing. The courier will retry once.' });
    log(s, T.approve, 'Priya skipped. The courier retries once.');
  }
  function paid(id, ok) {
    const o = order(id), s = state.orders[id]; s.paid = true;
    log(s, T.pay, 'Razorpay confirmed ' + rs(s.due) + ' by UPI.');
    if (ok) return courierOk(id);
    s.stage = 'courier_fail';
    say(s, T.after, 'We’ve received ' + rs(s.due) + '. Please don’t pay again if the rider asks for cash.');
    tell(s, T.after, 'alert'); log(s, T.after, 'The courier’s system didn’t accept that the order is paid. Alerted Priya at once.'); state.tab = 'seller';
  }
  // Razorpay knows why a payment failed. If it was the bank or UPI, the same link stays open.
  function bankFailed(id) {
    const o = order(id), s = state.orders[id]; s.stage = 'offered'; s.bankFailed = true;
    say(s, T.pay, 'Your payment didn’t go through because of a problem at the bank. You can try again in a few minutes with the same link, or pay ' + rs(o.price) + ' in cash ' + whenOf(s) + '.', { offer: true });
    log(s, T.pay, 'The UPI payment failed at the bank. Told the customer and kept the link open.');
  }
  function courierOk(id) {
    const s = state.orders[id], when = whenOf(s); s.stage = 'paid';
    say(s, T.after, 'We’ve received ' + rs(s.due) + '. The courier will try once more ' + when + '. There is nothing to pay at the door.');
    tell(s, T.after, 'text', { title: 'Order ' + id + ': ' + rs(s.due) + ' received', text: 'The courier has been told to collect nothing. It will deliver ' + when + '.' });
    log(s, T.after, 'Told the courier the order is paid. It will collect nothing.');
  }
  function cash(id, why) {
    const o = order(id), s = state.orders[id], when = whenOf(s); s.stage = 'booked';
    if (why === 'picked') { say(s, T.pay, 'Pay cash ' + dayOf(s), { me: true }); say(s, T.after, 'Done. The courier will try once more ' + when + '. Please keep ' + rs(o.price) + ' ready.'); }
    if (why === 'expired') say(s, T.night, 'The payment link has closed. The courier will try once more ' + when + ', and you can pay ' + rs(o.price) + ' in cash.');
    if (why === 'refund') { s.paid = false; say(s, T.after, 'We’ve refunded ' + rs(s.due) + '. The courier will try once more ' + when + ', and you can pay ' + rs(o.price) + ' in cash.'); }
    log(s, why === 'expired' ? T.night : T.after, (why === 'refund' ? 'Refunded ' + rs(s.due) + '. ' : why === 'expired' ? 'The link closed unpaid. ' : '') + 'Asked the courier to come again ' + when + ' and collect ' + rs(o.price) + ' in cash.');
    tell(s, why === 'expired' ? T.night : T.after, 'text', { title: 'Order ' + id + (why === 'refund' ? ': refunded' : ': paying cash'), text: 'The courier will try once more ' + when + ' and collect ' + rs(o.price) + '.' });
  }
  function decline(id) {
    const o = order(id), s = state.orders[id];
    say(s, T.pay, 'I don’t want it', { me: true }); log(s, T.pay, 'Customer said they don’t want it. Cancelled the link.');
    s.reading = { ...(s.reading || {}), reason: 'does_not_want', wants: 'no', sure: true, meaning: '' };
    s.lastWords = 'I don’t want it';
    finish(id, { reading: s.reading, decision: E.decide(o, s.reading, state.settings, state.learned, courier()), why: 'The customer has now said no, so I cancelled the link.', opener: '', source: 'rule' });
    state.tab = 'seller';
  }
  function outcome(id, ok) {
    const s = state.orders[id], alone = !s.move, o = order(id), reason = s.reading ? s.reading.reason : E.noReplyReason(o), key = reason + ':' + (s.move || 'alone');
    s.stage = ok ? 'delivered' : 'came_back'; s.alone = alone;
    const fair = E.isFairTest(s.move, s.bankFailed, s.paid), known = !!D.CHANCES[reason] && !(s.decision && s.decision.because === 'not_asked');
    if (fair && known) { const l = state.learned[key] || { n: 0, ok: 0 }; state.learned[key] = { n: l.n + 1, ok: l.ok + (ok ? 1 : 0) }; }
    const amt = s.paid ? s.due : o.price;
    if (alone) {
      tell(s, T.next, 'text', ok ? { title: 'Order ' + id + ' delivered', text: 'The courier’s own retry worked. ' + rs(amt) + ' collected in cash. We did nothing here, so I don’t count it as saved.' } : { title: 'Order ' + id + ' is coming back', text: 'The courier’s one retry failed, so the parcel is being returned.' });
      log(s, T.next, (ok ? 'Delivered by the courier’s own retry.' : 'The one retry failed. The parcel is coming back.') + (known ? ' Updated the estimate for doing nothing.' : ''));
    } else {
      if (ok) tell(s, T.next, 'text', { title: 'Order ' + id + ' saved', text: 'Delivered. ' + rs(amt) + (s.paid ? ' received by UPI.' : ' collected in cash.') });
      else tell(s, T.next, s.paid ? 'refund' : 'text', { title: 'Order ' + id + ' is coming back', text: 'The one retry also failed, so the courier is returning the parcel.' + (fair ? ' I’ll trust this move a little less next time.' : ' The UPI problem wasn’t the customer’s doing, so I won’t count this against payment links.') });
      log(s, T.next, (ok ? 'Delivered. ' : 'The one retry failed. The parcel is coming back. ') + (fair ? (ok ? 'Updated' : 'Lowered') + ' the estimate for this move.' : 'Not counted for payment links, because the bank failed.'));
    }
    state.tab = 'seller'; redecide();
  }

  // Settings or results changed: refresh every plan that Priya hasn't answered yet.
  function redecide() {
    for (const { id } of D.ORDERS) {
      const o = order(id), s = state.orders[id];
      if (!['plan', 'ask', 'quiet'].includes(s.stage)) continue;
      const d = E.decide(o, s.reading, state.settings, state.learned, courier());
      s.steps = s.steps.map(x => x.id === 'courier' ? A.steps.courier(courier()) : x);
      if (d.kind === s.decision.kind && d.move === s.decision.move) { s.decision = d; continue; }
      const saved = s.reading && s.source === 'saved' && A.savedReading(words(s));
      const text = saved ? A.solve(o, saved, state.settings, state.learned, courier()) : { why: s.reading ? A.whyFor(d.move, courier()) || s.why : NO_REPLY, opener: '' };
      Object.assign(s, { decision: d, stage: d.kind, picked: d.move || null, why: text.why, opener: text.opener });
      const m = s.msgs[s.msgs.length - 1]; if (m && ['plan', 'ask'].includes(m.type)) s.msgs.pop();
      if (d.kind !== 'quiet') tell(s, s.follow ? T.plan2 : T.plan, d.kind);
      s.steps = s.steps.map(x => x.id === 'compare' ? A.steps.compare(d) : x.id === 'coupon' ? A.steps.coupon(d) : x).filter(x => x.id !== 'sent' || d.kind === 'plan');
    }
    actOnWaiting();
  }

  function freshState() {
    state = { view: 'orders', cur: 1042, order: null, costs: {}, tab: 'customer', live: true, draft: '', sel: {}, learned: {}, settings: { ...E.DEFAULT_SETTINGS }, orders: {} };
    for (const o of D.ORDERS) { begin(o.id); if (o.id !== 1042) prerun(o.id); }
  }
  function prerun(id) {
    const o = order(id), s = state.orders[id];
    if (s.stage !== 'asked') return;
    if (!o.reply) { finish(id, noReply(o)); return; }
    say(s, T.reply, o.reply, { me: true }); log(s, T.reply, 'Customer replied: “' + o.reply + '”');
    const r = A.solve(o, A.savedReading(o.reply), state.settings, state.learned, courier());
    s.steps = [A.steps.courier(courier()), A.steps.read(r.reading), A.steps.compare(r.decision)];
    if (state.settings.coupons && r.reading.reason === 'price_or_unsure') s.steps.push(A.steps.coupon(r.decision));
    if (r.decision.kind === 'plan') s.steps.push(A.steps.sent());
    if (r.decision.kind === 'ask') s.steps.push(A.steps.asked());
    finish(id, r);
  }

  // ---------- Shared bits ----------
  const title = o => 'Order ' + o.id + ' · ' + o.item + ' · ' + rs(o.price);
  const words = s => { const m = s.chat.filter(c => c.me).pop(); return m ? m.text : ''; };
  const inTen = p => { const t = p * 10; return Math.abs(t - Math.round(t)) < 0.001 ? Math.round(t) + ' in 10' : Math.round(p * 100) + ' in 100'; };
  const pair = (a, b) => { const both = [a, b].every(p => Math.abs(p * 10 - Math.round(p * 10)) < 0.001); return both ? [inTen(a), inTen(b)] : [Math.round(a * 100) + ' in 100', Math.round(b * 100) + ' in 100']; };
  function chanceLine(s) {
    const d = s.decision; if (d.kind !== 'plan' || d.move === 'return') return '';
    const f = m => d.rows.find(r => r.move === m).chance, [a, b] = pair(f(d.move), f('nothing'));
    return ' I estimate ' + a + ' get delivered this way, against ' + b + ' if we do nothing.';
  }
  const steps = (o, s, move) => E.planSteps(o, move, state.settings, whenOf(s));
  const plain = t => String(t).toLowerCase().replace(/[^a-z0-9]/g, '');
  const meaning = s => s.reading && s.reading.meaning && plain(s.reading.meaning) !== plain(words(s)) ? s.reading.meaning : '';
  // Heading and text when Priya has to decide. The first four are fixed, so they never depend on the AI's wording.
  const FIXED_ASK = {
    address: ['The address needs fixing', 'I can’t change addresses. Get the right one from the customer, then update it with your courier.'],
    damaged: ['The parcel may be damaged', 'Please check it with your courier before sending it again.'],
    question: ['The customer has a question', 'Please answer it yourself, because I can’t check facts about your products.'],
    too_late: ['The customer wants it much later', 'Couriers usually don’t hold a parcel this long. Please ask yours if it can.']
  };
  const askText = s => {
    if (FIXED_ASK[s.decision.because]) { const [h, p] = FIXED_ASK[s.decision.because]; return [h, s.follow && s.tip ? s.tip : p]; }
    const [h, p] = { store_error: ['You may have sent the wrong item', 'Please check what was packed for this order.'], no_attempts: ['The courier has no attempts left', 'Please speak to the courier about this order.'], unsure: ['I’m not sure about this one', 'Please check before we do anything.'] }[s.decision.because];
    return [h, s.tip || p];
  };
  const btn = (act, label, cls, arg, extra) => '<button type="button" class="btn ' + (cls || '') + '" id="b-' + act + '-' + (arg ?? '') + '" data-act="' + act + '" data-arg="' + esc(arg ?? '') + '" ' + (extra || '') + '>' + label + '</button>';

  const STATUS = { asked: ['Waiting for the customer', ''], thinking: ['Agent is working', 'info'], plan: ['Needs your approval', 'info'], ask: ['Needs your judgement', 'warn'], quiet: ['Left to the courier', ''], offered: ['Link sent, open until 8 pm', 'info'], paying: ['Customer is paying', 'info'], paid: ['Paid, waiting for delivery', 'good'], booked: ['New delivery booked', 'info'], courier_fail: ['Paid, courier not updated', 'bad'], returning: ['Coming back', ''], skipped: ['Skipped, one retry left', ''], delivered: ['Delivered', 'good'], came_back: ['Retry failed, coming back', 'bad'], off: ['Agent is off', ''] };
  const pill = s => '<span class="pill ' + STATUS[s.stage][1] + '">' + STATUS[s.stage][0] + '</span>';

  // ---------- Walkthrough ----------
  const PATH = ['Delivery fails', 'Customer replies', 'Agent makes a plan', 'Priya decides', 'Result'];
  const WHERE = { off: 0, asked: 1, thinking: 2, plan: 3, ask: 3, quiet: 4 };

  function hint(o, s) {
    const next = btn('next', 'Try the next order', '');
    const day = btn('outcome', 'Next day: delivered', 'main', 'ok') + btn('outcome', 'Next day: failed again', '', 'no');
    const best = s.decision && s.decision.best;
    switch (s.stage) {
      case 'off': return ['The agent is switched off, so the courier’s normal process carries on.', btn('go', 'Open settings', '', 'settings')];
      case 'asked': if (s.follow) return ['Priya has written to the customer. <b>You’re the customer.</b> Reply in the chat.', btn('silent', 'Customer doesn’t reply', '')]; return ['The courier marked this order “' + D.LABELS[o.label].toLowerCase() + '”. <b>You’re the customer.</b> What really happened? Pick a reply in the chat.', btn('silent', 'Customer doesn’t reply', '')];
      case 'thinking': return ['The agent is working out what really happened and what to do.', A.isLive() && state.live ? btn('stop', 'Stop', '') : ''];
      case 'plan': return [(s.reading ? '' : 'In real use, two follow-ups go out a few hours apart before this step. ') + (state.settings.auto ? 'The agent may act alone, but it still asks Priya about this one. ' : 'The plan has reached Priya. ') + '<b>You’re Priya, the seller.</b> Approve it, change it or skip it.', ''];
      case 'ask': return ['None of the usual moves clearly fits, so the agent tells Priya what looks wrong. <b>You’re Priya.</b> You decide.', ''];
      case 'quiet': if (s.follow || !s.decision.rows.length) return ['The courier retries once.', day + next]; return [best && best.gain > 0 ? 'The best move would gain about ' + rs(best.gain) + ', which is under ' + rs(E.MIN_GAIN) + '. So the agent doesn’t disturb Priya, and the courier retries once.' : 'No move beats the courier’s normal retry, so the agent doesn’t disturb Priya.', day + next];
      case 'offered': if (s.bankFailed) return ['The bank failed, not the customer. So the link stays open, and this won’t count against payment links. <b>You’re the customer.</b> Choose in the chat.', btn('expire', 'No answer by 8 pm', '')]; return [(s.auto ? 'Priya lets the agent act alone, so it sent the payment link itself.' : 'Priya approved, so the customer now has the payment link.') + ' <b>You’re the customer.</b> Choose in the chat.', btn('expire', 'No answer by 8 pm', '') + btn('payfail', 'Pays, but the courier update fails', '')];
      case 'paying': return ['This stands in for the customer’s UPI app. No real payment happens.', btn('bankfail', 'Payment fails at the bank', '')];
      case 'paid': return ['The money is confirmed, and the courier will collect nothing at the door.', day];
      case 'booked': return [(s.auto ? 'Priya lets the agent act alone, so it booked this itself. ' : '') + 'The courier will try once more ' + whenOf(s) + ' and collect cash. If that fails, the parcel comes back.', day];
      case 'courier_fail': return ['The customer has paid, but the courier still expects cash. <b>You’re Priya.</b> Choose how to fix it.', ''];
      case 'returning': return [(s.auto ? 'The customer clearly said no, and Priya allows the agent to return those parcels. ' : '') + 'The parcel is coming back, so the stock can be sold again sooner.', next];
      case 'skipped': return ['The agent did nothing, because Priya didn’t approve. The courier still retries once, then returns the parcel.', day + next];
      case 'delivered': if (s.alone) return ['The courier’s own retry worked. The agent uses this to correct its “do nothing” estimate, so it doesn’t take credit for parcels that arrive anyway.', btn('go', 'See results', 'main', 'results') + next]; return ['Order saved.' + (E.isFairTest(s.move, s.bankFailed, s.paid) ? ' The agent has updated its estimate for this move.' : ' It isn’t counted for payment links, because the bank failed.'), (state.view === 'order' ? '' : btn('go', 'See results', 'main', 'results') + next)];
      default: if (s.alone) return ['The courier’s one retry failed, so the parcel is coming back. The agent has lowered its “do nothing” estimate.', btn('go', 'See what it learned', 'main', 'results') + next]; return ['The one retry failed, so the parcel is coming back.' + (E.isFairTest(s.move, s.bankFailed, s.paid) ? ' The agent has lowered its estimate for this move.' : ' It isn’t counted against payment links, because the bank failed.'), btn('go', 'See what it learned', 'main', 'results') + next];
    }
  }

  function customerPanel(o, s) {
    const lastOffer = s.chat.map(m => !!m.offer).lastIndexOf(true);
    const bubbles = s.chat.map((m, i) => '<div class="msg ' + (m.me ? 'me' : '') + (i === s.chat.length - 1 ? ' new' : '') + '"><span style="white-space:pre-line">' + esc(m.text) + '</span><time>' + m.t + '</time>' +
      (i === lastOffer && s.stage === 'offered' ? '<div class="acts col">' + btn('pay', 'Pay ' + rs(s.due) + ' by UPI', 'main') + btn('cash', 'Pay cash ' + dayOf(s), '') + btn('decline', 'I don’t want it', '') + '</div>' : '') + '</div>').join('');
    let foot = '';
    if (s.stage === 'asked') {
      const said = s.chat.map(m => m.text), wrong = D.SAVED[5].reply;
      const answers = s.follow && s.reading ? D.SAVED.filter(x => x.after === s.reading.reason && !said.includes(x.reply)).map(x => x.reply) : [];
      const list = answers.length ? answers : [o.reply, ...(o.id === 1042 ? [] : [wrong]), ...D.SAVED.filter(x => !x.after).map(x => x.reply)].filter((r, i, a) => r && !said.includes(r) && a.indexOf(r) === i && (r === o.reply || r !== D.ORDERS[4].reply)).slice(0, 4);
      foot = '<div class="reply">' + (s.note ? '<p class="small" style="color:var(--bad);margin-bottom:8px">' + esc(s.note) + '</p>' : '') + '<div class="chips">' + list.map((r, i) => '<button type="button" id="chip' + i + '" data-act="reply" data-arg="' + esc(r) + '">' + esc(r) + '</button>').join('') + '</div>' +
        (A.isLive() && state.live ? '<form class="type" id="own"><label class="sr" for="draft">Type your own reply</label><input type="text" id="draft" maxlength="300" autocomplete="off" placeholder="Or type your own reply" value="' + esc(state.draft) + '"><button class="btn main" id="send">Send</button></form>' + (A.isRemote() ? '<p class="small muted" style="margin-top:6px">Google Gemini reads this. Please don’t type personal details.</p>' : '') : '') + '</div>';
    }
    const pay = s.stage === 'paying' ? '<div class="pay"><p class="muted">Pay Priya’s store</p><p class="amt">' + rs(s.due) + '</p><p class="small muted">Order ' + o.id + ' · ' + esc(o.item) + '</p>' + btn('paynow', 'Pay ' + rs(s.due), 'main') + btn('payback', 'Go back', 'plain') + '</div>' : '';
    return '<section class="panel chat ' + (state.tab === 'customer' ? 'show' : '') + '" aria-label="Customer’s phone"><header><span class="ava" aria-hidden="true">C</span><div><h2>Customer’s phone</h2><p class="small">WhatsApp chat with Priya’s store</p></div></header><div class="scroll" id="sc-customer">' +
      (pay || bubbles || '<p class="empty">The customer question is switched off, so nobody has asked them what happened.</p>') + '</div>' + foot + '</section>';
  }

  function agentPanel(o, s) {
    const items = [{ title: 'Delivery failed', note: 'Courier says: ' + D.LABELS[o.label].toLowerCase() }];
    if (s.chat.length) items.push({ title: 'Asked the customer', note: 'One fixed question, with no offer in it' });
    if (s.follow) items.push({ title: 'Priya wrote to the customer', note: s.follow });
    items.push(...s.steps);
    if (s.stage === 'asked') items.push({ wait: true, title: 'Waiting for a reply', note: '' });
    if (s.stage === 'thinking') items.push({ wait: true, title: s.steps.length ? 'Working on the next step' : 'Reading the reply', note: A.isLive() && state.live && !s.note ? 'Live AI can take up to a minute' : '' });
    if (s.stage === 'quiet' && s.decision.because !== 'not_asked') items.push({ title: 'Stayed quiet', note: s.reading ? 'No move gains ' + rs(E.MIN_GAIN) + ' or more' : 'No reply, and only a small gain to be made' });
    if (s.decision && !s.reading && ['plan', 'quiet', 'offered', 'booked'].includes(s.stage) && !s.steps.length) items.push(s.decision.because === 'not_asked' ? { title: 'Left it to the courier', note: 'Nobody has asked the customer' } : { title: 'No reply from the customer', note: s.stage === 'quiet' ? 'No move gains ' + rs(E.MIN_GAIN) + ' or more' : 'Marked refused, so it suggests a return' });
    if (s.stage === 'ask' && !s.steps.length) items.push({ title: 'Asked Priya to decide', note: 'The usual moves don’t fit' });
    if (s.stage === 'ask') items.push({ wait: true, title: 'Waiting for Priya', note: '' });
    const after = s.log.filter(l => ![T.fail, T.ask, T.reply, T.plan, T.ask2, T.reply2, T.plan2].includes(l.t));
    items.push(...after.map(l => ({ title: l.text, note: l.t })));
    if (['offered', 'paying'].includes(s.stage)) items.push({ wait: true, title: 'Waiting for the customer', note: '' });
    if (s.stage === 'plan') items.push({ wait: true, title: 'Waiting for Priya', note: '' });
    const src = s.note ? esc(s.note) : s.source === 'live' ? 'This plan came from live AI.' : s.source === 'saved' ? 'This plan uses a saved AI answer.' : s.source === 'rule' && s.steps.length === 0 ? 'A fixed rule decided this. No AI was needed.' : A.isLive() ? 'AI reads the reply. Code does the sums.' : 'Uses saved AI answers for these sample replies.';
    return '<section class="panel agent ' + (state.tab === 'agent' ? 'show' : '') + '" aria-label="What the agent does"><header><div><h2>What the agent does</h2><p class="small">Behind the scenes</p></div></header><div class="scroll" id="sc-agent"><ol class="steps">' +
      items.map((x, i) => '<li class="' + (i === items.length - 1 ? 'new' : '') + '"><span class="dot ' + (x.wait ? 'wait' : '') + '">' + (x.wait ? '' : tick) + '</span><div><h3>' + esc(x.title) + '</h3>' + (x.note ? '<p>' + esc(x.note) + '</p>' : '') + '</div></li>').join('') +
      '</ol>' + traceBox(s) + '</div><div class="src"><span>' + src + '</span>' + (A.isLive() ? '<label class="sw"><input type="checkbox" id="live" data-set="live" ' + (state.live ? 'checked' : '') + (s.stage === 'thinking' ? ' disabled' : '') + '>Live AI</label>' : '') + '</div></section>';
  }

  // The raw tool calls from the last live run
  function traceBox(s) {
    if (!s.trace) return '';
    const j = v => esc(JSON.stringify(v, null, 1));
    return '<details id="trace"' + (state.trace ? ' open' : '') + '><summary>See the AI’s raw steps</summary>' + s.trace.map(t => '<div class="tr"><b>' + esc(t.tool) + '</b> <span class="muted small">at ' + t.at + ' s</span><pre>AI sent: ' + j(t.input) + '</pre><pre class="' + (t.blocked ? 'no' : '') + '">' + (t.blocked ? 'Blocked by our rules: ' + esc(t.blocked) : 'Code replied: ' + j(t.output)) + '</pre></div>').join('') + '</details>';
  }

  // Priya's choices, used on the phone and on the order page
  const pickedOf = s => s.picked || (s.stage === 'ask' && !s.follow ? 'own' : 'nothing');
  function chooser(o, s, compact) {
    const d = s.decision, c = state.settings.coupons && E.couponFor(o, state.settings), known = d.rows.length, picked = pickedOf(s);
    const NAMES = { ...A.MOVE_NAMES, coupon: c ? 'UPI link with your ' + rs(c.off) + ' coupon' : '', nothing: 'Do nothing', own: 'Write to the customer yourself' };
    const list = [...(courier().canChange ? ['link', ...(c ? ['coupon'] : [])] : []), 'rebook', ...(s.follow ? [] : ['own']), 'return', 'nothing'], t = timeOf(s), day = E.dayText(s.reading && s.reading.days);
    const times = TIMES.some(x => x[0] === t) ? TIMES : [...TIMES, [t, t.charAt(0).toUpperCase() + t.slice(1)]];
    const more = picked === 'own' ? '<label class="fld" for="own-' + o.id + '">Your message<textarea id="own-' + o.id + '" data-field="ownText" maxlength="300" rows="3" placeholder="Ask a question or explain something">' + esc(s.ownText !== null ? s.ownText : s.question) + '</textarea></label><p class="small muted">The customer can reply, and the agent will read the reply and plan again.</p>' :
      ['link', 'coupon', 'rebook'].includes(picked) ? (picked === 'rebook' ? '<label class="fld" for="time-' + o.id + '">' + day.charAt(0).toUpperCase() + day.slice(1) + '<select id="time-' + o.id + '" data-field="time">' + times.map(x => '<option value="' + esc(x[0]) + '"' + (x[0] === t ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('') + '</select></label>' : '') +
      '<label class="fld" for="line-' + o.id + '">First line of the message<textarea id="line-' + o.id + '" data-field="line" maxlength="200" rows="2">' + esc(s.line !== null ? s.line : openLine(s, picked)) + '</textarea></label>' : '';
    const go = picked === 'nothing' ? 'Leave it to the courier' : picked === 'own' ? 'Send my message' : (compact ? 'Approve this' : 'Approve: ' + low(NAMES[picked]));
    return '<div class="moves' + (compact ? ' tight' : '') + '" data-order="' + o.id + '"><div class="cap"><span></span><span></span>' + (known ? '<span>Delivered</span><span>Gain</span>' : '') + '</div>' + list.map(m => { const r = known && d.rows.find(x => x.move === m);
      return '<label class="' + (picked === m ? 'on' : '') + '"><input type="radio" name="move" id="mv-' + m + '" value="' + m + '" ' + (picked === m ? 'checked' : '') + '><span><b>' + NAMES[m] + '</b>' + (m === 'link' ? '<small>' + (d.move === m ? 'Suggested. ' : '') + 'The customer pays before delivery</small>' : d.move === m ? '<small>Suggested' + (m === 'return' ? (s.reading ? ', because the customer doesn’t want it' : ', because the customer never replied') : '') + '</small>' : m === 'coupon' && !compact ? '<small>Not suggested, but you can choose it</small>' : '') + '</span><span class="num">' + (r ? Math.round(r.chance * 100) + '%' : '') + '</span><span class="num"><b>' + (r ? rs(r.gain) : '') + '</b></span></label>' + (picked === m && more ? '<div class="more">' + more + '</div>' : ''); }).join('') + '</div>' +
      (known ? '<p class="small muted" style="margin-top:10px">Gains are compared with doing nothing, before payment fees.</p>' : '') +
      (s.follow ? '<p class="small muted" style="margin-top:10px">You’ve already written to this customer once. To avoid bothering them, call them if you need to know more.</p>' : '') +
      '<div class="foot">' + btn('approvepick', go, 'main', o.id) + (compact ? btn('unchange', 'Back', '', o.id) : '') + '</div>';
  }

  function sellerMsg(o, now, m, last) {
    const s = m.snap ? { ...now, ...m.snap } : now;
    if (last && s.changing && ['plan', 'ask'].includes(m.type)) return '<div class="msg wide"><h3>' + title(o) + '</h3><p class="muted small">Choose what to do instead</p>' + chooser(o, s, true) + btn('open', 'See the full order', 'plain', o.id) + '</div>';
    const acts = last && ['plan', 'ask', 'courier_fail'].includes(s.stage) || (m.type === 'refund' && !s.refunded);
    const wrap = (inner, cls) => '<div class="msg ' + (cls || 'wide') + (last ? ' new' : '') + '">' + inner + '<time>' + m.t + '</time></div>';
    if (m.type === 'plan') return wrap(planCard(o, s, true) + (acts && askWhy(s) ? '<p class="note small">' + askWhy(s) + '</p>' : '') + (acts ? '<div class="acts">' + btn('approve', 'Approve', 'main', o.id) + btn('change', 'Change', '', o.id) + btn('skip', 'Skip', '', o.id) + '</div>' : ''));
    if (m.type === 'ask') { const [h, p] = askText(s); return wrap('<h3>' + title(o) + '</h3>' + saysBox(o, s) + '<p style="margin-top:10px"><b>' + h + '.</b> ' + esc(p) + '</p>' + (s.question && !(last && s.follow) ? '<p class="quote small" style="margin-top:8px"><b>Suggested question:</b> ' + esc(s.question) + '</p>' : '') + (acts ? '<div class="acts">' + (s.question && !s.follow ? btn('sendq', 'Send this question', 'main', o.id) + btn('change', 'Other choices', '', o.id) : btn('change', 'Choose what to do', 'main', o.id)) + btn('skip', 'Skip', '', o.id) + '</div>' : '')); }
    if (m.type === 'auto') {
      const st = steps(o, s, m.move), can = last && ['offered', 'booked'].includes(now.stage);
      return wrap('<h3>' + title(o) + '</h3>' + saysBox(o, s) + riderNote(s) + '<dl><dt>What I’ve done</dt><dd>' + (m.move === 'link' ? 'Sent the customer a Razorpay UPI link for ' + rs(o.price) : esc(st[0]).replace(/^Ask/, 'Asked').replace(/\.$/, '')) + '.</dd><dt>Why</dt><dd>' + esc(s.why) + chanceLine(s) + '</dd></dl>' + (can ? '<div class="acts">' + btn('undo', 'Undo and choose myself', '', o.id) + '</div>' : ''));
    }
    if (m.type === 'approved') return wrap(m.own ? 'Sent to the customer: “' + esc(m.own) + '”' : 'Approved: ' + low(A.MOVE_NAMES[m.move]), 'me');
    if (m.type === 'alert') return wrap('<h3>Order ' + o.id + ': paid, courier not updated</h3><p>' + rs(s.due) + ' has arrived, but the courier still shows cash to collect. I’ve told the customer not to pay again.</p>' + (acts ? '<div class="acts">' + btn('called', 'I’ve called the courier', 'main', o.id) + btn('refund', 'Refund, collect cash', '', o.id) + '</div>' : ''), 'wide alert');
    if (m.type === 'refund') return wrap('<h3>' + esc(m.title) + '</h3><p>' + esc(m.text) + ' The customer paid ' + rs(s.due) + '. A full refund is ready.</p>' + (s.refunded ? '<p class="ok"><b>Refund approved</b></p>' : '<div class="acts">' + btn('refundnow', 'Approve refund of ' + rs(s.due), 'main', o.id) + '</div>'));
    return wrap('<h3>' + esc(m.title) + '</h3><p>' + esc(m.text) + '</p>');
  }
  const riderNote = s => s.reading && s.reading.reason === 'rider_extra' ? '<p class="note small"><b>Please check this rider.</b> The customer says the rider asked for extra money. Tell your courier.</p>' : '';
  function saysBox(o, s) {
    const w = words(s);
    return '<dl class="says"><dt>Courier says</dt><dd>' + D.LABELS[o.label] + '</dd><dt>Customer says</dt><dd>' + (w ? '“' + esc(w) + '”' + (meaning(s) ? '<br><span class="small muted">' + esc(meaning(s)) + '</span>' : '') : state.settings.question ? 'No reply' : 'Not asked') + '</dd></dl>';
  }
  function planCard(o, s) {
    const st = steps(o, s, s.decision.move);
    return '<h3>' + title(o) + '</h3>' + saysBox(o, s) + '<dl><dt>My plan</dt><dd>' + (st.length > 1 ? '<ol>' + st.map(x => '<li>' + esc(x) + '</li>').join('') + '</ol>' : esc(st[0])) + '</dd><dt>Why</dt><dd>' + esc(s.why) + chanceLine(s) + '</dd></dl>' + riderNote(s);
  }

  function demoView() {
    const o = order(state.cur), s = state.orders[o.id], at = WHERE[s.stage] ?? 4, [text, buttons] = hint(o, s);
    const tabs = [['customer', 'Customer'], ['agent', 'Agent'], ['seller', 'Priya']];
    return '<div class="head"><div><h1>Walkthrough: save one order</h1><p>You play the customer and the seller. In real use, each sees only their own WhatsApp.</p></div><div class="pick"><label class="sr" for="cur">Order</label><select id="cur" ' + (s.stage === 'thinking' ? 'disabled' : '') + '>' + D.ORDERS.map(x => '<option value="' + x.id + '" ' + (x.id === o.id ? 'selected' : '') + '>' + title(x) + '</option>').join('') + '</select>' + btn('restart', 'Start over', '') + '</div></div>' +
      '<ol class="path" aria-label="Progress">' + PATH.map((p, i) => i === 3 && s.auto ? 'Agent acts' : p).map((p, i) => '<li class="' + (i < at ? 'done' : i === at ? 'now' : '') + '" ' + (i === at ? 'aria-current="step"' : '') + '>' + p + '</li>').join('') + '</ol>' +
      '<div class="hint"><p>' + text + '</p>' + (buttons ? '<div class="btns">' + buttons + '</div>' : '') + '</div>' +
      '<div class="swap" role="group" aria-label="Choose a panel">' + tabs.map(([k, l]) => '<button type="button" id="tab-' + k + '" data-act="tab" data-arg="' + k + '" aria-pressed="' + (state.tab === k) + '">' + l + '</button>').join('') + '</div>' +
      '<div class="trio">' + customerPanel(o, s) + agentPanel(o, s) +
      '<section class="panel chat ' + (state.tab === 'seller' ? 'show' : '') + '" aria-label="Priya’s phone"><header><span class="ava seller" aria-hidden="true">P</span><div><h2>Priya’s phone</h2><p class="small">WhatsApp chat with Order rescue</p></div></header><div class="scroll" id="sc-seller">' +
      (s.msgs.map((m, i) => sellerMsg(o, s, m, i === s.msgs.length - 1)).join('') || '<p class="empty">' + (s.stage === 'quiet' ? 'No message. This one isn’t worth disturbing Priya for.' : 'Nothing yet. Priya hears from the agent only when there’s a decision to make.') + '</p>') + '</div></section></div>';
  }

  // ---------- Stuck orders ----------
  function ordersView() {
    const of = (...st) => D.ORDERS.filter(o => st.includes(state.orders[o.id].stage));
    const bulk = o => ['link', 'rebook'].includes(state.orders[o.id].decision.move);
    const plans = of('plan'), chosen = plans.filter(o => bulk(o) && state.sel[o.id] !== false);
    const row = o => {
      const s = state.orders[o.id], d = s.decision, plan = s.stage === 'plan', w = words(s);
      const g = plan ? d.rows.find(r => r.move === d.move).gain : null;
      return '<div class="row"><span>' + (plan && bulk(o) ? '<input type="checkbox" id="sel' + o.id + '" data-sel="' + o.id + '" ' + (state.sel[o.id] !== false ? 'checked' : '') + ' aria-label="Select order ' + o.id + '">' : '') + '</span><div><b>' + o.id + ' · ' + esc(o.item) + '</b><br><span class="num">' + rs(o.price) + '</span></div>' +
        '<div class="words cust"><span class="muted">' + D.LABELS[o.label] + '</span><br>' + (w ? '“' + esc(w) + '”' : s.stage === 'asked' ? 'No reply yet' : 'No reply') + '</div>' +
        '<div class="words plan">' + (plan ? '<b>' + A.MOVE_NAMES[d.move] + '</b>' + (bulk(o) ? '' : '<br><span class="muted">' + (d.move === 'return' ? 'Can’t be undone, so approve it alone' : 'Costs you money, so approve it alone') + '</span>') : s.stage === 'ask' ? '<b>' + askText(s)[0] + '</b>' : pill(s)) + '</div>' +
        '<div class="gain num">' + (g === null ? '' : d.move === 'return' ? '' : '+' + rs(g)) + '</div><div class="acts2">' + btn('open', plan || s.stage === 'ask' ? 'Review' : 'View', '', o.id, 'aria-label="View order ' + o.id + '"') + '</div></div>';
    };
    const group = (name, list, right, empty) => list.length || empty ? '<section class="group"><header><h2>' + name + (list.length ? ' (' + list.length + ')' : '') + '</h2>' + (right || '') + '</header>' + (list.length ? '<div class="rows">' + list.map(row).join('') + '</div>' : '<div class="card muted">' + empty + '</div>') + '</section>' : '';
    const done = of('delivered', 'came_back', 'returning');
    return '<div class="head"><div><h1>Stuck orders</h1><p>' + D.ORDERS.length + ' cash-on-delivery parcels failed today, worth ' + rs(D.ORDERS.reduce((t, o) => t + o.price, 0)) + '.' + (plans.some(bulk) ? ' Gains shown are before payment fees.' : '') + '</p></div></div>' +
      (state.orders[1042].stage === 'asked' ? '<div class="hint"><p>This is the seller’s screen. To follow one order from failure to delivery, play it on both phones.</p><div class="btns">' + btn('watch', 'Start the walkthrough', 'main', 1042) + '</div></div>' : '') +
      group('Needs your approval', plans, plans.some(bulk) ? btn('bulk', chosen.length ? 'Approve ' + chosen.length + (chosen.length === 1 ? ' plan' : ' plans') : 'Select plans to approve', 'main', '', chosen.length ? '' : 'disabled') : '', 'Nothing needs your approval right now.') +
      group('Needs your judgement', of('ask', 'courier_fail')) + group('In progress', of('asked', 'thinking', 'offered', 'paying', 'paid', 'booked')) + group('Left to the courier’s one retry', of('quiet', 'skipped', 'off')) + group('Done', done);
  }

  // ---------- Order page ----------
  function orderView() {
    const o = order(state.order), s = state.orders[o.id], open = ['plan', 'ask', 'quiet'].includes(s.stage), d = s.decision;
    const known = d && d.rows.length, picked = pickedOf(s), value = E.saveValue(o, state.settings), ret = o.returnCost || state.settings.returnCost;
    const moves = open ? '<section class="card"><h2>Choose what to do</h2>' + (s.stage === 'ask' ? '<p style="margin-bottom:12px"><b>' + askText(s)[0] + '.</b> ' + esc(askText(s)[1]) + '</p>' : '') + chooser(o, s, false) +
      (known ? '<details id="maths"' + (state.maths ? ' open' : '') + '><summary>How the gain is worked out</summary><table><tr><td>Sale price</td><td>' + rs(o.price) + '</td></tr><tr><td><label for="cost">What the product cost you (₹)</label></td><td><input type="number" id="cost" data-cost="' + o.id + '" min="0" max="' + o.price + '" step="10" value="' + o.cost + '"></td></tr><tr><td>Return cost you avoid' + (o.returnCost ? ' (remote area)' : '') + '</td><td>+' + rs(ret) + '</td></tr><tr class="sum"><td>What saving this order is worth</td><td>' + rs(value) + '</td></tr></table>' + maths(d, picked, value) + '</details>' : '') +
      (d.checks.length && state.settings.coupons && s.reading.reason === 'price_or_unsure' ? '<details id="chk"><summary>Coupon checks</summary><ul class="checks">' + d.checks.map(k => '<li><span class="' + (k.pass ? 'ok' : 'no') + '">' + (k.pass ? tick : '✕') + '</span><span>' + k.text + (k.id === 'gain' && k.extra !== null ? ' (here ' + rs(k.extra) + ')' : '') + '<span class="sr">' + (k.pass ? ': passed' : ': failed') + '</span></span></li>').join('') + '</ul></details>' : '') + '</section>' :
      '<section class="card"><h2>Status</h2><p>' + pill(s) + '</p><p class="muted" style="margin-top:8px">' + (s.stage === 'off' ? 'Order rescue is switched off in Settings.' : 'In the walkthrough you can play the customer and see what happens next.') + '</p><div class="foot">' + btn('watch', 'Continue in the walkthrough', 'main', o.id) + '</div></section>';
    const last = s.chat[s.chat.length - 1], sent = !open && last && !last.me && last.text !== QUESTION(o.id);
    const preview = '<section class="card"><h2>' + (sent ? 'Last message to the customer' : 'What the customer will get') + '</h2>' + (sent ? '<p class="quote">' + esc(last.text) + '</p>' : open && ['link', 'coupon', 'rebook', 'own'].includes(picked) ? '<p class="quote" id="preview">' + esc(previewText(o, s, picked)) + '</p>' : '<p class="muted">No new message.</p>') + '</section>';
    return '<div class="head"><div>' + btn('go', '← Stuck orders', 'plain', 'orders', 'style="margin-left:-10px"') + '<h1>' + title(o) + '</h1><p>First attempt failed today at ' + T.fail + ' · ' + esc(o.place) + '</p></div></div><div class="two"><div class="stack"><section class="card"><h2>What happened</h2><dl class="facts"><dt>Courier says</dt><dd>' + D.LABELS[o.label] + '<br><span class="muted">Going by this label alone, the parcel would ' + (o.label === 'refused' ? 'be returned.' : 'just be tried again.') + '</span></dd><dt>Customer says</dt><dd>' + (words(s) ? '“' + esc(words(s)) + '”' + (meaning(s) ? '<br><span class="muted">' + esc(meaning(s)) + '</span>' : '') : 'No reply') + '</dd>' +
      (s.reading ? '<dt>How the agent reads it</dt><dd>' + D.REASONS[s.reading.reason] + (s.reading.sure ? '.' : ', but it isn’t sure.') + (o.label === 'refused' && s.reading.sure && s.reading.wants === 'yes' ? ' The courier’s “refused” looks wrong.' : '') + '</dd>' : '') + '</dl></section>' + preview + '</div>' +
      '<div class="stack">' + moves + '<section class="card"><h2>Activity</h2><ul class="logs">' + s.log.map(l => '<li><time>' + l.t + '</time><span>' + esc(l.text) + '</span></li>').join('') + '</ul></section></div></div>';
  }
  function maths(d, m, value) {
    const r = d.rows.find(x => x.move === m), a = d.rows.find(x => x.move === 'nothing').chance; if (!r || m === 'nothing') return '';
    // Up to two decimals here, so the printed sum adds up to the printed gain
    const p = x => +(x * 100).toFixed(2) + '%', cost = m === 'coupon' ? ' − ' + p(r.chance) + ' × ' + rs(r.coupon.off) + ' coupon − ₹1 message' : m === 'return' ? '' : ' − ₹1 message';
    return '<p class="small" style="margin-top:10px">(' + p(r.chance) + ' − ' + p(a) + ' if we do nothing) × ' + rs(value) + cost + ' = <b>' + rs(r.gain) + '</b></p><p class="small muted">The chances are starting guesses until real results correct them. Gains are averages over many such orders.</p>';
  }
  function previewText(o, s, m) {
    if (m === 'own') return (s.ownText !== null ? s.ownText : s.question) || 'Your message will show here.';
    return offerText(o, m, openLine(s, m), m === 'rebook' ? whenOf(s) : askedWhen(s));
  }

  // ---------- Results ----------
  const WHO_SAID = { no_cash: 'Customers who had no cash', was_away: 'Customers who couldn’t receive it', price_or_unsure: 'Customers who weren’t sure', rider_extra: 'Riders who asked for extra money', no_reply: 'Not available, and no reply', no_reply_refused: 'Marked refused, and no reply' };
  const TRIED = { link: 'Sent a UPI link', coupon: 'Sent a UPI link with a coupon', rebook: 'Booked a new time', alone: 'Left alone' };
  const DOING = { link: 'sending a UPI link', coupon: 'sending a UPI link with a coupon', rebook: 'booking a new delivery time' };
  // What real results show, and the new suggestion if they changed it
  function learnedCard() {
    const items = Object.keys(D.CHANCES).map(reason => {
      const seen = Object.keys(TRIED).map(m => [m, state.learned[reason + ':' + m]]).filter(x => x[1]);
      if (!seen.length) return '';
      const rd = D.SAVED.find(x => x.reason === reason) || null, o = D.ORDERS.find(x => rd ? x.reply === rd.reply : E.noReplyReason(x) === reason);
      const says = learned => E.decide(order(o.id), rd, state.settings, learned, courier()).move;
      const now = o && says(state.learned), changed = o && now !== says({});
      return '<div class="learnt"><h3>' + (WHO_SAID[reason] || D.REASONS[reason]) + '</h3>' + seen.map(([m, l]) => '<p>' + TRIED[m] + ': ' + l.ok + ' of ' + l.n + (l.n === 1 ? ' parcel' : ' parcels') + ' delivered.</p>').join('') +
        (seen.some(x => x[0] === 'link' || x[0] === 'coupon') ? '<p class="small muted">Counts every parcel that got a link, even if the customer then paid cash.</p>' : '') +
        (changed ? '<p>So the agent now suggests <b>' + (DOING[now] || 'leaving it to the courier') + '</b> instead.</p>' : '') + '</div>';
    }).join('');
    return '<section class="card"><h2>What the agent has learned</h2><p class="muted">When a move keeps failing, or parcels arrive anyway, the agent changes its suggestions. Payments that fail because of the bank or UPI aren’t counted.</p>' +
      (items || '<p class="note">Nothing yet. Finish an order in the walkthrough, or load an example.</p>') +
      '<div class="foot">' + (state.learned['no_cash:link'] && state.learned['no_cash:link'].n >= 10 ? '' : btn('teach', 'Load an example where links don’t work', '')) + (items ? btn('forget', 'Clear', 'plain') : '') + '</div></section>';
  }

  function resultsView() {
    const h = D.HISTORY, a = h.plannedDelivered / h.planned, b = h.aloneDelivered / h.alone, extra = Math.round((a - b) * h.planned), kept = extra * h.valueOfSave - h.messageCost;
    const done = D.ORDERS.filter(x => ['delivered', 'came_back', 'returning'].includes(state.orders[x.id].stage));
    return '<div class="head"><div><h1>Results</h1><p>Last 30 days, sample figures</p></div></div><section class="big"><div><p>Extra money kept before payment fees, early estimate</p><p class="fig">' + rs(kept) + '</p><p>That’s about ' + extra + ' more parcels delivered than we’d expect without the agent.</p></div><div class="bars"><div><div class="t"><span>Orders with a plan</span><span>' + h.plannedDelivered + ' of ' + h.planned + ' delivered</span></div><div class="b"><i style="width:' + a * 100 + '%"></i></div></div><div class="alone"><div class="t"><span>Similar orders left alone</span><span>' + h.aloneDelivered + ' of ' + h.alone + ' delivered</span></div><div class="b"><i style="width:' + b * 100 + '%"></i></div></div><p class="small">This counts every order with a plan, even the ones you skipped. About 1 in 10 is left alone at random to compare. With only 8 so far, the agent may have made no difference. At least 30 would give a clearer answer.</p></div></section>' +
      '<div class="two">' + learnedCard() +
      '<section class="card"><h2>Orders you finished in this demo</h2>' + (done.length ? '<ul class="logs">' + done.map(x => '<li style="grid-template-columns:1fr auto"><span>' + x.id + ' · ' + esc(x.item) + ' · ' + rs(x.price) + '</span>' + pill(state.orders[x.id]) + '</li>').join('') + '</ul>' : '<p class="muted">None yet. Finish an order in the walkthrough and it will show here.</p>') + '</section></div>';
  }

  // ---------- Settings ----------
  function settingsView() {
    const s = state.settings, sw = (k, l) => '<label class="sw"><input type="checkbox" id="set-' + k + '" data-set="' + k + '" ' + (s[k] ? 'checked' : '') + ' aria-label="' + l + '">' + (s[k] ? 'On' : 'Off') + '</label>';
    return '<div class="head"><div><h1>Settings</h1><p>' + (s.auto ? 'The agent sends payment links and books delivery times on its own. ' + (s.autoReturn ? 'Coupons and unclear replies need you.' : 'Coupons, returns and unclear replies need you.') : 'You stay in control. Every payment link, new delivery time and return needs your approval.') + '</p></div></div><section class="card">' +
      '<div class="set"><div><h3>Order rescue</h3><p>Switch the agent off at any time. It leaves about 1 in 10 orders alone at random, so you can see what it really adds.</p></div>' + sw('agentOn', 'Order rescue') + '</div>' +
      '<div class="set"><div><h3>Ask customers what happened</h3><p>When a delivery fails, the customer gets this message. It makes no offer.</p></div>' + sw('question', 'Ask customers what happened') + '<p class="quote">' + QUESTION(1042) + '</p></div>' +
      '<div class="set"><div><h3>Let the agent act without asking me</h3><p>It sends payment links and books new delivery times on its own, including plans waiting now. It tells you each time, and you can undo it. Coupons and unclear replies still come to you.</p></div>' + sw('auto', 'Let the agent act without asking me') + '</div>' +
      (s.auto ? '<div class="set sub"><div><h3>Also return parcels when the customer clearly says no</h3><p>A return can’t be undone. If this is off, the agent asks you first.</p></div>' + sw('autoReturn', 'Also return parcels when the customer clearly says no') + '</div>' : '') +
      '<div class="set"><div><h3>My courier can change cash orders to paid</h3><p>Some couriers may not allow this after a failed delivery. If this is off, the agent never suggests a payment link.</p></div>' + sw('courierChange', 'My courier can change cash orders to paid') + '</div>' +
      '<div class="set"><div><h3>Suggest coupons in special cases</h3><p>Only for customers who are unsure, only when it clearly earns more, and only once per customer. You approve each one.</p></div>' + sw('coupons', 'Suggest coupons') + '</div>' +
      '<div class="set"><div><h3><label for="cap">Largest coupon it may suggest</label></h3><p>It can only use coupons you already have: SAVE50, and SAVE150 for orders above ₹2,500.</p></div><select id="cap" data-num="couponCap" ' + (s.coupons ? '' : 'disabled') + '>' + [50, 150].map(n => '<option value="' + n + '" ' + (s.couponCap === n ? 'selected' : '') + '>' + rs(n) + '</option>').join('') + '</select></div>' +
      '<div class="set"><div><h3><label for="ret">Cost of one return</label></h3><p>Return shipping and repacking, in rupees. Take it from your courier bill.</p></div><input type="number" id="ret" data-num="returnCost" min="0" max="1000" step="10" value="' + s.returnCost + '"></div></section><p style="margin-top:16px">' + btn('reset', 'Reset the whole demo', '') + '</p>';
  }

  // ---------- Render and events ----------
  let shown = '', wasChanging = false;
  function render() {
    const waiting = D.ORDERS.filter(o => ['plan', 'ask', 'courier_fail'].includes(state.orders[o.id].stage)).length;
    const page = state.view === 'order' ? 'orders' : state.view;
    const tab = ([k, l]) => '<button type="button" id="nav-' + k + '" data-act="go" data-arg="' + k + '" ' + (page === k ? 'aria-current="page"' : '') + '>' + l + (k === 'orders' && waiting ? '<span class="count">' + waiting + '<span class="sr"> need you</span></span>' : '') + '</button>';
    $('nav').innerHTML = [['orders', 'Stuck orders'], ['results', 'Results'], ['settings', 'Settings'], ['demo', 'Walkthrough']].map(tab).join('');
    const focus = document.activeElement && document.activeElement.id, key = state.view + state.cur + state.order;
    const keep = {}; for (const el of document.querySelectorAll('.scroll')) keep[el.id] = [el.scrollTop, el.scrollHeight];
    $('main').innerHTML = { demo: demoView, orders: ordersView, order: orderView, results: resultsView, settings: settingsView }[state.view]();
    if (key !== shown) { shown = key; scrollTo(0, 0); }
    for (const el of document.querySelectorAll('.scroll')) {
      const last = el.querySelector(el.id === 'sc-agent' ? 'li:last-child' : '.msg:last-child, .pay');
      const was = keep[el.id];
      if (was && (was[1] === el.scrollHeight || (el.id === 'sc-seller' && state.orders[state.cur].changing && wasChanging))) el.scrollTop = was[0];
      else if (last) el.scrollTop = Math.min(el.scrollHeight, Math.max(0, last.offsetTop - el.offsetTop - 12));
    }
    // Bring the fields of the chosen move above the sticky buttons
    const more = document.querySelector('#sc-seller .more'), box = $('sc-seller');
    if (more && wasChanging) { const hidden = more.getBoundingClientRect().bottom - (box.getBoundingClientRect().bottom - 76); if (hidden > 0) box.scrollTop += hidden; }
    wasChanging = state.orders[state.cur].changing;
    if (focus && $(focus)) $(focus).focus({ preventScroll: true });
  }

  const ACT = {
    go(v) { state.view = v; state.order = null; }, tab(v) { state.tab = v; },
    reply(v) { customerReplies(state.cur, v); return false; },
    silent() {
      const o = order(state.cur), s = state.orders[o.id];
      if (s.follow && s.reading) { const d = E.decide(o, s.reading, state.settings, state.learned, courier()); finish(o.id, { reading: s.reading, decision: d, why: A.whyFor(d.move, courier()), opener: '', source: 'rule', tip: 'The customer hasn’t answered your message. You may want to call them.' }); }
      else finish(o.id, noReply(o));
      state.tab = state.orders[state.cur].stage === 'quiet' ? 'agent' : 'seller'; },
    stop() { if (run) run.abort(); return false; },
    approve(id) { approve(+id, state.orders[id].decision.move); }, skip(id) { skip(+id); },
    open(id) { state.view = 'order'; state.order = +id; state.maths = false; },
    watch(id) { state.view = 'demo'; state.cur = +id; state.order = null; state.tab = 'customer'; },
    change(id) { state.orders[id].changing = true; }, unchange(id) { Object.assign(state.orders[id], { changing: false, picked: state.orders[id].decision.move || null, time: null, line: null }); },
    undo(id) { undo(+id); },
    sendq(id) { askCustomer(+id, state.orders[id].question); },
    approvepick(id) {
      const s = state.orders[id], m = pickedOf(s);
      if (m === 'own') {
        const text = s.ownText !== null ? s.ownText : s.question;
        if (!text.trim()) { $('own-' + id).focus(); $('own-' + id).placeholder = 'Write your message first'; return false; }
        askCustomer(+id, text);
      } else if (m === 'nothing') { skip(+id); state.tab = 'seller'; }
      else { approve(+id, m); if (m === 'return') state.tab = 'seller'; }
    },
    pay() { state.orders[state.cur].stage = 'paying'; }, payback() { state.orders[state.cur].stage = 'offered'; }, paynow() { paid(state.cur, true); }, payfail() { paid(state.cur, false); }, bankfail() { bankFailed(state.cur); },
    cash() { cash(state.cur, 'picked'); }, expire() { cash(state.cur, 'expired'); }, decline() { decline(state.cur); },
    called(id) { courierOk(+id); }, refund(id) { cash(+id, 'refund'); }, refundnow(id) { state.orders[id].refunded = true; log(state.orders[id], T.next, 'Priya approved a full refund of ' + rs(state.orders[id].due) + '.'); },
    outcome(v) { outcome(state.cur, v === 'ok'); },
    next() { const i = D.ORDERS.findIndex(o => o.id === state.cur); state.cur = D.ORDERS[(i + 1) % D.ORDERS.length].id; const st = state.orders[state.cur].stage; state.tab = st === 'asked' || st === 'offered' ? 'customer' : st === 'quiet' ? 'agent' : 'seller'; },
    restart() { if (run) run.abort(); begin(state.cur); state.tab = 'customer'; },
    bulk() { for (const o of D.ORDERS) { const s = state.orders[o.id]; if (s.stage === 'plan' && ['link', 'rebook'].includes(s.decision.move) && state.sel[o.id] !== false) approve(o.id, s.decision.move); } },
    teach() { state.learned['no_cash:link'] = { n: 10, ok: 3 }; redecide(); }, forget() { state.learned = {}; redecide(); },
    reset() { if (run) run.abort(); freshState(); }
  };
  document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; const r = ACT[b.dataset.act](b.dataset.arg); if (r !== false) render(); });
  document.addEventListener('submit', e => { e.preventDefault(); const v = $('draft').value.trim(); if (v) customerReplies(state.cur, v); });
  document.addEventListener('input', e => { const t = e.target, box = t.closest('[data-order]');
    if (t.id === 'draft') state.draft = t.value;
    else if (t.dataset.field && t.tagName === 'TEXTAREA') {
      const id = box.dataset.order, s = state.orders[id]; s[t.dataset.field] = t.value;
      if ($('preview')) $('preview').textContent = previewText(order(id), s, pickedOf(s));
    }
  });
  document.addEventListener('toggle', e => { if (e.target.id === 'maths') state.maths = e.target.open; if (e.target.id === 'trace') state.trace = e.target.open; }, true);
  document.addEventListener('change', e => {
    const t = e.target, k = t.dataset.set;
    if (t.id === 'cur') { state.cur = +t.value; const st = state.orders[state.cur].stage; state.tab = ['asked', 'offered'].includes(st) ? 'customer' : st === 'quiet' ? 'agent' : 'seller'; }
    else if (t.name === 'move') state.orders[t.closest('[data-order]').dataset.order].picked = t.value;
    else if (t.dataset.field === 'time') state.orders[t.closest('[data-order]').dataset.order].time = t.value;
    else if (t.dataset.cost) { state.costs[t.dataset.cost] = Math.min(order(t.dataset.cost).price, Math.max(0, +t.value || 0)); redecide(); }
    else if (t.dataset.sel) state.sel[t.dataset.sel] = t.checked;
    else if (k === 'live') state.live = t.checked;
    else if (k) {
      state.settings[k] = t.checked;
      if (k === 'coupons' || k === 'courierChange') redecide();
      else if (k === 'auto' || k === 'autoReturn') actOnWaiting();
      else for (const o of D.ORDERS) if (['asked', 'plan', 'ask', 'quiet', 'off', 'thinking'].includes(state.orders[o.id].stage)) { if (run) run.abort(); begin(o.id); if (o.id !== 1042) prerun(o.id); }
    }
    else if (t.dataset.num) { state.settings[t.dataset.num] = Math.min(1000, Math.max(0, +t.value || 0)); redecide(); }
    else return;
    render();
  });

  function start(saved) {
    if (saved && saved.orders && saved.v === 5) { state = saved; for (const o of D.ORDERS) if (!state.orders[o.id] || state.orders[o.id].stage === 'thinking') begin(o.id); } else freshState();
    render();
    A.connect().then(live => { if (live) render(); });
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ ...state, v: 5 }));
  hot && hot.ready ? hot.ready(start) : start((hot && hot.data) || {});
}
