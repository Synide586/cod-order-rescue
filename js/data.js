// Sample data. Every order, price, reply and result here is invented.
(function (root) {
  const ORDERS = [
    { id: 1042, item: 'Kurta set', price: 1500, cost: 650, label: 'refused', place: 'Jaipur',
      reply: 'Mana nahi kiya. Cash nahi tha aur rider UPI nahi le raha tha.' },
    { id: 1047, item: 'Cotton kurti', price: 900, cost: 400, label: 'away', place: 'Pune',
      reply: 'Office mein tha, 7 baje ke baad bhejo' },
    { id: 1071, item: 'Festive dress', price: 3500, cost: 1500, returnCost: 300, label: 'refused', place: 'Leh (remote area)',
      reply: 'Thoda mehenga lag raha hai, soch rahi hoon' },
    { id: 1058, item: 'Printed top', price: 399, cost: 200, label: 'refused', place: 'Indore',
      reply: 'Nahi chahiye' },
    { id: 1063, item: 'Dress', price: 1100, cost: 480, label: 'refused', place: 'Nagpur',
      reply: 'Rider zyada paise maang raha tha' },
    { id: 1051, item: 'T-shirt', price: 650, cost: 270, label: 'away', place: 'Surat',
      reply: null },
    { id: 1066, item: 'Palazzo set', price: 1250, cost: 560, label: 'refused', place: 'Bhopal',
      reply: 'I think you have sent me the wrong order.' }
  ];

  const LABELS = { refused: 'Customer refused', away: 'Customer not available' };

  // The seller's own coupons. The agent can only pick from these.
  const COUPONS = [
    { code: 'SAVE50', off: 50, minOrder: 0 },
    { code: 'SAVE150', off: 150, minOrder: 2500 }
  ];

  // Starting estimates: chance of delivery by reason and move. All are guesses.
  const CHANCES = {
    no_cash:        { alone: 0.40, link: 0.80, rebook: 0.60, coupon: 0.80 },
    was_away:       { alone: 0.75, link: 0.80, rebook: 0.88, coupon: 0.80 },
    price_or_unsure:{ alone: 0.30, link: 0.35, rebook: 0.32, coupon: 0.50 },
    rider_extra:    { alone: 0.40, link: 0.75, rebook: 0.50, coupon: 0.75 },
    does_not_want:  { alone: 0.03, link: 0.03, rebook: 0.03, coupon: 0.03 },
    wrong_item:     { alone: 0.05, link: 0.05, rebook: 0.05, coupon: 0.05 },
    never_ordered:  { alone: 0.02, link: 0.02, rebook: 0.02, coupon: 0.02 },
    no_reply:       { alone: 0.88, link: 0.88, rebook: 0.91, coupon: 0.88 },
    // Marked refused, and silent after the question and two follow-ups
    no_reply_refused:{ alone: 0.05, link: 0.06, rebook: 0.06, coupon: 0.06 }
  };

  const REASONS = {
    no_cash: 'Wants the parcel, but couldn’t pay cash',
    was_away: 'Wants the parcel, but couldn’t receive it',
    price_or_unsure: 'Is unsure about buying it',
    rider_extra: 'The rider asked for extra money',
    does_not_want: 'Doesn’t want the parcel',
    wrong_item: 'Ordered the wrong size, colour or item',
    never_ordered: 'Says they never ordered it',
    wrong_address: 'The address needs fixing',
    wrong_sent: 'Says the store sent the wrong item',
    damaged: 'Says the parcel or item was damaged',
    question: 'Has a question before deciding',
    other: 'Something else went wrong'
  };

  // Readings Claude wrote while building the prototype. Used when live AI is off.
  const SAVED = [
    { reply: ORDERS[0].reply, reason: 'no_cash', wants: 'yes', sure: true, time: '',
      meaning: 'I didn’t refuse. I had no cash, and the rider wasn’t taking UPI.',
      why: 'The customer still wants it. The only problem was how to pay.',
      opener: 'Thanks for telling us. We can send your parcel again.' },
    { reply: ORDERS[1].reply, reason: 'was_away', wants: 'yes', sure: true, time: 'after 7 pm',
      meaning: 'I was at the office. Send it after 7.',
      why: 'The customer wants it and has told us when they’ll be home.',
      opener: 'Thanks for telling us. We’ll ask the courier to come when you’re home.' },
    { reply: ORDERS[2].reply, reason: 'price_or_unsure', wants: 'unsure', sure: true, time: '',
      meaning: 'It feels a bit expensive. I’m thinking about it.',
      why: 'The customer is in doubt about the price, but hasn’t said no. A full-price link won’t lower the price, but it’s an easy way to say yes and costs very little.',
      opener: 'Thanks for telling us. If you’d still like it, we can send it again.' },
    { reply: ORDERS[3].reply, reason: 'does_not_want', wants: 'no', sure: true, time: '',
      meaning: 'I don’t want it.',
      why: 'The customer said no clearly, so we shouldn’t push.', opener: '' },
    { reply: ORDERS[4].reply, reason: 'rider_extra', wants: 'unsure', sure: true, time: '',
      meaning: 'The rider was asking for more money.',
      why: 'The customer hasn’t said no. With a link, they pay you the right amount and give the rider nothing.',
      opener: 'Sorry about that. You only need to pay the order price.' },
    { reply: ORDERS[6].reply, reason: 'wrong_sent', wants: 'unsure', sure: true, time: '',
      meaning: '', why: '', opener: '',
      tip: 'The customer may have seen a different item or label. Check what was packed before sending it again.',
      question: 'Sorry about that. What did the parcel say, or what was inside it?' },
    // Answers to that question
    { after: 'wrong_sent', reply: 'Packet pe kisi aur ka naam tha', reason: 'wrong_sent', wants: 'unsure', sure: true, time: '',
      meaning: 'The packet had someone else’s name on it.', why: '', opener: '',
      tip: 'The customer says the packet had someone else’s name on it. Check if two orders were swapped before sending this one again.' },
    { after: 'wrong_sent', reply: 'Sorry, galti meri thi. Mera hi order hai, dobara bhej do', reason: 'was_away', wants: 'yes', sure: true, time: '',
      meaning: 'Sorry, it was my mistake. It’s my order, please send it again.',
      why: 'The customer checked, and it’s the right order. They want it sent again.',
      opener: 'Thanks for checking. We can send it again.' }
  ];

  // Sample results for the last 30 days
  const HISTORY = { planned: 60, plannedDelivered: 45, alone: 8, aloneDelivered: 4, valueOfSave: 700, messageCost: 120 };

  root.RescueData = { ORDERS, LABELS, COUPONS, CHANCES, REASONS, SAVED, HISTORY };
})(typeof globalThis !== 'undefined' ? globalThis : window);
