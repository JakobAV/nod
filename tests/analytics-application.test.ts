import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { ProductAnalytics } from '../src/ports/analytics.ts';
import { createIntegrationFixture } from '../scripts/e2e-fixtures.ts';
import { accessCookie, accessKey } from '../src/server/access.ts';
import { createModelTraces } from '../src/server/traces.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

const gate = () => {
  let resolve!: () => void;
  let settled = false;
  const promise = new Promise<void>((done) => {
    resolve = () => {
      settled = true;
      done();
    };
  });
  return {
    promise,
    resolve,
    get settled() {
      return settled;
    },
  };
};
const classification = () => ({ entered: gate(), released: gate(), usageId: randomUUID() });

test(
  'application workers classify completed turns within their original analytics consent',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 45_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_analytics_app_${suffix}`;
    const bossSchema = `test_analytics_app_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const dataDirectory = await mkdtemp(join(tmpdir(), 'nod-analytics-application-'));
    process.env.NOD_DATA_ROOT = dataDirectory;
    process.env.NOD_ANALYTICS_ID = randomUUID();
    t.after(() => rm(dataDirectory, { recursive: true, force: true }));
    const { createApplication } = await import('../src/server/composition.ts');
    const { pool } = await import('../src/server/db.ts');
    const { dataRoot, port, ownerId } = await import('../src/server/config.ts');
    const events: Parameters<ProductAnalytics['capture']>[0][] = [];
    const requests: object[] = [];
    let currentClassification = classification();
    let heldAgent:
      { entered: ReturnType<typeof gate>; released: ReturnType<typeof gate> } | undefined;
    const start = () =>
      createApplication(
        {
          analytics: { capture: (event) => events.push(event), shutdown: async () => {} },
          traces: createModelTraces(),
          agent: {
            async open(options) {
              return {
                resumed: false,
                abort() {},
                dispose() {},
                async prompt() {
                  if (heldAgent) {
                    const held = heldAgent;
                    held.entered.resolve();
                    await held.released.promise;
                  }
                  options.onEvent({
                    type: 'provider_usage',
                    usage: {
                      id: randomUUID(),
                      provider: 'anthropic',
                      model: 'claude-opus-5-5',
                      category: 'agent',
                      operation: 'request',
                      status: 'succeeded',
                      durationMs: 5,
                      costUsd: 0.002,
                      pricing: 'sdk_estimate',
                    },
                  });
                  options.onEvent({ type: 'final', text: 'Synthetic analytics task completed.' });
                },
              };
            },
            dispose() {},
          },
          classificationCurator: {
            id: 'fixture',
            configured: true,
            async curate(request, _signal, report) {
              assert.equal(request.task, 'classify');
              requests.push(request.input);
              const held = currentClassification;
              held.entered.resolve();
              await held.released.promise;
              report?.({
                id: held.usageId,
                provider: 'anthropic',
                model: 'claude-haiku-5-5',
                costUsd: 0.0001,
                inputTokens: 30,
                outputTokens: 8,
                durationMs: 7,
                status: 'succeeded',
                pricing: 'sdk_estimate',
              });
              return { task_type: 'research' };
            },
          },
          memoryCurator: { id: 'fixture', configured: false, curate: async () => ({}) },
          computer: fakeComputer(),
          workspace: fakeWorkspace(),
          integrations: createIntegrationFixture(`http://localhost:${port}`).provider,
          speech: {
            id: 'fixture',
            configured: false,
            synthesize: async () => ({
              bytes: Buffer.alloc(0),
              mimeType: 'audio/mpeg',
              fileName: 'unused.mp3',
            }),
          },
          keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
          model: { provider: 'anthropic', name: 'claude-opus-5-5', configured: true },
        },
        { channels: false, heartbeat: false },
      );
    let application = await start();
    const headers = {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    const sharing = async (usageData: boolean) => {
      const response = await application.app.inject({
        method: 'PATCH',
        url: '/api/account',
        headers,
        payload: { usageData },
      });
      assert.equal(response.statusCode, 200, response.body);
    };
    const send = async (text: string, clientMessageId = randomUUID()) => {
      const response = await application.app.inject({
        method: 'POST',
        url: '/api/messages',
        headers,
        payload: { text, clientMessageId },
      });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().turnId as string;
    };
    const waitFor = async (check: () => Promise<boolean>, label: string) => {
      for (let attempt = 0; attempt < 300; attempt++) {
        if (await check()) return;
        await delay(20);
      }
      assert.fail(`${label} did not happen.`);
    };
    const settle = (id: string) =>
      waitFor(async () => {
        const row = (await pool.query('SELECT status,error FROM turns WHERE id=$1', [id])).rows[0];
        assert.notEqual(row?.status, 'failed', row?.error);
        return row?.status === 'succeeded';
      }, 'Completed execution');
    const usage = (id: string) =>
      pool.query('SELECT owner_id,turn_id,cost_usd,details FROM model_usage WHERE id=$1', [id]);
    try {
      await t.test(
        'completion is immediate and classification cost retains the original run',
        async () => {
          await sharing(true);
          const before = events.length;
          const clientMessageId = randomUUID();
          const id = await send('Compare two synthetic products.', clientMessageId);
          assert.equal(await send('Compare two synthetic products.', clientMessageId), id);
          const accepted = events
            .slice(before)
            .filter((event) => event.event === 'owner_message_accepted');
          assert.equal(accepted.length, 1);
          assert.equal(accepted[0]!.properties.channel, 'web');
          assert.equal(accepted[0]!.properties.analytics_schema, 'v4');
          assert.equal(accepted[0]!.properties.capture_source, 'server');
          assert.equal(Object.hasOwn(accepted[0]!.properties, 'run_id'), false);
          assert.equal(JSON.stringify(accepted).includes('Compare two synthetic products.'), false);
          await waitFor(async () => currentClassification.entered.settled, 'Classifier dispatch');
          await settle(id);
          const started = events.slice(before).find((event) => event.event === 'turn_started')!;
          const completed = events.slice(before).find((event) => event.event === 'turn_completed')!;
          assert.ok(started);
          assert.ok(completed);
          assert.equal(started.properties.task_taxonomy_version, 1);
          assert.equal(started.properties.chat, 'nod');
          assert.equal(completed.properties.task_taxonomy_version, 1);
          assert.equal(completed.properties.run_id, started.properties.run_id);
          assert.match(String(started.properties.thread_id), /^[0-9a-f]{32}$/);
          assert.match(String(started.properties.turn_id), /^[0-9a-f]{32}$/);
          assert.notEqual(started.properties.turn_id, id);
          assert.equal(completed.properties.thread_id, started.properties.thread_id);
          assert.equal(completed.properties.turn_id, started.properties.turn_id);
          assert.equal(completed.properties.model, 'claude-opus-5-5');
          const trace = events.slice(before).find((event) => event.event === '$ai_trace')!;
          assert.equal(trace.properties.$ai_trace_id, started.properties.run_id);
          assert.equal(
            trace.properties.$ai_latency,
            Number(completed.properties.duration_ms) / 1000,
          );
          assert.ok(!events.slice(before).some((event) => event.event === 'task_classified'));
          currentClassification.released.resolve();
          await waitFor(
            async () => events.slice(before).some((event) => event.event === 'task_classified'),
            'Classification event',
          );
          const classified = events
            .slice(before)
            .find((event) => event.event === 'task_classified')!;
          assert.equal(classified.properties.thread_id, started.properties.thread_id);
          assert.equal(classified.properties.turn_id, started.properties.turn_id);
          const costs = events
            .slice(before)
            .filter(
              (event) =>
                event.event === 'model_used' && event.properties.purpose === 'task_classification',
            );
          assert.equal(costs.length, 1);
          assert.equal(classified.properties.task_type, 'research');
          for (const event of [classified, costs[0]!]) {
            assert.equal(event.properties.run_id, started.properties.run_id);
            assert.equal(event.properties.work_type, 'immediate');
            assert.equal(event.properties.owner_requested, true);
          }
          assert.equal(costs[0]!.properties.model, 'claude-haiku-5-5');
          const generation = events
            .slice(before)
            .find(
              (event) =>
                event.event === '$ai_generation' &&
                event.properties.purpose === 'task_classification',
            )!;
          assert.equal(generation.properties.$ai_trace_id, started.properties.run_id);
          assert.equal(generation.properties.$ai_total_cost_usd, costs[0]!.properties.cost_usd);
          assert.equal(costs[0]!.properties.cost_usd, 0.0001);
          const rows = (await usage(currentClassification.usageId)).rows;
          assert.equal(rows.length, 1);
          assert.equal(rows[0].owner_id, ownerId);
          assert.equal(rows[0].turn_id, id);
          assert.equal(rows[0].cost_usd, 0.0001);
          assert.equal(rows[0].details.category, 'task_classification');
          assert.equal(requests.length, 1);
        },
      );
      await t.test(
        'opt-out suppresses late classification analytics while retaining incurred cost',
        async () => {
          currentClassification = classification();
          const before = events.length;
          const id = await send('Compare two other synthetic products.');
          await waitFor(async () => currentClassification.entered.settled, 'Classifier dispatch');
          await settle(id);
          await sharing(false);
          currentClassification.released.resolve();
          await waitFor(
            async () => (await usage(currentClassification.usageId)).rowCount === 1,
            'Incurred classification cost',
          );
          assert.ok(
            !events
              .slice(before)
              .some(
                (event) =>
                  event.event === 'task_classified' ||
                  event.properties.purpose === 'task_classification',
              ),
          );
          assert.equal((await usage(currentClassification.usageId)).rows[0].turn_id, id);
          assert.equal(requests.length, 2);
        },
      );
      await t.test(
        'enabling sharing during execution does not replace its initial consent',
        async () => {
          heldAgent = { entered: gate(), released: gate() };
          currentClassification = classification();
          const id = await send('Compare a final pair of synthetic products.');
          await waitFor(async () => heldAgent!.entered.settled, 'Agent execution');
          await sharing(true);
          heldAgent.released.resolve();
          await settle(id);
          heldAgent = undefined;
          const control = 'Compare synthetic products after sharing was enabled.';
          const next = await send(control);
          await waitFor(
            async () =>
              requests.some((request) => (request as { request: string }).request === control),
            'New consent classifier dispatch',
          );
          currentClassification.released.resolve();
          await settle(next);
          await waitFor(
            async () =>
              (
                await pool.query(
                  'SELECT 1 FROM analytics_task_categories WHERE origin_turn_id=$1',
                  [next],
                )
              ).rowCount === 1,
            'New consent classification',
          );
          assert.equal(requests.length, 3);
          assert.ok(
            !requests.some(
              (request) =>
                (request as { request: string }).request ===
                'Compare a final pair of synthetic products.',
            ),
          );
          assert.equal(
            (
              await pool.query('SELECT 1 FROM analytics_task_categories WHERE origin_turn_id=$1', [
                id,
              ])
            ).rowCount,
            0,
          );
        },
      );
      await t.test(
        'turns in another Nod and Nod changes are counted without names or text',
        async () => {
          await sharing(true);
          currentClassification = classification();
          currentClassification.released.resolve();
          const before = events.length;
          const own = (name: string) =>
            events
              .slice(before)
              .filter((event) => event.event === name)
              .map(
                ({
                  properties: {
                    analytics_schema: _schema,
                    capture_source: _source,
                    environment: _environment,
                    ...rest
                  },
                }) => rest,
              );
          const created = await application.app.inject({
            method: 'POST',
            url: '/api/bots',
            headers,
            payload: {
              name: 'Synthetic Pip',
              model: { connectionId: randomUUID(), modelId: 'claude-opus-5-5', effort: 'medium' },
              source: 'intro',
            },
          });
          assert.equal(created.statusCode, 200, created.body);
          const botId = created.json().id as string;
          const response = await application.app.inject({
            method: 'POST',
            url: '/api/messages',
            headers,
            payload: { text: 'Check the synthetic invoice.', clientMessageId: randomUUID(), botId },
          });
          assert.equal(response.statusCode, 200, response.body);
          await settle(response.json().turnId as string);
          const fresh = events.slice(before);
          assert.deepEqual(own('bot_created'), [
            { source: 'intro', job: false, instructions: 'none' },
          ]);
          const started = fresh.find((event) => event.event === 'turn_started')!;
          assert.equal(started.properties.chat, 'bot');
          assert.equal(
            fresh.find((event) => event.event === 'turn_completed')!.properties.chat,
            'bot',
          );
          assert.equal(JSON.stringify(fresh).includes('Synthetic Pip'), false);
          assert.equal(JSON.stringify(fresh).includes('synthetic invoice'), false);
          const removed = await application.app.inject({
            method: 'DELETE',
            url: `/api/bots/${botId}`,
            headers,
          });
          assert.equal(removed.statusCode, 200, removed.body);
          assert.deepEqual(own('bot_deleted'), [
            { actor: 'user', age: 'under_hour', turns: 'one_to_two' },
          ]);
        },
      );
      await t.test(
        'a chat keeps one random AI session ID and a proactive turn sends none',
        async () => {
          const { enqueueTurn } = await import('../src/server/thread.ts');
          currentClassification = classification();
          currentClassification.released.resolve();
          const traced = async (start: () => Promise<string>) => {
            const before = events.length;
            const id = await start();
            await settle(id);
            await waitFor(
              async () => events.slice(before).some((event) => event.event === '$ai_trace'),
              'AI trace',
            );
            const trace = events.slice(before).find((event) => event.event === '$ai_trace')!;
            const generation = events
              .slice(before)
              .find(
                (event) =>
                  event.event === '$ai_generation' &&
                  event.properties.purpose === 'agent' &&
                  event.properties.$ai_trace_id === trace.properties.$ai_trace_id,
              )!;
            assert.ok(generation);
            return { id, trace, generation };
          };
          const first = await traced(() => send('Summarize a synthetic note.'));
          const session = first.trace.properties.$ai_session_id;
          assert.match(
            String(session),
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
          );
          assert.equal(first.generation.properties.$ai_session_id, session);
          const saved = await pool.query('SELECT session_id FROM turns WHERE id=$1', [first.id]);
          assert.notEqual(session, saved.rows[0].session_id);
          const second = await traced(() => send('Summarize another synthetic note.'));
          assert.notEqual(
            second.trace.properties.$ai_trace_id,
            first.trace.properties.$ai_trace_id,
          );
          assert.equal(second.trace.properties.$ai_session_id, session);
          assert.equal(second.generation.properties.$ai_session_id, session);
          const proactive = await traced(() =>
            enqueueTurn('Check a synthetic source.', {
              source: 'event',
              background: true,
              proactive: true,
            }),
          );
          assert.equal(Object.hasOwn(proactive.trace.properties, '$ai_session_id'), false);
          assert.equal(Object.hasOwn(proactive.generation.properties, '$ai_session_id'), false);
        },
      );
      await t.test('orderly shutdown sends runtime_stopped only while sharing is on', async () => {
        const shared = events.length;
        await application.app.close();
        assert.equal(
          events.slice(shared).filter((event) => event.event === 'runtime_stopped').length,
          1,
        );
        application = await start();
        await sharing(false);
        const unshared = events.length;
        await application.app.close();
        assert.equal(
          events.slice(unshared).some((event) => event.event === 'runtime_stopped'),
          false,
        );
        application = await start();
        await sharing(true);
      });
      await t.test(
        'startup saves a redacted failure when the trace key is unavailable',
        async () => {
          await application.app.close();
          assert.match(await readFile(join(dataDirectory, 'trace-key'), 'utf8'), /^[\w-]{43}$/);
          await writeFile(join(dataDirectory, 'trace-key'), 'invalid-synthetic-trace-key', {
            mode: 0o600,
          });
          application = await start();
          await sharing(false);
          await application.app.close();
          const failureLog = await readFile(
            join(
              dataDirectory,
              'feedback-logs',
              `${createHash('sha256').update(ownerId).digest('hex')}-failures`,
              'journal-0.jsonl',
            ),
            'utf8',
          );
          const failures = failureLog
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line));
          assert.equal(
            failures.filter((entry) => entry.data.event === 'trace_conversation_key_unavailable')
              .length,
            1,
          );
          assert.equal(failureLog.includes(dataDirectory), false);
          assert.equal(failureLog.includes('invalid-synthetic-trace-key'), false);
        },
      );
    } finally {
      currentClassification.released.resolve();
      heldAgent?.released.resolve();
      await application.app.close();
      await pool.end();
    }
  },
);
