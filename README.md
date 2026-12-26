# COD order rescue (concept prototype)

An AI agent that helps a small online seller save cash-on-delivery orders after a failed delivery. Sample data only. Not a Razorpay product.

## Run it on your computer

1. Install Node.js 22 or newer.
2. Copy `.env.example` to `.env` and put your Gemini API key in it. Never share or upload `.env`.
3. Run `npm start` and open http://localhost:3000

Without a key it still works, with saved AI answers for the sample replies.

## Put it online with Vercel

1. Import the GitHub repository at https://vercel.com/new
2. Under Environment Variables, add `GEMINI_API_KEY` and paste the key.
3. Press Deploy.

## What's inside

- `index.html`, `css/`, `js/app.js`: the screens. Colours, type and spacing follow Blade, Razorpay's open-source design system (MIT).
- `js/data.js`: invented orders, starting estimates and saved AI answers.
- `js/engine.js`: the rupee maths, limits and coupon checks. No AI.
- `js/agent.js`: the AI agent's prompt, tools and limits. The server runs this file too.
- `server/agent-api.mjs`: the backend. It checks each request, runs the agent and streams its steps back.
- `server/gemini.mjs`: the only file that calls Google Gemini.
- `api/agent.mjs`: where Vercel finds the backend. `server/local.mjs` does the same job on your computer.
- `HOW-IT-WORKS.md`: the technical design. `tests/`: run with `npm test`. `tests/compare.mjs` scores the AI against fixed rules on 30 made-up replies.

The agent has no tool that can contact a customer, send a link or change an order. Code does that, after the seller approves or if the seller has let the agent act alone on links and delivery times.
