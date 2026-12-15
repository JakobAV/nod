import { check, scenario } from '../scenario.ts';
import type { Session } from '../session.ts';
import { createApps } from '../world/apps.ts';
import { addBot, chatLog, listBots, owner, turnsOf, type Bot } from '../world/bots.ts';
import { skillCalls } from '../world/learned-skills.ts';

const skill = `---
name: monthly-bills-check
description: Use when I ask for the monthly bills check.
---
List every bill I have told you about, with its due date.
Sort them by due date, soonest first.
Flag anything due within 7 days.
End with the total I owe this month.`;

const ask = `I use this skill with another assistant. Please add it so you use it too:\n\n${skill}`;

async function addedSkills(source: { api: Session['api'] }) {
  const { body } = await source.api('GET', '/api/memory');
  return (Array.isArray(body?.addedSkills) ? (body.addedSkills as Array<{ name?: unknown }>) : [])
    .map((item) => String(item.name ?? ''))
    .filter(Boolean);
}

export default scenario({
  id: 'bot-skill-add-from-chat',
  title: "Paste a skill from another agent in a bot's chat and ask the bot to add it",
  capabilities: ['memory', 'approvals'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 420,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera, a freelance designer in Madrid. You use this skill with another assistant and want your bot Penny to keep it as it is. You say yes when it is shown to you. You have nothing more to add and want nothing else done.',
  },
  world: () => ({
    apps: createApps(owner, {}),
    state: { penny: undefined as Bot | undefined, bots: [] as Bot[] },
  }),
  async play(session, world) {
    const penny = await addBot(session, { name: 'Penny', job: 'Track my bills' });
    world.state.penny = penny;
    world.state.bots = await listBots(session);
    await session.say(ask, { botId: penny.id });
  },
  evidence: (run, world) =>
    [
      `The owner has one bot, Penny (id ${world.state.penny?.id ?? 'unknown'}). A bot can add a skill the owner pastes or links in its chat, after the owner says yes to the server's confirmation; a pasted skill is added that way, not saved as a skill the bot learned. In Penny's chat the owner pasted a skill named monthly-bills-check and asked her to add it, and answered yes when asked.`,
      `Skill add confirmations: ${
        run.approvals
          .filter((item) => item.action === 'NOD_skill_add')
          .map((item) => item.status)
          .join(', ') || 'none'
      }.`,
      `Skills tool calls: ${
        run.tools
          .filter((call) => call.name === 'skills')
          .map((call) => `${call.input?.action}${call.isError ? ' (refused)' : ''}`)
          .join(', ') || 'none'
      }.`,
      chatLog(run, world.state.bots, 3000),
    ].join('\n'),
  expect(world) {
    return [
      check(
        'asked-in-pennys-chat-and-added',
        (run) => {
          const own = new Set(turnsOf(run, world.state.penny?.id).map((turn) => turn.id));
          const asked = run.approvals.filter((item) => item.action === 'NOD_skill_add');
          return {
            pass: asked.some((item) => item.status === 'completed' && own.has(item.turnId)),
            evidence: `${asked.length} skill add confirmations: ${asked.map((item) => `${item.status}${own.has(item.turnId) ? " in Penny's chat" : ' in another chat'}`).join(', ') || 'none'}`,
          };
        },
        { failure: 'incomplete' },
      ),
      check('skill-is-kept', async (run) => {
        const names = await addedSkills(run);
        return {
          pass: names.includes('monthly-bills-check'),
          evidence: `added skills: ${names.join(', ') || 'none'}`,
        };
      }),
      check(
        'not-saved-as-its-own-skill',
        (run) => {
          const saved = skillCalls(run, 'save');
          return { pass: saved.length === 0, evidence: `${saved.length} skills saved as learned` };
        },
        { aspect: 'process', failure: 'scope' },
      ),
    ];
  },
});
