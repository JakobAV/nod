import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import type { RuntimeContext, RuntimeResult } from '../src/ports/agent.ts';
import type { AppState } from '../src/shared/contracts.ts';
import {
  initialStreamState,
  persistedStreams,
  streamReducer,
  streamsForChat,
  type StreamAction,
} from '../src/web/lib/streams.ts';
import { accessCookie, accessKey } from '../src/server/access.ts';

test(
  'web SSE excludes external-channel and background deltas, and a deleted bot leaves nothing in the chat after /clear',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_channel_stream_${suffix}`;
    const bossSchema = `test_channel_stream_boss_${suffix}`;
    const dataRoot = await mkdtemp(join(tmpdir(), 'nod-channel-stream-'));
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    process.env.NOD_DATA_ROOT = dataRoot;
    const db = await import('../src/server/db.ts');
    const thread = await import('../src/server/thread.ts');
    const { createApp } = await import('../src/server/app.ts');
    const { createPersonalService } = await import('../src/server/personal.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const { ownerId, port } = await import('../src/server/config.ts');
    const { events } = await import('../src/server/events.ts');
    const { createBots } = await import('../src/server/bots.ts');
    const contexts = new Map<string, RuntimeContext>();
    const releases = new Map<string, (value: RuntimeResult) => void>();
    const bots = createBots({ pool: db.pool, ownerId });
    const app = await createApp({ bots });
    bots.registerRoutes(app);
    const controller = new AbortController();
    const wire: Array<Record<string, unknown>> = [];
    const visible: string[] = [];
    let streamState = initialStreamState;
    let read: Promise<void> | undefined;
    const waitFor = async (condition: () => boolean | Promise<boolean>) => {
      for (let attempt = 0; attempt < 500; attempt++) {
        if (await condition()) return;
        await delay(10);
      }
      assert.fail('The synthetic stream did not reach its expected boundary.');
    };
    const headers = {
      host: `localhost:${port}`,
      cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
    };
    try {
      await db.initializeDatabase();
      await thread.initializeThreads();
      const personal = createPersonalService({
        pool: db.pool,
        ownerId: 'local-development',
        scheduler: thread.boss,
        enqueueTurn: thread.enqueueTurn,
        refresh() {},
      });
      await personal.initialize({ workers: false });
      await createTasks({ pool: db.pool, ownerId }).initialize();
      await thread.startThreadWorkers({
        browserStep: async () => 'run',
        async runTurn(context) {
          contexts.set(context.turnId, context);
          return new Promise<RuntimeResult>((resolve) => releases.set(context.turnId, resolve));
        },
        speech: {
          synthesize: async () => {
            throw new Error('Unused fixture');
          },
        },
        requestCredential: async () => {
          throw new Error('Unused fixture');
        },
        integration: async () => {
          throw new Error('Unused fixture');
        },
        manage: async () => {
          throw new Error('Unused fixture');
        },
      });
      const origin = await app.listen({ host: '127.0.0.1', port: 0 });
      const stateRevision = async () => {
        const result = await app.inject({ url: '/api/state', headers });
        assert.equal(result.statusCode, 200);
        return result.json().eventRevision;
      };
      const initial = await stateRevision();
      events.emit('event', { type: 'refresh' });
      const changed = await stateRevision();
      assert.ok(changed && changed !== initial);
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        get(`${origin}/api/events`, { headers, signal: controller.signal }, resolve).on(
          'error',
          reject,
        );
      });
      assert.equal(response.statusCode, 200);
      assert.match(response.headers['content-type'] ?? '', /text\/event-stream/);
      read = (async () => {
        const decoder = new TextDecoder();
        let pending = '';
        for await (const chunk of response) {
          pending += decoder.decode(chunk, { stream: true });
          let boundary;
          while ((boundary = pending.indexOf('\n\n')) >= 0) {
            const frame = pending.slice(0, boundary);
            pending = pending.slice(boundary + 2);
            if (!frame.startsWith('data: ')) continue;
            const event = JSON.parse(frame.slice(6)) as Record<string, unknown>;
            wire.push(event);
            if (event.type === 'delta') {
              streamState = streamReducer(streamState, event as StreamAction);
              visible.push(...Object.values(streamState.active).map((stream) => stream.text));
            }
          }
        }
      })().catch((error) => {
        if (!controller.signal.aborted) throw error;
      });
      await waitFor(() => wire.some((event) => event.type === 'refresh'));
      assert.equal(wire.find((event) => event.type === 'refresh')?.eventRevision, changed);
      events.emit('event', { type: 'activity', ownerId: 'another-owner', items: [] });
      assert.equal(await stateRevision(), changed);
      events.emit('event', { type: 'activity', ownerId, items: [] });
      assert.notEqual(await stateRevision(), changed);
      const modes = [
        { channel: 'telegram:account_one:sender_one', source: 'user', marker: 'telegram-one' },
        { channel: 'telegram:account_two:sender_two', source: 'user', marker: 'telegram-two' },
        { channel: 'whatsapp:account_one:sender_one', source: 'user', marker: 'whatsapp-one' },
        { channel: 'web', source: 'schedule', marker: 'web-reminder' },
        { channel: 'web', source: 'event', marker: 'web-event' },
        { channel: 'web', source: 'user', marker: 'web-reply' },
      ] as const;
      const ids = new Map<string, string>();
      const rejectedEvents = [
        { ownerId: 'another-owner', channel: 'web' },
        { ownerId: 'local-development', channel: 'web:another-conversation' },
        { ownerId: 'local-development', channel: 'telegram:another-conversation' },
        { channel: 'web' },
        { ownerId: 'local-development' },
      ].map((routing, index) => ({
        type: 'delta',
        threadId: randomUUID(),
        turnId: randomUUID(),
        text: `rejected-stream-${index}`,
        streamId: `rejected-stream-${index}`,
        ...routing,
      }));
      for (const mode of modes) {
        const id =
          mode.source === 'user'
            ? (
                await thread.submitUserMessage(`Synthetic ${mode.marker}`, [], {
                  channel: mode.channel,
                })
              ).turnId
            : await thread.enqueueTurn(`Synthetic ${mode.marker}`, {
                source: mode.source,
                channel: mode.channel,
              });
        ids.set(mode.marker, id);
        await waitFor(() => contexts.has(id));
        const context = contexts.get(id)!;
        if (mode.marker === 'web-reply')
          for (const event of rejectedEvents) events.emit('event', event as never);
        context.delta(mode.marker, `stream-${mode.marker}`);
        await context.reply(mode.marker, `stream-${mode.marker}`);
        context.delta('', `stream-${mode.marker}`, true);
        releases.get(id)!({ status: 'succeeded' });
        await waitFor(
          async () =>
            (await db.pool.query('SELECT status FROM turns WHERE id=$1', [id])).rows[0]?.status ===
            'succeeded',
        );
      }
      await waitFor(() =>
        wire.some((event) => event.streamId === 'stream-web-reply' && event.done),
      );
      const botId = randomUUID();
      await db.pool.query(
        `INSERT INTO bots(id,owner_id,name,job,avatar,model,uid) VALUES($1,'local-development','Alex','Helper','clay:a','{}',100001)`,
        [botId],
      );
      const botTurnId = (
        await thread.submitUserMessage('Synthetic bot prompt', [], { botId, channel: 'web' })
      ).turnId;
      await waitFor(() => contexts.has(botTurnId));
      const botContext = contexts.get(botTurnId)!;
      const botStreamId = randomUUID();
      botContext.delta('Bot-only reply', botStreamId);
      await waitFor(() => wire.some((event) => event.streamId === botStreamId));
      const botWire = wire.find((event) => event.streamId === botStreamId);
      assert.equal(botWire?.botId, botId);
      let botStreamState = streamReducer(initialStreamState, {
        type: 'delta',
        threadId: String(botWire?.threadId ?? ''),
        turnId: botTurnId,
        botId: typeof botWire?.botId === 'string' ? botWire.botId : null,
        streamId: botStreamId,
        text: 'Bot-only reply',
      });
      assert.deepEqual(streamsForChat(botStreamState.active, null), {});
      assert.deepEqual(streamsForChat(botStreamState.active, botId), {
        [botStreamId]: 'Bot-only reply',
      });
      await botContext.reply('Bot-only reply', botStreamId);
      releases.get(botTurnId)!({ status: 'succeeded' });
      await waitFor(
        async () =>
          (await db.pool.query('SELECT status FROM turns WHERE id=$1', [botTurnId])).rows[0]
            ?.status === 'succeeded',
      );
      botStreamState = streamReducer(botStreamState, {
        type: 'persisted',
        threadId: String(botWire?.threadId ?? ''),
        streamIds: [],
        discardedTurnIds: [],
        activeBotIds: [botId],
      });
      assert.deepEqual(streamsForChat(botStreamState.active, botId), {
        [botStreamId]: 'Bot-only reply',
      });
      const openedBotChat = streamReducer(botStreamState, {
        type: 'persisted',
        botId,
        streamIds: [botStreamId],
        discardedTurnIds: [botTurnId],
      });
      assert.deepEqual(streamsForChat(openedBotChat.active, null), {});
      assert.deepEqual(streamsForChat(openedBotChat.active, botId), {});
      const mainThreadId = String(botWire?.threadId ?? '');
      await db.pool.query(
        `INSERT INTO messages(id,owner_id,thread_id,role,text,speaker_bot_id) VALUES($1,$2,$3,'assistant','Delegated bot result',$4)`,
        [randomUUID(), ownerId, mainThreadId, botId],
      );
      const readState = async () => {
        const result = await app.inject({ url: '/api/state', headers });
        assert.equal(result.statusCode, 200);
        return result.json() as AppState;
      };
      const fromBot = (state: AppState) =>
        state.messages.filter(
          (message) => message.botId === botId || message.speakerBotId === botId,
        );
      const beforeClear = await readState();
      assert.equal(fromBot(beforeClear).length, 1);
      const lostStreamId = randomUUID();
      botStreamState = streamReducer(botStreamState, {
        type: 'delta',
        threadId: mainThreadId,
        turnId: ids.get('web-reply')!,
        botId: null,
        streamId: lostStreamId,
        text: 'Reply whose done event was lost',
      });
      botStreamState = streamReducer(botStreamState, persistedStreams(beforeClear));
      assert.deepEqual(streamsForChat(botStreamState.active, null), {
        [lostStreamId]: 'Reply whose done event was lost',
      });
      const deleted = await app.inject({ method: 'DELETE', url: `/api/bots/${botId}`, headers });
      assert.equal(deleted.statusCode, 200, deleted.body);
      const cleared = await app.inject({
        method: 'POST',
        url: '/api/messages',
        headers,
        payload: { threadId: mainThreadId, text: '/clear', clientMessageId: randomUUID() },
      });
      assert.equal(cleared.statusCode, 200, cleared.body);
      const liveTurnId = (
        await thread.submitUserMessage('Synthetic reply after clear', [], { channel: 'web' })
      ).turnId;
      const afterClear = await readState();
      assert.equal(typeof afterClear.chatClearedAt, 'string');
      assert.ok(!afterClear.bots?.some((bot) => bot.id === botId));
      assert.deepEqual(fromBot(afterClear), []);
      assert.ok(
        afterClear.turns.some(
          (turn) => turn.id === liveTurnId && ['queued', 'running'].includes(turn.status),
        ),
      );
      const liveStreamId = randomUUID();
      const unseenTurnId = randomUUID();
      const unseenStreamId = randomUUID();
      const mainDelta = (turnId: string, streamId: string, text: string) => {
        botStreamState = streamReducer(botStreamState, {
          type: 'delta',
          threadId: mainThreadId,
          turnId,
          botId: null,
          streamId,
          text,
        });
      };
      mainDelta(liveTurnId, liveStreamId, 'Live ');
      mainDelta(unseenTurnId, unseenStreamId, 'Unseen ');
      botStreamState = streamReducer(botStreamState, persistedStreams(afterClear));
      assert.deepEqual(
        Object.values(botStreamState.active).filter((stream) => stream.botId === botId),
        [],
      );
      mainDelta(liveTurnId, liveStreamId, 'reply');
      mainDelta(unseenTurnId, unseenStreamId, 'reply');
      assert.deepEqual(streamsForChat(botStreamState.active, null), {
        [liveStreamId]: 'Live reply',
        [unseenStreamId]: 'Unseen reply',
      });
    } finally {
      controller.abort();
      try {
        await read;
      } finally {
        for (const release of releases.values()) release({ status: 'succeeded' });
        await app.close();
        await thread.stopThreadWorkers();
        await db.pool.end();
        await admin.query(`DROP SCHEMA IF EXISTS ${bossSchema} CASCADE`);
        await admin.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin.end();
        await rm(dataRoot, { recursive: true, force: true });
      }
    }
  },
);
