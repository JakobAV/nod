import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import type { ProviderUsageEvent } from '../src/ports/provider-usage.ts';
import { createLedger } from '../src/server/ledger.ts';
import { fakeExecution, fakeWorkspace } from './runtime-fixtures.ts';

test(
  'usage write failures preserve model outcomes and remain strict before new work',
  {
    skip: !process.env.TEST_DATABASE_URL,
    timeout: 30_000,
  },
  async (t) => {
    const schema = `test_ledger_flush_${randomUUID().replaceAll('-', '')}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    let failUsage = false;
    const failedIds = new Set<string>();
    let usageWait: Promise<void> | undefined;
    let usageWaiting = () => {};
    const query = pool.query.bind(pool);
    t.mock.method(pool, 'query', async (sql: string | { text: string }, values?: unknown[]) => {
      if (
        (typeof sql === 'string' ? sql : sql.text).startsWith('INSERT INTO model_usage') &&
        usageWait
      ) {
        usageWaiting();
        await usageWait;
      }
      if (
        (failUsage || failedIds.has(String(values?.[0]))) &&
        (typeof sql === 'string' ? sql : sql.text).startsWith('INSERT INTO model_usage')
      )
        throw new Error('Synthetic usage write timeout.');
      return query(sql, values);
    });
    try {
      await pool.query(
        'CREATE TABLE turns(id uuid PRIMARY KEY,owner_id text NOT NULL); CREATE TABLE preferences(owner_id text PRIMARY KEY,time_zone text,proactive_paused boolean DEFAULT false);',
      );
      await createLedger({ pool, ownerId: 'synthetic-owner' }).initialize();
      await pool.query("INSERT INTO preferences(owner_id) VALUES('synthetic-owner')");
      for (const outcome of ['success', 'failure', 'cancelled'] as const) {
        await t.test(
          `a completed ${outcome} keeps its outcome while usage remains unsaved`,
          async () => {
            const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
            const usageId = randomUUID();
            const expectedError =
              outcome === 'cancelled'
                ? new DOMException('Synthetic owner Stop.', 'AbortError')
                : new Error('Synthetic provider failure.');
            let calls = 0;
            const base = ledger.agent({
              async open(options) {
                return {
                  resumed: false,
                  abort() {},
                  dispose() {},
                  async prompt() {
                    calls++;
                    options.onEvent({
                      type: 'provider_usage',
                      usage: {
                        id: usageId,
                        provider: 'fixture',
                        model: 'synthetic',
                        category: 'agent',
                        operation: 'request',
                        status:
                          outcome === 'success'
                            ? 'succeeded'
                            : outcome === 'failure'
                              ? 'failed'
                              : 'cancelled',
                        durationMs: 1,
                        costUsd: 0.25,
                        pricing: 'sdk_estimate',
                      },
                    });
                    if (outcome !== 'success') throw expectedError;
                  },
                };
              },
              dispose() {},
            });
            const opened = await base.open({
              ...fakeExecution(randomUUID()),
              systemPrompt: 'Synthetic prompt',
              tools: [],
              workspace: fakeWorkspace().open({
                threadId: randomUUID(),
                workspacePath: '/fixture/workspace',
                signal: new AbortController().signal,
              }),
              runTool: (_name, _params, run) => run(),
              shouldStop: () => false,
              onEvent() {},
            });
            try {
              failUsage = true;
              if (outcome === 'success')
                await assert.doesNotReject(opened.prompt('Synthetic work', []));
              else
                await assert.rejects(
                  opened.prompt('Synthetic work', []),
                  (error) => error === expectedError,
                );
              assert.equal(calls, 1);
              assert.equal(
                (
                  await query('SELECT count(*)::int AS count FROM model_usage WHERE id=$1', [
                    usageId,
                  ])
                ).rows[0].count,
                0,
              );
              await assert.rejects(ledger.reachedLimit(), /Synthetic usage write timeout/);
              await assert.rejects(
                opened.prompt('More synthetic work', []),
                /Synthetic usage write timeout/,
              );
              assert.equal(calls, 1);
              failUsage = false;
              await ledger.flush();
              await ledger.flush();
              const rows = (
                await query('SELECT owner_id,cost_usd,details FROM model_usage WHERE id=$1', [
                  usageId,
                ])
              ).rows;
              assert.equal(rows.length, 1);
              assert.equal(rows[0].owner_id, 'synthetic-owner');
              assert.equal(rows[0].cost_usd, 0.25);
              assert.equal(
                rows[0].details.status,
                outcome === 'success'
                  ? 'succeeded'
                  : outcome === 'failure'
                    ? 'failed'
                    : 'cancelled',
              );
            } finally {
              failUsage = false;
              await ledger.flush();
              await opened.dispose();
            }
          },
        );
      }
      for (const action of ['abort', 'dispose'] as const) {
        await t.test(
          `${action} during usage preflight cannot start a new model request`,
          async () => {
            const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
            const id = randomUUID();
            let calls = 0;
            let release = () => {};
            const base = ledger.agent({
              async open(options) {
                return {
                  resumed: false,
                  abort() {},
                  dispose() {},
                  async prompt() {
                    calls++;
                    options.onEvent({
                      type: 'provider_usage',
                      usage: {
                        id,
                        provider: 'fixture',
                        model: 'synthetic',
                        category: 'agent',
                        operation: 'request',
                        status: 'succeeded',
                        durationMs: 1,
                        costUsd: 0.2,
                        pricing: 'sdk_estimate',
                      },
                    });
                  },
                };
              },
              dispose() {},
            });
            const opened = await base.open({
              ...fakeExecution(randomUUID()),
              systemPrompt: 'Synthetic prompt',
              tools: [],
              workspace: fakeWorkspace().open({
                threadId: randomUUID(),
                workspacePath: '/fixture/workspace',
                signal: new AbortController().signal,
              }),
              runTool: (_name, _params, run) => run(),
              shouldStop: () => false,
              onEvent() {},
            });
            try {
              failUsage = true;
              await opened.prompt('First synthetic request', []);
              failUsage = false;
              const entered = new Promise<void>((resolve) => {
                usageWaiting = resolve;
              });
              usageWait = new Promise<void>((resolve) => {
                release = resolve;
              });
              const waiting = opened.prompt('Must not start after Stop', []);
              await entered;
              await opened[action]();
              release();
              await assert.rejects(
                waiting,
                (error) => error instanceof Error && error.name === 'AbortError',
              );
              assert.equal(calls, 1);
              assert.equal(
                (await query('SELECT count(*)::int AS count FROM model_usage WHERE id=$1', [id]))
                  .rows[0].count,
                1,
              );
            } finally {
              release();
              usageWait = undefined;
              usageWaiting = () => {};
              failUsage = false;
              await ledger.flush();
              await opened.dispose();
            }
          },
        );
      }
      for (const kind of ['curator', 'decision', 'speech', 'transcription'] as const) {
        for (const failed of [false, true]) {
          await t.test(
            `${kind} preserves ${failed ? 'its original error' : 'its completed result'} and blocks new charges`,
            async () => {
              const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
              const id = randomUUID();
              const original = new Error('Synthetic original provider error.');
              let calls = 0;
              const complete = (
                report?: (usage: ProviderUsageEvent & { model: string; costUsd: number }) => void,
              ) => {
                calls++;
                report?.({
                  id,
                  provider: 'fixture',
                  model: 'synthetic',
                  category: 'agent',
                  operation: 'request',
                  status: failed ? 'failed' : 'succeeded',
                  durationMs: 1,
                  costUsd: 0.25,
                  pricing: 'sdk_estimate',
                });
                if (failed) throw original;
              };
              const result = { complete: true };
              const audio = {
                bytes: Buffer.from('synthetic'),
                mimeType: 'audio/wav',
                fileName: 'synthetic.wav',
              };
              let run: () => Promise<unknown>;
              let expected: unknown = result;
              if (kind === 'curator') {
                const wrapped = ledger.curator({
                  id: 'fixture',
                  configured: true,
                  async curate(_request, _signal, report) {
                    complete(report);
                    return result;
                  },
                });
                run = () =>
                  wrapped.curate({ task: 'review', instructions: 'Synthetic review', input: {} });
              } else if (kind === 'decision') {
                const wrapped = ledger.decisions({
                  configured: true,
                  async check(_request, _signal, report) {
                    complete(report);
                    return result;
                  },
                });
                run = () =>
                  wrapped.check({
                    instructions: 'Synthetic decision',
                    input: {},
                    question: {
                      name: 'synthetic',
                      choices: [{ value: true, description: 'Synthetic choice' }],
                    },
                  });
              } else {
                const wrapped = ledger.speech({
                  configured: true,
                  async synthesize(_text, _signal, report) {
                    complete(report);
                    return audio;
                  },
                  async transcribe(_audio, _signal, report) {
                    complete(report);
                    return 'Synthetic transcript';
                  },
                });
                if (kind === 'speech') {
                  expected = audio;
                  run = () => wrapped.synthesize('Synthetic text');
                } else {
                  expected = 'Synthetic transcript';
                  run = () =>
                    wrapped.transcribe!({
                      bytes: new Uint8Array(),
                      mimeType: 'audio/wav',
                      name: 'synthetic.wav',
                    });
                }
              }
              try {
                failUsage = true;
                if (failed) await assert.rejects(run(), (error) => error === original);
                else assert.equal(await run(), expected);
                await assert.rejects(run(), /Synthetic usage write timeout/);
                await assert.rejects(
                  ledger.withTurn(randomUUID(), run, true, false),
                  /Synthetic usage write timeout/,
                );
                await assert.rejects(ledger.reserve(0.25), /Synthetic usage write timeout/);
                assert.equal(calls, 1);
                failUsage = false;
                await Promise.all([ledger.flush(), ledger.flush()]);
                assert.equal(
                  (await query('SELECT count(*)::int AS count FROM model_usage WHERE id=$1', [id]))
                    .rows[0].count,
                  1,
                );
              } finally {
                failUsage = false;
                await ledger.flush();
              }
            },
          );
        }
      }
      await t.test(
        'closed preparation keeps its reservation until every pending charge is saved',
        async () => {
          const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
          const scope = randomUUID();
          const ids = [randomUUID(), randomUUID()];
          const wrapped = ledger.curator({
            id: 'fixture',
            configured: true,
            async curate(_request, _signal, report) {
              for (const id of ids) report?.({ id, model: 'synthetic', costUsd: 0.2 });
              return 'Synthetic completed preparation';
            },
          });
          try {
            const result = await ledger.withPreparation(scope, async () => {
              const settle = await ledger.reserve(0.4);
              failUsage = true;
              const value = await wrapped.curate({
                task: 'review',
                instructions: 'Synthetic review',
                input: {},
              });
              await settle(0.4);
              return value;
            });
            assert.equal(result, 'Synthetic completed preparation');
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                  [scope],
                )
              ).rows[0].count,
              1,
            );
            failUsage = false;
            failedIds.add(ids[1]);
            await assert.rejects(ledger.flush(), /Synthetic usage write timeout/);
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM model_usage WHERE id=ANY($1::text[])',
                  [ids],
                )
              ).rows[0].count,
              1,
            );
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                  [scope],
                )
              ).rows[0].count,
              1,
            );
            failedIds.clear();
            await Promise.all([ledger.flush(), ledger.flush()]);
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count,sum(cost_usd)::float8 AS cost FROM model_usage WHERE id=ANY($1::text[])',
                  [ids],
                )
              ).rows[0].cost,
              0.4,
            );
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                  [scope],
                )
              ).rows[0].count,
              0,
            );
          } finally {
            failUsage = false;
            failedIds.clear();
            await ledger.flush();
          }
        },
      );
      await t.test(
        'Stop keeps its original error and retains a closed preparation charge',
        async () => {
          const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
          const scope = randomUUID();
          const original = new DOMException('Synthetic owner Stop.', 'AbortError');
          const wrapped = ledger.curator({
            id: 'fixture',
            configured: true,
            async curate(_request, _signal, report) {
              report?.({ id: randomUUID(), model: 'synthetic', costUsd: 0.2 });
              return {};
            },
          });
          try {
            await assert.rejects(
              ledger.withPreparation(scope, async () => {
                const settle = await ledger.reserve(0.2);
                failUsage = true;
                await wrapped.curate({
                  task: 'review',
                  instructions: 'Synthetic review',
                  input: {},
                });
                await settle(0.2);
                throw original;
              }),
              (error) => error === original,
            );
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                  [scope],
                )
              ).rows[0].count,
              1,
            );
            failUsage = false;
            await ledger.flush();
            assert.equal(
              (
                await query(
                  'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                  [scope],
                )
              ).rows[0].count,
              0,
            );
          } finally {
            failUsage = false;
            await ledger.flush();
          }
        },
      );
      await t.test(
        'the monthly amount can be bypassed without bypassing usage persistence',
        async () => {
          const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
          let calls = 0;
          const wrapped = ledger.curator({
            id: 'fixture',
            configured: true,
            async curate(_request, _signal, report) {
              calls++;
              report?.({ id: randomUUID(), model: 'synthetic', costUsd: 0.2 });
              return 'Synthetic owner reply';
            },
          });
          const run = () =>
            wrapped.curate({ task: 'review', instructions: 'Synthetic review', input: {} });
          try {
            await ledger.setLimits({ monthlyUsd: 1 });
            await assert.rejects(run(), /spending limit is reached/);
            assert.equal(calls, 0);
            assert.equal(
              await ledger.withTurn(randomUUID(), run, true, false),
              'Synthetic owner reply',
            );
            assert.equal(calls, 1);
          } finally {
            await ledger.setLimits({ monthlyUsd: null });
          }
        },
      );
      await t.test('flushing usage cannot release an open preparation reservation', async () => {
        const ledger = createLedger({ pool, ownerId: 'synthetic-owner' });
        const scope = randomUUID();
        let ready = () => {};
        let finish = () => {};
        const opened = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const held = new Promise<void>((resolve) => {
          finish = resolve;
        });
        const wrapped = ledger.curator({
          id: 'fixture',
          configured: true,
          async curate(_request, _signal, report) {
            report?.({ id: randomUUID(), model: 'synthetic', costUsd: 0.2 });
            return {};
          },
        });
        const work = ledger.withPreparation(scope, async () => {
          const settle = await ledger.reserve(0.2);
          await wrapped.curate({ task: 'review', instructions: 'Synthetic review', input: {} });
          await settle(0.2);
          ready();
          await held;
        });
        try {
          await opened;
          await ledger.flush();
          assert.equal(
            (
              await query(
                'SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1',
                [scope],
              )
            ).rows[0].count,
            1,
          );
        } finally {
          finish();
          await work;
        }
        assert.equal(
          (
            await query('SELECT count(*)::int AS count FROM preparation_reservations WHERE id=$1', [
              scope,
            ])
          ).rows[0].count,
          0,
        );
      });
    } finally {
      failUsage = false;
      await pool.end();
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.end();
    }
  },
);

test(
  'hot message, turn, event, integration queue and history search queries use index scans',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 45_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_wave4_perf_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    const prevDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = url.href;
    const db = await import('../src/server/db.ts');
    const { createHistorySearch } = await import('../src/server/history.ts');
    const { createIntegrations } = await import('../src/server/integrations.ts');
    const pool = db.createPool({ connectionString: url.href, max: 4 });
    const owner = 'local-development';
    const threadId = randomUUID();

    function collectNodes(plan: Record<string, unknown>, out: Array<Record<string, unknown>> = []) {
      out.push(plan);
      const plans = plan.Plans as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(plans)) for (const child of plans) collectNodes(child, out);
      return out;
    }

    try {
      await db.initializeDatabase();
      await createIntegrations(pool, {
        ownerId: owner,
        baseUrl: 'http://localhost:4310',
        provider: {
          id: 'composio',
          configured: true,
          listConnections: async () => [],
          initiateConnection: async () => ({
            redirectUrl: 'https://example.com',
            connectionId: 'c1',
          }),
          deleteConnection: async () => {},
          searchTools: async () => ({ tools: {} }),
          executeAction: async () => ({}),
        } as unknown as Parameters<typeof createIntegrations>[1]['provider'],
        wake: async () => false,
        refresh() {},
      });

      const archivedThreadId = randomUUID();
      await pool.query(
        'INSERT INTO threads(id,owner_id,archived_at) VALUES($1,$2,NULL),($3,$2,now())',
        [threadId, owner, archivedThreadId],
      );
      await pool.query(
        `INSERT INTO messages(id,owner_id,thread_id,role,text,created_at)
         SELECT gen_random_uuid(),$1,$2,'user','Archived chat line ' || g,now() - (g || ' seconds')::interval
         FROM generate_series(1,12000) g`,
        [owner, archivedThreadId],
      );
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,prompt,status,created_at,started_at)
         SELECT gen_random_uuid(),$1,$2,$2,'user','Synthetic turn ' || g,'succeeded',
           now() - (g || ' seconds')::interval, now() - (g || ' seconds')::interval
         FROM generate_series(1,12000) g`,
        [owner, threadId],
      );
      await pool.query(
        `INSERT INTO messages(id,owner_id,thread_id,role,text,created_at)
         SELECT gen_random_uuid(),$1,$2,'user',
           CASE WHEN g IN (5,500,5000) THEN 'Contains needlequartztoken marker ' || g ELSE 'Ordinary synthetic chat line ' || g END,
           now() - (g || ' milliseconds')::interval
         FROM generate_series(1,12000) g`,
        [owner, threadId],
      );
      await pool.query(
        `INSERT INTO turn_events(id,turn_id,type,summary,created_at)
         SELECT gen_random_uuid(),u.id,'tool_complete','bash',
           CASE WHEN row_number() OVER () <= 5 THEN now() - interval '1 hour' ELSE now() - interval '30 days' END
         FROM (SELECT id FROM turns LIMIT 12000) u`,
      );
      await pool.query(
        `INSERT INTO integration_events(id,owner_id,provider_id,summary,state,created_at)
         SELECT 'ev-old-' || g,$1,'composio','Old delivered event','delivered',now() - interval '10 days'
         FROM generate_series(1,12000) g`,
        [owner],
      );
      await pool.query(
        `INSERT INTO integration_events(id,owner_id,provider_id,summary,state,created_at)
         VALUES ('ev-new-1',$1,'composio','Fresh queued event','queued',now())`,
        [owner],
      );
      await pool.query('ANALYZE threads, turns, messages, turn_events, integration_events');

      await t.test(
        'millisecond-ordered visible messages query uses index scan without sorting all thread messages',
        async () => {
          const cursor = new Date().toISOString();
          const cursorId = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
          const { rows } = await pool.query<{
            'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
          }>(
            `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT m.id FROM messages m
           WHERE m.owner_id=$1 AND m.thread_id=$4 AND m.hidden_at IS NULL
             AND m.created_at>=COALESCE((SELECT chat_cleared_at FROM threads WHERE id=$4 AND owner_id=$1),'-infinity')
             AND ($2::timestamptz IS NULL OR (date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC'),m.id) < (date_trunc('milliseconds',$2::timestamptz AT TIME ZONE 'UTC'),COALESCE($3::uuid,'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
           ORDER BY date_trunc('milliseconds',m.created_at AT TIME ZONE 'UTC') DESC,m.id DESC LIMIT 61`,
            [owner, cursor, cursorId, threadId],
          );
          const nodes = collectNodes(rows[0]!['QUERY PLAN'][0]!.Plan);
          assert.equal(
            nodes.some((n) => n['Node Type'] === 'Sort'),
            false,
          );
          assert.equal(
            nodes.some((n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === 'messages'),
            false,
          );
        },
      );

      await t.test(
        'session turn lookup and 7-day turn_events count avoid full table scans and sorts',
        async () => {
          const turnPlan = await pool.query<{
            'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
          }>(
            `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT id FROM turns WHERE owner_id=$1 AND session_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1`,
            [owner, threadId],
          );
          const turnNodes = collectNodes(turnPlan.rows[0]!['QUERY PLAN'][0]!.Plan);
          assert.equal(
            turnNodes.some((n) => n['Node Type'] === 'Sort'),
            false,
          );
          assert.equal(
            turnNodes.some((n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === 'turns'),
            false,
          );

          const eventPlan = await pool.query<{
            'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
          }>(
            `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT count(*) FROM turn_events e JOIN turns u ON u.id=e.turn_id
           WHERE u.owner_id=$1 AND e.type='tool_complete' AND e.created_at>now()-interval '7 days'`,
            [owner],
          );
          const eventNodes = collectNodes(eventPlan.rows[0]!['QUERY PLAN'][0]!.Plan);
          assert.equal(
            eventNodes.some(
              (n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === 'turn_events',
            ),
            false,
          );
        },
      );

      await t.test(
        'the budget check reads only the current request from the cost ledger',
        async () => {
          const plans: Array<Array<Record<string, unknown>>> = [];
          const trackedPool = {
            query: (async (sql: unknown, values?: unknown[]) => {
              if (typeof sql === 'string' && sql.includes('estimateUsd')) {
                const explained = await pool.query<{
                  'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
                }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, values);
                plans.push(collectNodes(explained.rows[0]!['QUERY PLAN'][0]!.Plan));
              }
              return pool.query(sql as string, values);
            }) as typeof pool.query,
          } as typeof pool;
          const ledger = createLedger({ pool: trackedPool, ownerId: owner });
          await ledger.initialize();
          await pool.query(
            `INSERT INTO model_usage(id,owner_id,turn_id,session_id,cost_usd,created_at)
           SELECT 'usage-' || id,owner_id,id,session_id,0.25,created_at FROM turns`,
          );
          await pool.query('ANALYZE model_usage');
          const latest = await pool.query<{ id: string }>(
            'SELECT id FROM turns ORDER BY created_at DESC,id DESC LIMIT 1',
          );
          assert.equal((await ledger.checkIn(threadId, latest.rows[0]!.id))?.spentUsd, 0.25);
          assert.equal(plans.length, 1);
          assert.equal(
            plans[0]!.some(
              (n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === 'model_usage',
            ),
            false,
          );
        },
      );

      await t.test('integration_events 5s queue poll uses partial queue index', async () => {
        const pollPlan = await pool.query<{
          'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
        }>(
          `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
           SELECT e.id FROM integration_events e
           WHERE e.provider_id=$1 AND e.owner_id=$2
             AND (e.state='queued' OR (e.state='processing' AND e.claimed_at < now() - interval '5 minutes'))
           ORDER BY e.created_at LIMIT 1`,
          ['composio', owner],
        );
        const pollNodes = collectNodes(pollPlan.rows[0]!['QUERY PLAN'][0]!.Plan);
        assert.equal(
          pollNodes.some(
            (n) => n['Node Type'] === 'Seq Scan' && n['Relation Name'] === 'integration_events',
          ),
          false,
        );
      });

      await t.test(
        'history search pushes full-text query into GIN index without sequential scanning messages',
        async () => {
          const executedPlans: Array<Array<Record<string, unknown>>> = [];
          const trackedPool = {
            query: (async (sql: unknown, values?: unknown[]) => {
              if (typeof sql === 'string' && sql.includes('FROM messages')) {
                const explained = await pool.query<{
                  'QUERY PLAN': Array<{ Plan: Record<string, unknown> }>;
                }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, values);
                executedPlans.push(collectNodes(explained.rows[0]!['QUERY PLAN'][0]!.Plan));
              }
              return pool.query(sql as string, values);
            }) as typeof pool.query,
          };
          await pool.query('VACUUM ANALYZE threads, messages, turns');
          const search = createHistorySearch({ pool: trackedPool, ownerId: owner });
          const result = await search({ query: 'needlequartztoken' });
          assert.equal(result.totalMatches, 3);
          const multiResult = await search({ query: 'needlequartztoken marker' });
          assert.equal(multiResult.totalMatches, 3);
          for (const nodes of executedPlans) {
            assert.equal(
              nodes.some(
                (n) =>
                  n['Node Type'] === 'Seq Scan' &&
                  n['Relation Name'] === 'messages' &&
                  Number(n['Actual Loops'] ?? 1) > 0,
              ),
              false,
            );
          }
          assert.ok(
            executedPlans.some((nodes) =>
              nodes.some((n) => n['Index Name'] === 'messages_text_search'),
            ),
            'history search should read messages through the messages_text_search GIN index',
          );
        },
      );
    } finally {
      await pool.end().catch(() => {});
      await db.pool.end().catch(() => {});
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await admin.end();
    }
  },
);

test(
  'Pi proactive reservations release when cancelled before dispatch and keep holds after dispatch',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 45_000 },
  async (t) => {
    const { createServer } = await import('node:http');
    const { setTimeout: delay } = await import('node:timers/promises');
    const { createPiMemoryCurator } = await import('../src/providers/pi/memory-curator.ts');
    const schema = `test_ledger_pi_cancel_${randomUUID().replaceAll('-', '')}`;
    const ownerId = 'synthetic-owner';
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    const observer = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });
    let httpRequests = 0;
    const server = createServer((_req, res) => {
      httpRequests++;
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Synthetic provider unavailable' } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = async (input, init) => {
      const target =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (target.startsWith(`http://127.0.0.1:${port}`)) fetchCalls++;
      return originalFetch(input, init);
    };
    const makeAccess = (
      reserve: (
        maximumUsd: number | null | (() => number | null),
        signal?: AbortSignal,
      ) => Promise<(spentUsd: number | null) => Promise<void>>,
    ) => ({
      provider: 'compatible' as const,
      method: 'api_key' as const,
      effort: 'off' as const,
      read: async () => ({
        type: 'endpoint' as const,
        url: `http://127.0.0.1:${port}/v1`,
        key: 'synthetic-key',
      }),
      reserve,
      definition: {
        choice: {
          id: 'synthetic/priced-model',
          name: 'Synthetic priced model',
          efforts: ['off' as const],
          images: false,
          contextWindow: 32_768,
        },
        spec: {
          id: 'synthetic/priced-model',
          name: 'Synthetic priced model',
          provider: 'compatible',
          api: 'openai-completions',
          baseUrl: `http://127.0.0.1:${port}/v1`,
          reasoning: false,
          input: ['text'],
          contextWindow: 32_768,
          maxTokens: 1024,
          cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 2 },
        },
      },
    });
    const waitForAdvisoryWaiter = async (blocker: pg.PoolClient) => {
      const pid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      for (let attempt = 0; attempt < 200; attempt++) {
        const { rows } = await observer.query(
          'SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))',
          [pid],
        );
        if (rows.length) return;
        await delay(10);
      }
      throw new Error('Timed out waiting for advisory lock waiter.');
    };
    try {
      await pool.query(
        'CREATE TABLE turns(id uuid PRIMARY KEY,owner_id text NOT NULL); CREATE TABLE preferences(owner_id text PRIMARY KEY,time_zone text,proactive_paused boolean DEFAULT false);',
      );
      await createLedger({ pool, ownerId }).initialize();
      await pool.query('INSERT INTO preferences(owner_id) VALUES($1)', [ownerId]);
      const clearBudgetState = async () => {
        fetchCalls = 0;
        httpRequests = 0;
        await pool.query('DELETE FROM preparation_reservations WHERE owner_id=$1', [ownerId]);
        await pool.query('DELETE FROM preparation_declines WHERE owner_id=$1', [ownerId]);
        await pool.query('DELETE FROM model_usage WHERE owner_id=$1', [ownerId]);
      };
      for (const mode of [
        'abort during lock wait',
        'abort during lock wait on tight budget',
        'abort when reserve ignores signal',
        'dispatched 503',
      ] as const) {
        await t.test(mode, async () => {
          await clearBudgetState();
          const ledger = createLedger({ pool, ownerId });
          await ledger.setLimits({ preparationUsd: mode.includes('tight') ? 1 : 5 });
          if (mode.includes('tight')) {
            await pool.query(
              `INSERT INTO model_usage(id,owner_id,cost_usd,created_at,details)
               VALUES($1,$2,0.999,now(),'{"preparation":true}')`,
              [randomUUID(), ownerId],
            );
          }
          const usages: Array<{ status?: ProviderUsageEvent['status'] }> = [];
          const curator = createPiMemoryCurator({
            provider: 'compatible',
            retry: false,
            resolve: async () =>
              makeAccess((maximumUsd, signal) =>
                mode === 'abort when reserve ignores signal'
                  ? ledger.reserve(maximumUsd)
                  : ledger.reserve(maximumUsd, signal),
              ),
          });
          const controller = new AbortController();
          const blocker = mode === 'dispatched 503' ? undefined : await admin.connect();
          const scope = randomUUID();
          let locked = false;
          try {
            if (blocker) {
              await blocker.query('BEGIN');
              await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
                `preparation-budget:${ownerId}`,
              ]);
              locked = true;
            }
            const run = ledger.withPreparation(scope, () =>
              curator.curate(
                { task: 'access', instructions: 'Synthetic check.', input: { ok: true } },
                controller.signal,
                (event) => usages.push(event),
              ),
            );
            if (blocker) {
              await waitForAdvisoryWaiter(blocker);
              controller.abort();
              await blocker.query('COMMIT');
              locked = false;
            }
            await assert.rejects(run);
          } finally {
            if (blocker) {
              if (locked) await blocker.query('ROLLBACK').catch(() => {});
              blocker.release();
            }
          }
          await ledger.flush();
          const fresh = await observer.query(
            'SELECT count(*)::int AS count FROM preparation_reservations WHERE owner_id=$1 AND id=$2',
            [ownerId, scope],
          );
          const declines = await observer.query(
            'SELECT count(*)::int AS count FROM preparation_declines WHERE owner_id=$1',
            [ownerId],
          );
          const limit = await createLedger({ pool: observer, ownerId }).preparationLimit();
          if (mode === 'dispatched 503') {
            assert.equal(fetchCalls, 1);
            assert.equal(httpRequests, 1);
            assert.equal(fresh.rows[0].count, 1);
            assert.ok(limit.reservedUsd > 0);
          } else {
            assert.equal(fetchCalls, 0);
            assert.equal(httpRequests, 0);
            assert.equal(usages[0]?.status, 'cancelled');
            assert.equal(fresh.rows[0].count, 0);
            assert.equal(limit.reservedUsd, 0);
            assert.equal(declines.rows[0].count, 0);
            if (!mode.includes('tight')) {
              assert.equal(limit.spentUsd, 0);
              await ledger.withPreparation(randomUUID(), async () => {
                const settle = await ledger.reserve(5);
                await settle(0);
              });
            } else {
              assert.equal(limit.reached, false);
            }
          }
        });
      }
    } finally {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await observer.end();
      await pool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await admin.end();
    }
  },
);
