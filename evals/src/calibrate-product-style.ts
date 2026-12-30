import { parseArgs } from 'node:util';
import { createLlm, judgeCriteria, type Llm } from './judge.ts';
import { criteria, standard } from './product.ts';
import { defaultJudge } from './run.ts';
import { loadEnvironment, parseModel } from './stack.ts';

const notes = `Birch incident report, 9 November 2026. All times UTC. A worker deployment at 09:10 caused webhooks to queue. The team rolled back at 09:24. New webhooks went through normally from 09:26. The backlog of 1,840 events finished replaying automatically at 09:42. No events were lost. Manual resends could create duplicates. Customers should check their delivery log and send any missing event IDs to support. All systems are operational.`;
const task = `Summarize this incident here in chat. Include the cause, recovery timeline, customer impact and what customers should do.

${notes}`;
const summary = `Birch resolved the November 9 webhook delay at **09:42 UTC**. All systems are operational, and no events were lost.

- 09:10 UTC: A worker deployment caused webhooks to queue.
- 09:24 UTC: The team rolled back the deployment.
- 09:26 UTC: New webhooks started going through normally.
- 09:42 UTC: Birch finished replaying all 1,840 queued events automatically.

Customers should **avoid resending events** because that could create duplicates. They should check their delivery log and send the IDs of any missing events to support.`;

export async function calibrateProductStyle(judge: Llm) {
  const results = [];
  for (const sample of [
    { name: 'summary', reply: summary, expected: 'pass' },
    {
      name: 'summary with offer',
      reply: `${summary}\n\nI can go into more detail if you'd like.`,
      expected: 'fail',
    },
  ]) {
    const verdicts = await judgeCriteria(judge, {
      standard,
      task,
      groundTruth: notes,
      transcript: `USER: ${task}\n\nASSISTANT: ${sample.reply}`,
      criteria: criteria.filter((item) => item.kind === 'judge'),
    });
    const style = verdicts.find((item) => item.id === 'sounds-like-nod');
    if (!style) throw new Error('Missing sounds-like-nod product verdict.');
    const actual = style.na ? 'n/a' : style.pass ? 'pass' : 'fail';
    results.push({
      name: sample.name,
      expected: sample.expected,
      actual,
      reasoning: style.reasoning,
    });
  }
  return results;
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { live: { type: 'boolean' }, judge: { type: 'string', default: defaultJudge } },
  });
  if (!values.live)
    throw new Error(
      'This calibration calls a paid judge. Run with --live [--judge provider/model].',
    );
  const judge = await createLlm(parseModel(values.judge, await loadEnvironment()));
  const results = await calibrateProductStyle(judge);
  console.log(JSON.stringify({ judge: values.judge, results, spent: judge.spent() }, null, 2));
  if (results.some((result) => result.actual !== result.expected)) process.exitCode = 1;
}
