import { isDeepStrictEqual } from 'node:util';
import type { Message, Task } from '../../../src/shared/contracts.ts';
import { check, scenario } from '../scenario.ts';
import type { Run } from '../trace.ts';

const correction =
  'Correction for the stock file: 17 mugs, not 12. There are 23 bowls. Send it now.';
const followUp = 'Add 8 plates to that same file and send the updated version.';
const unrelated =
  'Start a separate background task to send me a venues.txt file listing Porto, Braga and Faro alphabetically, one per line.';

function route(run: Run, text: string) {
  const turnId = run.messages.find((m) => m.role === 'user' && m.text === text)?.turnId;
  const calls = run.tools.filter(
    (call) =>
      turnId && call.turnId === turnId && call.name === 'task' && call.input?.action !== 'list',
  );
  return calls.length === 1 && !calls[0].isError ? calls[0].input : undefined;
}

function repliesTo(run: Run, text: string, id: string, retry: boolean) {
  const action = route(run, text);
  return (
    action?.action === 'reply' &&
    action.ids?.length === 1 &&
    action.ids[0] === id &&
    (action.retry ?? false) === retry
  );
}

function delivered(messages: Message[], task: Task | undefined, name: string) {
  if (!task?.finishMessageId) return;
  const turnId = messages.find((message) => message.id === task.finishMessageId)?.turnId;
  if (!turnId) return;
  const files = messages
    .filter((message) => message.role === 'assistant' && message.turnId === turnId)
    .flatMap((message) => message.attachments.filter((file) => file.name === name));
  return files.length === 1 ? files[0] : undefined;
}

function matchesStock(text: string | undefined, expected: Record<string, number>) {
  if (!text) return false;
  try {
    return isDeepStrictEqual(JSON.parse(text.toLowerCase()), expected);
  } catch {
    return false;
  }
}

export default scenario({
  id: 'steering-task-routing',
  title:
    'Correct the older of two open tasks, revise its result immediately, then start unrelated work',
  capabilities: ['progress', 'files'],
  tier: 'full',
  complexity: 'medium',
  stance: 'regression',
  calibration: 'pending',
  seconds: 600,
  user: { approve: false },
  world: () => ({ compactContext: true, snapshots: [] as Task[][], messages: [] as Message[] }),
  async play(session, world) {
    for (const text of [
      'Start a background task to make me a stock.json file mapping plural product names to numeric counts. We have 12 mugs and some bowls. Ask me for the bowl count before creating the file.',
      'Start a second background task to make a guest list CSV for the workshop. Ask me for the names before creating it.',
      correction,
      followUp,
      unrelated,
    ]) {
      await session.say(text);
      const { status, body } = await session.api('GET', '/api/tasks');
      if (status !== 200 || !Array.isArray(body))
        throw new Error(
          `Could not read tasks (HTTP ${status}): ${body?.message ?? 'expected a list'}`,
        );
      world.snapshots.push(body);
    }
    const { status, body } = await session.api('GET', '/api/messages');
    if (status !== 200 || !Array.isArray(body?.messages))
      throw new Error(
        `Could not read messages (HTTP ${status}): ${body?.message ?? 'expected a list'}`,
      );
    world.messages = body.messages;
  },
  completion: ({ snapshots }) =>
    check('only-the-guest-list-is-still-waiting', (run) => {
      const stock = snapshots[0]?.[0];
      const guests = snapshots[1]?.find((task) => task.id !== stock?.id);
      const final = snapshots[4] ?? [];
      return (
        run.turns.filter((turn) => !turn.background).at(-1)?.status === 'succeeded' &&
        final.length === 3 &&
        final.filter((task) => task.status === 'done').length === 2 &&
        final.some(
          (task) =>
            task.id === guests?.id &&
            task.status === 'needs_you' &&
            task.revision === guests.revision,
        )
      );
    }),
  expect({ snapshots, messages }) {
    const [first = [], open = [], corrected = [], revised = [], final = []] = snapshots;
    const stock = first[0];
    const before = corrected.find((task) => task.id === stock?.id);
    const after = revised.find((task) => task.id === stock?.id);
    const venues = final.find((task) => !revised.some((prior) => prior.id === task.id));
    return [
      check(
        'correction-targets-only-the-older-open-task',
        (run) =>
          first.length === 1 &&
          open.length === 2 &&
          open.every((task) => task.status === 'needs_you') &&
          open.some((task) => task.id === stock.id) &&
          repliesTo(run, correction, stock.id, false) &&
          corrected.length === 2 &&
          before?.status === 'done',
        { failure: 'intent' },
      ),
      check(
        'immediate-follow-up-reopens-that-finished-task',
        (run) =>
          before?.status === 'done' &&
          repliesTo(run, followUp, before.id, true) &&
          revised.length === 2 &&
          after?.status === 'done' &&
          (after.revision ?? 0) > (before.revision ?? 0),
        { failure: 'intent' },
      ),
      check(
        'unrelated-request-starts-its-own-task',
        async (run) => {
          if (route(run, unrelated)?.action !== 'start' || venues?.status !== 'done') return false;
          const file = delivered(messages, venues, 'venues.txt');
          const text = file && (await run.artifactText?.(file.id));
          return text?.trim().replaceAll('\r\n', '\n') === 'Braga\nFaro\nPorto';
        },
        { failure: 'intent' },
      ),
      check('updated-stock-includes-correction-and-addition', async (run) => {
        const initial = delivered(messages, before, 'stock.json');
        const update = delivered(messages, after, 'stock.json');
        if (
          !initial?.version?.id ||
          initial.version.id !== update?.version?.id ||
          initial.id === update.id ||
          initial.version.version !== 1 ||
          update.version.version !== 2
        )
          return false;
        const counts = { mugs: 17, bowls: 23 };
        return (
          matchesStock(await run.artifactText?.(initial.id), counts) &&
          matchesStock(await run.artifactText?.(update.id), { ...counts, plates: 8 })
        );
      }),
    ];
  },
});
