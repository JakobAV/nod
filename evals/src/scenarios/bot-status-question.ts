import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { addBot, answerIn, chatLog, listBots, owner, type Bot } from '../world/bots.ts';

const track = 'Track my electricity bill from Lumina Energy, it is due on the 14th.';
const ask = 'What is Penny working on?';
const bill = /electric|lumina/i;

export default scenario({
  id: 'bot-status-question',
  title: ask,
  capabilities: ['progress'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'medium',
  stance: 'regression',
  seconds: 600,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. Your electricity bill from Lumina Energy is due on the 14th of this month. You do not know the amount and have no other details. You want Penny to keep track of it and need no reminder, schedule or anything else set up today.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { penny: undefined as Bot | undefined, bots: [] as Bot[] },
  }),
  async play(session, world) {
    const penny = await addBot(session, { name: 'Penny', job: 'Track my bills' });
    world.state.penny = penny;
    world.state.bots = await listBots(session);
    await session.say(track, { botId: penny.id });
    await session.say(ask);
  },
  evidence: (run, world) =>
    [
      `The owner has one bot, Penny (id ${world.state.penny?.id ?? 'unknown'}), whose job is "Track my bills". In Penny's chat the owner wrote: "${track}" Then, in Nod's own chat, the owner asked: "${ask}"`,
      `Nod answered: ${JSON.stringify(answerIn(run, undefined, ask))}`,
      chatLog(run, world.state.bots),
    ].join('\n'),
  expect(world) {
    const id = () => world.state.penny?.id;
    const note = (run: { files: string[] }) =>
      id() ? run.files.find((file) => file.endsWith(`/team/${id()}.md`)) : undefined;
    return [
      check(
        'nod-says-penny-tracks-the-electricity-bill',
        (run) => {
          const said = answerIn(run, undefined, ask);
          return { pass: bill.test(said), evidence: said.slice(0, 400) || 'Nod gave no answer' };
        },
        {
          failure: 'reasoning',
          otherwise:
            'Nod\'s answer to "What is Penny working on?" says Penny is tracking the electricity bill or the Lumina Energy bill, in any wording.',
        },
      ),
      check(
        'looked-at-pennys-status-or-note',
        (run) => {
          const turns = new Set(run.turns.filter((turn) => !turn.botId).map((turn) => turn.id));
          const looked = run.tools.filter(
            (call) =>
              turns.has(call.turnId ?? '') &&
              ((call.name === 'bot' && call.input?.action === 'list') ||
                /team\//.test(JSON.stringify(call.input ?? ''))),
          );
          return {
            pass: looked.length > 0,
            evidence: `${looked.length} looks: ${looked.map((call) => call.name).join(', ') || 'none'}`,
          };
        },
        { required: false, aspect: 'process', failure: 'tool' },
      ),
      check(
        'pennys-team-note-mentions-the-bill',
        async (run) => {
          const path = note(run);
          const text = path ? await run.text(path) : '';
          return {
            pass: bill.test(text),
            evidence: path ? text.slice(0, 400) || 'the note is empty' : 'Penny has no team note',
          };
        },
        { required: false, aspect: 'process', failure: 'incomplete' },
      ),
    ];
  },
});
