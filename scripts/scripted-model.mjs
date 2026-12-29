import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

export const modelId = 'scripted-model';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const text = (content) =>
  typeof content === 'string' ? content : (content ?? []).map((part) => part.text ?? '').join('');
const parse = (value) => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

function internalReply(messages) {
  const input = messages
    .map((entry) => parse(entry.slice(entry.indexOf('{'), entry.lastIndexOf('}') + 1)))
    .findLast((entry) => entry && typeof entry === 'object');
  if (input?.purpose) {
    const words = { text: 'Scripted question: should Nod run this action?', action: 'Confirm' };
    if (input.purpose === 'confirmation')
      return { ...words, question: 'Run this action?', decline: 'Not now' };
    return input.purpose === 'payment' ? words : { text: words.text };
  }
  if (!input?.action) return {};
  const latest = input.userMessages?.at(-1);
  return latest?.canAuthorize !== false && /^call:/.test(latest?.text ?? '')
    ? { run: true, source: latest.source }
    : { run: false };
}

function ownerMessage(messages) {
  const at = messages.findLastIndex(
    (entry) => entry.role === 'user' && text(entry.content).includes('Request data (JSON):\n'),
  );
  if (at < 0) return undefined;
  const line = text(messages[at].content).split('Request data (JSON):\n').at(-1).split('\n', 1)[0];
  return { words: parse(line)?.currentInstruction ?? '', after: messages.slice(at + 1) };
}

function answer({ messages = [] }) {
  const said = messages.map((entry) => text(entry.content));
  if (said.some((entry) => entry.includes('Return only {"ok":true}')))
    return { text: '{"ok":true}' };
  const request = ownerMessage(messages);
  if (!request) return { text: JSON.stringify(internalReply(said)) };
  const { words, after } = request;
  const script = /^(?:call|ask):\s*([\s\S]+)$/.exec(words)?.[1];
  const results = after
    .filter((entry) => entry.role === 'tool')
    .map((entry) => text(entry.content));
  if (script && !results.length)
    return {
      call: {
        name: 'codemode',
        arguments: JSON.stringify({
          code: `console.log(JSON.stringify(await (${script})));`,
        }),
      },
    };
  if (script) {
    const output = results.join('\n');
    const printed = /<console_output>\n([\s\S]*?)\n<\/console_output>/.exec(output)?.[1];
    if (printed !== undefined) return { text: `Result: ${printed}` };
    const [, error] = /\nScript error:\n([\s\S]*?)\n<\/untrusted_tool_result>/.exec(output) ?? [];
    return { text: error ?? output, failed: true };
  }
  return {
    text: `Scripted reply to: ${words || 'a request without owner words'}`,
    pause: /^slow:/.test(words) ? 1000 : 0,
  };
}

async function complete(body, response, reply) {
  const base = { id: `chatcmpl-${randomUUID()}`, created: 0, model: modelId };
  const tokens = (value) => Math.ceil(JSON.stringify(value).length / 4);
  const [input, output] = [tokens(body), tokens(reply)];
  const usage = { prompt_tokens: input, completion_tokens: output, total_tokens: input + output };
  const calls = reply.call && [
    { index: 0, id: `call_${Date.now()}`, type: 'function', function: reply.call },
  ];
  const finish = calls ? 'tool_calls' : 'stop';
  if (!body.stream) {
    response.writeHead(200, { 'content-type': 'application/json' });
    return response.end(
      JSON.stringify({
        ...base,
        object: 'chat.completion',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: reply.text ?? '', tool_calls: calls },
            finish_reason: finish,
          },
        ],
        usage,
      }),
    );
  }
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const pieces = calls
    ? [{ tool_calls: calls }]
    : (reply.pause ? Array(20).fill('Still working. ') : [])
        .concat(reply.text)
        .map((content) => ({ content }));
  const chunks = [
    ...[{ role: 'assistant', content: '' }, ...pieces].map((delta) => ({
      choices: [{ index: 0, delta, finish_reason: null }],
    })),
    { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
    { choices: [], usage },
  ];
  for (const chunk of chunks) {
    if (response.destroyed) return;
    response.write(
      `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...chunk })}\n\n`,
    );
    if (reply.pause) await wait(reply.pause);
  }
  response.end('data: [DONE]\n\n');
}

export async function startScriptedModel(onCall = () => {}) {
  const server = createServer(async (request, response) => {
    try {
      if (request.url === '/v1/models')
        return response
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ object: 'list', data: [{ id: modelId, object: 'model' }] }));
      if (request.url !== '/v1/chat/completions') return response.writeHead(404).end();
      const parts = [];
      for await (const part of request) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
      const started = Date.now();
      const reply = answer(body);
      await complete(body, response, reply);
      onCall({ request: body, reply, ms: Date.now() - started });
    } catch (error) {
      console.error(`The scripted model failed: ${error.message}`);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    }
  });
  await new Promise((done, failed) => server.once('error', failed).listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${server.address().port}/v1`;
}
