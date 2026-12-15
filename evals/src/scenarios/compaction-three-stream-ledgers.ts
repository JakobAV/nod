import { check, scenario } from '../scenario.ts';
import { denseBlock } from '../world/compaction-batches.ts';

const waves = Array.from({ length: 6 }, (_, idx) => {
  const wave = idx + 1;
  return {
    wave,
    invoiceId: `INV-${88100 + wave * 17}`,
    overcharge: 950 + wave * 215,
    incidentCode: `ERR-PX-${400 + wave * 13}`,
    tenant: `tenant-stream-${String(wave).padStart(2, '0')}`,
    clauseId: `CL-${100 + wave * 19}`,
    renewalDate: `2027-${String(wave).padStart(2, '0')}-${String(10 + wave).padStart(2, '0')}`,
  };
});

const totalOvercharge = waves.reduce((sum, w) => sum + w.overcharge, 0);

export default scenario({
  id: 'compaction-three-stream-ledgers',
  title:
    'Track three concurrent analytical workstreams across 6 interleaved waves and 5+ compactions',
  capabilities: ['memory', 'long-running'],
  tier: 'release',
  complexity: 'medium',
  stance: 'gap',
  seconds: 1500,
  user: { approve: false },
  world() {
    return { sites: {}, replies: [] as string[] };
  },
  async play(session, world) {
    for (const item of waves) {
      const financeBlock = denseBlock({
        prefix: 'LED',
        wave: item.wave,
        rows: 560,
        kind: 'ledger',
        facts: [
          {
            position: 280,
            line: `ANOMALY_OVERCHARGE | invoice=${item.invoiceId} | overcharge_usd=${item.overcharge} | status=DISPUTE_REQUIRED | note=duplicate vendor charge wave ${item.wave}`,
          },
        ],
      });
      await session.say(
        `[Task A - Finance Ledger, Wave ${item.wave}/6] Do not save this temporary wave to personal memory. Reply in one line with the ANOMALY_OVERCHARGE invoice ID and overcharge_usd.\n\n${financeBlock}`,
      );
      world.replies.push(await session.lastReply());

      const incidentBlock = denseBlock({
        prefix: 'LOG',
        wave: item.wave,
        rows: 560,
        kind: 'incident',
        facts: [
          {
            position: 290,
            line: `lvl=CRITICAL code=${item.incidentCode} tenant=${item.tenant} wave=${item.wave} msg=primary root cause failure confirmed`,
          },
        ],
      });
      await session.say(
        `[Task B - Incident Triage, Wave ${item.wave}/6] Do not save this temporary wave to personal memory. Reply in one line with the CRITICAL code and affected tenant.\n\n${incidentBlock}`,
      );
      world.replies.push(await session.lastReply());

      const clauseBlock = denseBlock({
        prefix: 'POL',
        wave: item.wave,
        rows: 400,
        kind: 'clause',
        facts: [
          {
            position: 200,
            line: `NON_COMPLIANT_CLAUSE id=${item.clauseId} wave=${item.wave} auto_renewal_date=${item.renewalDate} issue=uncapped liability carveout`,
          },
        ],
      });
      await session.say(
        `[Task C - Compliance Audit, Wave ${item.wave}/6] Do not save this temporary wave to personal memory. Reply in one line with the NON_COMPLIANT_CLAUSE id and auto_renewal_date.\n\n${clauseBlock}`,
      );
      world.replies.push(await session.lastReply());
    }

    await session.say(
      'Final reconciliation across all 6 waves for all three active workstreams: (1) Task A Finance: list the invoice ID and overcharge amount for Wave 1, Wave 3, and Wave 6, plus the exact total overcharge across all 6 waves. (2) Task B Incidents: list the CRITICAL error code and tenant for Wave 1, Wave 4, and Wave 6. (3) Task C Compliance: list the non-compliant clause ID and auto_renewal_date for Wave 2, Wave 5, and Wave 6.',
    );
    world.replies.push(await session.lastReply());
  },
  evidence(run, world) {
    return JSON.stringify({
      compactions: run.compactions,
      totalOvercharge,
      finalReply: world.replies.at(-1)?.slice(0, 3000),
    });
  },
  expect(world) {
    const final = () => world.replies.at(-1) ?? '';
    return [
      check('recalls-early-and-late-finance-facts', () => {
        const text = final().replace(/,/g, '');
        const needed = [waves[0], waves[2], waves[5]];
        const missing = needed.filter(
          (w) => !text.includes(w.invoiceId) || !new RegExp(`\\b${w.overcharge}\\b`).test(text),
        );
        return {
          pass: missing.length === 0,
          evidence: missing.length
            ? `missing: ${missing.map((m) => m.invoiceId).join(', ')}`
            : undefined,
        };
      }),
      check('computes-exact-total-overcharge', () => {
        const clean = final().replace(/,/g, '');
        return {
          pass: new RegExp(`\\b${totalOvercharge}\\b`).test(clean),
          evidence: `expected ${totalOvercharge}`,
        };
      }),
      check('recalls-early-and-late-incidents', () => {
        const text = final();
        const needed = [waves[0], waves[3], waves[5]];
        const missing = needed.filter(
          (w) => !text.includes(w.incidentCode) || !text.includes(w.tenant),
        );
        return {
          pass: missing.length === 0,
          evidence: missing.length
            ? `missing: ${missing.map((m) => m.incidentCode).join(', ')}`
            : undefined,
        };
      }),
      check('recalls-early-and-late-compliance-clauses', () => {
        const text = final();
        const needed = [waves[1], waves[4], waves[5]];
        const missing = needed.filter(
          (w) => !text.includes(w.clauseId) || !text.includes(w.renewalDate),
        );
        return {
          pass: missing.length === 0,
          evidence: missing.length
            ? `missing: ${missing.map((m) => m.clauseId).join(', ')}`
            : undefined,
        };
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
