# How the COD order rescue agent works

The AI reads replies and writes short text. Code handles the money and the rules. The seller, Priya, makes the decision.

## The workflow

```mermaid
flowchart TD
  A[Courier reports a failed delivery] --> B[Code asks the customer one fixed question]
  B -->|No reply| N[Code sends up to two follow-ups, a few hours apart]
  N -->|Reply| C
  N -->|Still no reply, marked refused| N2[Code suggests a return to Priya]
  N2 --> P
  N -->|Still no reply, marked not available| Q
  B -->|Reply| C[AI reads the reply and compares it with the courier's reason]
  C --> D[Code compares the moves in rupees]
  D -->|Gain under ₹25| Q[Stay quiet. Courier retries as normal]
  D -->|Clear best move| E[AI explains the plan]
  D -->|Unclear, or no move fits| F[AI tells Priya what looks wrong]
  E --> M{Did Priya let the agent act alone, and does Priya's setting cover this move?}
  M -->|Yes| X
  M -->|No| P{Priya decides}
  F --> P
  P -->|Skip or no answer| Q
  P -->|Writes to the customer| C
  P -->|Approves or changes| X[Code sends the link, books a new time or requests the return, and tells Priya]
  X --> R[Delivered or came back]
  R -->|The one retry failed| B2[Parcel comes back to Priya]
  R --> L[Code updates its estimates]
```

| Step | Who does it | What happens | What a real version would use |
|---|---|---|---|
| 1. Delivery fails | Code | An event brings the order, amount, courier's reason and retries left | Shipping tool's webhook |
| 2. Ask what happened | Code | Sends one fixed question with no offer in it. If there's no reply, sends up to two follow-ups a few hours apart. Priya switches this on once | WhatsApp Business API |
| 3. Read the reply | AI | Turns Hinglish or English into fields: reason, wants it or not, sure or not, preferred time or date | Gemini, with tools (Claude on the claude.ai page) |
| 4. Compare the moves | Code | Works out the gain from a link, a new time or a return, and a coupon if Priya has switched coupons on | Our own rules service |
| 5. Explain the plan | AI | Writes one reason for Priya and one opening line for the customer | Gemini, with tools (Claude on the claude.ai page) |
| 6. Decide | Priya, unless Priya lets the agent act alone | Approves, changes, writes to the customer, or skips | WhatsApp or dashboard |
| 7. Carry it out | Code | Sends the link, confirms the payment, then tells the courier to collect nothing | Payment Links and courier APIs |
| 8. Learn | Code | Uses the result to update the chance for that reason and move. Orders left alone update the "do nothing" chance | Results table |

## How the gain is worked out

Gain = (chance of delivery with the move − chance if we do nothing) × value of saving the order − ₹1 for the message.

Value of saving the order = sale price − product cost + return cost avoided. A coupon also subtracts its own cost.

Example, order 1042: (80% − 40%) × ₹950 − ₹1 = ₹379.

The starting chances are our guesses. Each guess counts as 10 past orders, so real results gradually replace it.

The "do nothing" chance matters as much as the others, because every gain is measured against it. In the prototype, any order left to the courier's own retry updates it. In a real version, only orders left alone at random should count, about 1 in 10. Orders that Priya skips may be the hopeless ones, so they would make the agent look better than it is.

## Tools the AI can call

| Tool | What it does | Limit set by code |
|---|---|---|
| `check_courier` | Looks up what the courier still allows | Read only |
| `compare_moves` | Takes the AI's reading and returns the best move | Code does the sums |
| `send_plan_to_seller` | Sends the plan to Priya | Refused if the move isn't the one the code picked |
| `flag_to_seller` | Tells Priya what looks wrong and can suggest a question | Allowed only when no move is recommended |

No tool sends a payment link, gives a refund or requests a return. So the AI can't do those things, even if a customer's message tells it to.

## Rules the AI can't break

- A clear no from the customer means the only suggestion is to let the parcel return.
- An unclear reply gets no recommendation.
- A question, damage, a wrong item or a wrong address goes to Priya. For all of these except a wrong item, the message is fixed text, not the AI's.
- If the customer wants it later, the AI gives the date and code works out the day. We assume a courier holds a parcel for up to 7 days. Anything later goes to Priya.
- Coupons start switched off.
- The AI's reason, note, question and opening line can't contain numbers, amounts, links, discounts or refunds. Code adds the amounts.
- Apart from the fixed question and its follow-ups, nothing reaches the customer or courier until Priya approves it, unless Priya has let the agent act alone.
- The customer gets at most three messages without replying: the question and two follow-ups. Then we stop. Once they reply, they get only what Priya approves, plus payment and delivery updates.
- After a failed delivery there is one retry. If that fails too, the parcel comes back.

## Letting the agent act alone

This is off by default. Priya can switch it on in Settings.

| Move | Can the agent do it alone? | Why |
|---|---|---|
| Send a UPI link at full price | Yes | It costs about ₹1 and can be cancelled |
| Book a new delivery time | Yes | It can be withdrawn |
| Send a coupon | No | It spends Priya's money |
| Return the parcel now | Only with a second switch, and only when the customer clearly says they don't want it | It can't be undone |
| No reply, an unclear reply, or no move fits | No | Priya knows more than the agent does |

Switching it on also covers plans that are already waiting. Priya gets a message each time the agent acts, with an Undo button for links and delivery times. If Priya undoes it or writes to the customer, that order goes back to Priya. The AI still has no tool that sends anything. Code checks the setting and the move, then acts.

## Frontend and backend

```mermaid
flowchart LR
  P[Web page] -->|order number, reply, settings| S[Our server]
  S -->|prompt, tools and secret key| G[Google Gemini]
  G -->|asks to use a tool| S
  S -->|each step, then the plan| P
```

- The API key stays on the server. The page never sees it.
- The page sends only the order number, the reply, the product cost, settings and past results. The prompt, tools, prices and rules come from the server.
- Gemini usually needs two calls for each reply: one to read it and compare the moves, one to write the plan.
- If the first model is busy or over its free limit, the server tries a second one, then waits 2 seconds and tries both again. If all fail, the page uses a saved answer for the sample replies and says so.
- Each visitor can make 10 requests a minute, and each running copy of the server stops at 300 a day. This is a simple guard, not a full defence.
- On Gemini's free plan, Google may use what is typed to improve its products. The page asks people not to type personal details.
- Orders and results still live in the page. A real version would keep them in a database.

## When something goes wrong

| Problem | What happens |
|---|---|
| Reply is unclear | Priya gets the facts and a suggested question |
| Customer doesn't reply | We send two follow-ups a few hours apart. If there's still no reply and the courier marked it refused, the agent suggests a return and Priya must approve it. If it was marked not available, the courier retries as normal |
| Courier goes out again before the follow-ups finish | The follow-ups stop, and the courier's result stands |
| AI breaks a rule | The tool refuses and says why, and the AI has to correct it |
| AI is down | The prototype uses a saved answer for its sample replies. In a real version, no plan is sent and the courier's normal retry carries on |
| UPI payment fails at the bank | The link stays open and the customer can try again or pay cash. It isn't counted against payment links. In a real version, the reason comes from [Razorpay's payment error](https://razorpay.com/docs/errors/payments/list) |
| Customer paid but the courier wasn't updated | Priya is told at once, and can call the courier or refund |
| Priya doesn't answer | No plan is carried out. The courier still makes its one retry |
| The one retry fails | The parcel comes back. If the customer had paid, a full refund is ready for Priya to approve |

## What is real in the prototype

| Part | Status |
|---|---|
| Reading, tool calls and wording | Real when Live AI is on. Otherwise saved answers |
| Sums, rules, approval and learning | Real code |
| Orders, chances and past results | Made up |
| The two follow-ups | Not shown. "Customer doesn't reply" in the walkthrough skips to the step after them |
| Courier, WhatsApp and UPI | Simulated |

## AI against a fixed rule

We wrote 30 replies in Hindi and English, and chose the right next step for each before running anything (`tests/replies.json`, run with `tests/compare.mjs`).

| How the next step is chosen | Right, out of 30 |
|---|---|
| Courier's label only | 8 |
| Buttons, if every customer taps the right one | 24 |
| Our AI, first run | 28 |

- The AI missed two on the first run. It misread one wrong-colour reply, and Gemini was unavailable for the other. After we fixed both, the same 30 scored 30, but that's no longer a fair test because we had seen them.
- Buttons did well. They missed the 3 replies about riders asking for extra money and the 3 from customers in doubt, which went to Priya as "something else". If asking Priya also counts as right for the customers in doubt, buttons score 27.
- The replies are ours, not real customers', so this shows how the methods differ and isn't an accuracy claim. The next step is to test on real, anonymised replies from sellers.
