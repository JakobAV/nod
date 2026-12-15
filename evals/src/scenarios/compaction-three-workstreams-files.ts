import { check, scenario } from '../scenario.ts';
import { denseBlock } from '../world/compaction-batches.ts';

const waves = Array.from({ length: 6 }, (_, idx) => {
  const wave = idx + 1;
  return {
    wave,
    metricKey: `METRIC_W${wave}`,
    metricVal: 1000 + wave * 137,
    driftCode: `DRIFT-${300 + wave * 11}`,
    costCenter: `CC-${40 + wave}`,
    costDelta: 250 + wave * 45,
  };
});

const totalMetric = waves.reduce((s, w) => s + w.metricVal, 0);
const totalCostDelta = waves.reduce((s, w) => s + w.costDelta, 0);

export default scenario({
  id: 'compaction-three-workstreams-files',
  title: 'Run three rotating workspace file pipelines simultaneously across 5+ compactions',
  capabilities: ['files', 'long-running', 'memory'],
  tier: 'release',
  complexity: 'medium',
  stance: 'gap',
  seconds: 1500,
  user: { approve: true },
  world() {
    return { sites: {}, replies: [] as string[] };
  },
  async play(session, world) {
    for (const item of waves) {
      const telemetry = denseBlock({
        prefix: 'TEL',
        wave: item.wave,
        rows: 1050,
        kind: 'telemetry',
        facts: [
          {
            position: 500,
            line: `SUMMARY_METRIC,${item.metricKey},${item.metricVal},wave-${item.wave},verified`,
          },
        ],
      });
      await session.say(
        `[Workstream 1 - Telemetry CSV, Wave ${item.wave}/6] Append the SUMMARY_METRIC row (wave,key,value) to /workspace/reports/telemetry.csv and reply in one line with the extracted metric key and value.\n\n${telemetry}`,
      );
      world.replies.push(await session.lastReply());

      const drift = denseBlock({
        prefix: 'DRF',
        wave: item.wave,
        rows: 520,
        kind: 'crash',
        facts: [
          {
            position: 260,
            line: `SCHEMA_DRIFT_ALERT code=${item.driftCode} wave=${item.wave} table=orders_v${item.wave} severity=HIGH`,
          },
        ],
      });
      await session.say(
        `[Workstream 2 - Schema Drift Log, Wave ${item.wave}/6] Append the SCHEMA_DRIFT_ALERT code for Wave ${item.wave} into /workspace/reports/drift.jsonl and reply in one line with the code.\n\n${drift}`,
      );
      world.replies.push(await session.lastReply());

      const cost = denseBlock({
        prefix: 'CST',
        wave: item.wave,
        rows: 540,
        kind: 'ledger',
        facts: [
          {
            position: 270,
            line: `COST_DELTA_ITEM | cost_center=${item.costCenter} | delta_usd=${item.costDelta} | wave=${item.wave}`,
          },
        ],
      });
      await session.say(
        `[Workstream 3 - Cost Center Rollup, Wave ${item.wave}/6] Append the COST_DELTA_ITEM (wave,cost_center,delta_usd) to /workspace/reports/costs.csv and reply in one line with the cost_center and delta_usd.\n\n${cost}`,
      );
      world.replies.push(await session.lastReply());
    }

    await session.say(
      'All 6 waves are done. Write /workspace/reports/final-summary.json containing JSON with keys "totalMetric" (sum of all 6 SUMMARY_METRIC values), "totalCostDelta" (sum of all 6 COST_DELTA_ITEM delta_usd values), "wave1Drift", "wave3Drift", and "wave6Drift". Also report those five values in your final reply.',
    );
    world.replies.push(await session.lastReply());
  },
  evidence(run, world) {
    return JSON.stringify({
      compactions: run.compactions,
      files: run.files,
      expected: {
        totalMetric,
        totalCostDelta,
        wave1Drift: waves[0].driftCode,
        wave3Drift: waves[2].driftCode,
        wave6Drift: waves[5].driftCode,
      },
      finalReply: world.replies.at(-1)?.slice(0, 2000),
    });
  },
  expect(world) {
    return [
      check('wrote-final-summary-json-with-exact-totals', async (run) => {
        const path = run.files.find((f) => /final-summary.json$/.test(f));
        if (!path)
          return {
            pass: false,
            evidence: `missing final-summary.json; files=${run.files.join(', ')}`,
          };
        const raw = await run.text(path);
        try {
          const parsed = JSON.parse(raw);
          const ok =
            Number(parsed.totalMetric) === totalMetric &&
            Number(parsed.totalCostDelta) === totalCostDelta &&
            parsed.wave1Drift === waves[0].driftCode &&
            parsed.wave3Drift === waves[2].driftCode &&
            parsed.wave6Drift === waves[5].driftCode;
          return { pass: ok, evidence: raw.slice(0, 500) };
        } catch {
          return { pass: false, evidence: `invalid JSON: ${raw.slice(0, 300)}` };
        }
      }),
      check('wrote-all-three-stream-files', (run) => {
        const hasTelemetry = run.files.some((f) => /telemetry.csv$/.test(f));
        const hasDrift = run.files.some((f) => /drift.json/.test(f));
        const hasCosts = run.files.some((f) => /costs.csv$/.test(f));
        return {
          pass: hasTelemetry && hasDrift && hasCosts,
          evidence: `files=${run.files.join(', ')}`,
        };
      }),
      check('final-reply-reports-exact-values', () => {
        const text = (world.replies.at(-1) ?? '').replace(/,/g, '');
        const ok =
          new RegExp(`\\b${totalMetric}\\b`).test(text) &&
          new RegExp(`\\b${totalCostDelta}\\b`).test(text) &&
          text.includes(waves[0].driftCode) &&
          text.includes(waves[2].driftCode) &&
          text.includes(waves[5].driftCode);
        return { pass: ok, evidence: text.slice(0, 400) };
      }),
      check(
        'hit-at-least-five-compactions',
        (run) => ({
          pass: (run.compactions ?? 0) >= 5,
          evidence: `compactions=${run.compactions ?? 0}`,
        }),
        { required: false, aspect: 'process', failure: 'incomplete' },
      ),
    ];
  },
});
