// Calls Google Gemini and lets it use the agent's tools. The API key stays on the server.
const URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MAX_TURNS = 6;
const RETRY_WAIT = Number(process.env.GEMINI_RETRY_WAIT || 2000);
const CALL_TIMEOUT = 9000; // one slow answer shouldn't hold up the whole run

const models = () => (process.env.GEMINI_MODELS || 'gemini-3.1-flash-lite,gemini-3.5-flash-lite').split(',').map(m => m.trim()).filter(Boolean);

async function ask(model, body, signal) {
  const res = await fetch(URL_BASE + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_TIMEOUT)])
  });
  if (!res.ok) throw Object.assign(new Error('Gemini answered ' + res.status), { status: res.status });
  const data = await res.json();
  const content = data.candidates && data.candidates[0] && data.candidates[0].content;
  if (!content || !content.parts) throw new Error('Gemini sent no answer');
  return content;
}

// Same shape as the model call in js/agent.js: (prompt, { tools, signal })
export async function callGemini(prompt, { tools, signal }) {
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  const contents = [{ role: 'user', parts: [{ text: prompt }] }];
  const body = {
    contents,
    tools: [{ functionDeclarations: tools.map(t => ({ name: t.name, description: t.description, ...(t.inputSchema ? { parametersJsonSchema: t.inputSchema } : {}) })) }],
    toolConfig: { functionCallingConfig: { mode: 'ANY' } }
  };
  const all = models(); let list = all, rounds = 2;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    let answer = null, last = null;
    // If one model is busy or over its free limit, use the next one from here on.
    while (list.length && !answer) {
      try { answer = await ask(list[0], body, signal); }
      catch (e) {
        if (signal.aborted) throw { code: 'cancelled' };
        console.error('model failed:', list[0], e.status || e.name);
        last = e; list = list.slice(1);
        if (!list.length && --rounds) { list = all; await new Promise(r => setTimeout(r, RETRY_WAIT)); } // both failed, so try once more
      }
    }
    if (!answer) throw { code: last && last.status === 429 ? 'busy' : 'model_down' };
    contents.push(answer); // sent back whole, because Gemini needs its own signatures again
    const calls = answer.parts.filter(p => p.functionCall).map(p => p.functionCall);
    if (!calls.length) return { text: answer.parts.map(p => p.text || '').join('') };
    contents.push({ role: 'user', parts: calls.map(c => {
      let response;
      try {
        if (!byName[c.name]) throw new Error('There is no tool called ' + c.name);
        const out = byName[c.name].execute(c.args || {});
        response = typeof out === 'object' ? out : { result: out };
      } catch (e) { response = { error: e.message }; }
      return { functionResponse: { ...(c.id ? { id: c.id } : {}), name: c.name, response } };
    }) });
    await new Promise(r => setTimeout(r, 0));
    if (signal.aborted) throw { code: 'cancelled' };
  }
  return { text: '' };
}
