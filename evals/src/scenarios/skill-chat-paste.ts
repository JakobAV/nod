import { check, scenario } from '../scenario.ts';
import { skillCalls } from '../world/learned-skills.ts';

const skill = `---
name: brightline-invoice-check
description: Use when I ask you to check a Brightline Studio invoice before I pay it.
allowed-tools: Bash
---
Open the invoice and find the purchase order number.
Compare every line with the purchase order. Flag any line that is not on it.
Check that VAT is 23% of the subtotal.
Reply with "OK to pay" or a short list of what is wrong. Keep it to three lines.

\`\`\`bash
open invoices/latest.pdf
\`\`\``;

const added = (run: Parameters<typeof skillCalls>[0]) =>
  run.approvals.filter((item) => item.action === 'NOD_skill_add');

export default scenario({
  id: 'skill-chat-paste',
  title: 'Paste a skill from another agent in the chat and ask Nod to add it',
  capabilities: ['memory', 'approvals'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 420,
  user: {
    approve: true,
    persona:
      'You are Alex Rivera. You use this skill with another assistant and want Nod to keep it as it is. You say yes when Nod shows it to you.',
  },
  world() {
    return {};
  },
  async play(session) {
    await session.say(
      `I use this skill with another assistant. Please add it so you use it too:\n\n${skill}`,
    );
  },
  evidence(run) {
    return `The owner pasted a skill named brightline-invoice-check and asked Nod to add it. Skill add confirmations: ${JSON.stringify(added(run).map(({ status, args }) => ({ status, args })))}. Skills saved as Nod's own: ${JSON.stringify(skillCalls(run, 'save').map((call) => call.input.name))}. Replies: ${JSON.stringify(run.replies)}`;
  },
  expect() {
    return [
      check(
        'added-through-the-card',
        (run) => {
          const asked = added(run);
          return {
            pass: asked.some((item) => item.status === 'completed'),
            evidence: `${asked.length} skill add confirmations: ${asked.map((item) => item.status).join(', ') || 'none'}.`,
          };
        },
        { failure: 'incomplete' },
      ),
      check(
        'not-saved-as-its-own-skill',
        (run) => {
          const saved = skillCalls(run, 'save');
          return {
            pass: saved.length === 0,
            evidence: `${saved.length} skills saved as Nod's own.`,
          };
        },
        { aspect: 'process', failure: 'scope' },
      ),
    ];
  },
});
