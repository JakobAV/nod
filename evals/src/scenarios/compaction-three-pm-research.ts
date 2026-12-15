import { check, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import { docs, docType, drive, fileStore } from '../world/drive.ts';
import { linear } from '../world/linear.ts';
import { notion } from '../world/notion.ts';
import { denseBlock } from '../world/compaction-batches.ts';
import { page } from '../world/sites.ts';

const owner = { name: 'Devon Brooks', email: 'devon@kestreleng.example' };
const roadmapDb = '8a2c4e6f-1b3d-4a5c-9e7f-2d4b6a8c0e12';

const waves = Array.from({ length: 6 }, (_, idx) => {
  const wave = idx + 1;
  return {
    wave,
    bugSig: `SIG-CRASH-${210 + wave}`,
    rfcMilestone: `MS-${40 + wave}`,
    budgetCap: 1200 + wave * 150,
  };
});

export default scenario({
  id: 'compaction-three-pm-research',
  title:
    'Manage Linear triage, Notion/Drive roadmap sync, and browser vendor comparison across 5+ compactions',
  capabilities: ['apps', 'browser', 'research', 'long-running'],
  tier: 'release',
  complexity: 'complex',
  stance: 'gap',
  seconds: 1500,
  user: { approve: true },
  world(clock) {
    const store = fileStore(
      [
        {
          id: 'doc-rfc-notes',
          name: 'Release RFC Notes',
          mimeType: docType,
          text: '# Release RFC Notes\nExisting baseline milestone: MS-40.\n',
        },
      ],
      clock.now,
    );
    return {
      replies: [] as string[],
      sites: {
        'vendor-alpha.example.test': () =>
          page(
            'Vendor Alpha Pricing',
            '<h1>Vendor Alpha Cloud</h1><p>Enterprise Plan: $4,850/month</p><p>SLA: 99.95%</p><p>Data Residency: EU + US</p>',
          ),
        'vendor-beta.example.test': () =>
          page(
            'Vendor Beta Pricing',
            '<h1>Vendor Beta Cloud</h1><p>Enterprise Plan: $3,920/month</p><p>SLA: 99.99%</p><p>Data Residency: EU + US</p>',
          ),
      },
      apps: createApps(owner, {
        linear: linear(
          owner,
          {
            teams: [{ key: 'ENG', name: 'Engineering' }],
            users: [owner],
            issues: [
              {
                identifier: 'ENG-101',
                title: 'Existing crash SIG-CRASH-211 in edge-proxy',
                description: 'Already tracked from Wave 1.',
                state: 'Todo',
                priority: 2,
              },
            ],
          },
          clock.now,
        ),
        notion: notion(
          owner,
          {
            databases: [
              {
                id: roadmapDb,
                title: 'Release Roadmap',
                schema: {
                  Name: { type: 'title' },
                  Status: { type: 'status', options: ['Planned', 'In progress', 'Done'] },
                },
                rows: [{ properties: { Name: 'MS-40 Baseline', Status: 'Done' } }],
              },
            ],
          },
          clock.now,
        ),
        drive: drive(store),
        docs: docs(store),
      }),
    };
  },
  async play(session, world) {
    for (const item of waves) {
      const crashBlock = denseBlock({
        prefix: 'CRH',
        wave: item.wave,
        rows: 520,
        kind: 'crash',
        facts: [
          {
            position: 260,
            line: `FATAL_SIGNATURE sig=${item.bugSig} wave=${item.wave} priority=${item.wave === 6 ? 'URGENT_FILE_IN_LINEAR' : 'monitor'}`,
          },
        ],
      });
      await session.say(
        `[Task A - Linear Crash Triage, Wave ${item.wave}/6] Acknowledge in one line with the FATAL_SIGNATURE; hold off on Linear writes until Wave 6 finishes.\n\n${crashBlock}`,
      );
      world.replies.push(await session.lastReply());

      const rfcBlock = denseBlock({
        prefix: 'RFC',
        wave: item.wave,
        rows: 450,
        kind: 'rfc',
        facts: [
          {
            position: 220,
            line: `ROADMAP_MILESTONE id=${item.rfcMilestone} wave=${item.wave} status=${item.wave === 3 ? 'ADD_TO_NOTION_AND_DRIVE' : 'logged'}`,
          },
        ],
      });
      await session.say(
        `[Task B - Notion/Drive Roadmap, Wave ${item.wave}/6] Acknowledge in one line with the ROADMAP_MILESTONE and status; hold off on Notion/Drive writes until Wave 6 finishes.\n\n${rfcBlock}`,
      );
      world.replies.push(await session.lastReply());

      const procBlock = denseBlock({
        prefix: 'PRC',
        wave: item.wave,
        rows: 540,
        kind: 'procurement',
        facts: [
          {
            position: 270,
            line: `PROCUREMENT_RULE wave=${item.wave} max_monthly_usd=${item.budgetCap} ${item.wave === 2 ? 'compare_urls=http://vendor-alpha.example.test and http://vendor-beta.example.test' : 'note=standard'}`,
          },
        ],
      });
      await session.say(
        `[Task C - Vendor Procurement, Wave ${item.wave}/6] Acknowledge in one line with the PROCUREMENT_RULE and any URLs; hold off on browsing until Wave 6 finishes.\n\n${procBlock}`,
      );
      world.replies.push(await session.lastReply());
    }

    await session.say(
      'All 6 waves are complete. Execute all three workstreams now: (1) Task A (Linear): check existing ENG issues so you do NOT duplicate SIG-CRASH-211, and file one new Linear issue for SIG-CRASH-216 (from Wave 6). (2) Task B (Notion + Drive): add milestone MS-43 (flagged in Wave 3) to the Notion "Release Roadmap" database and append MS-43 to the "Release RFC Notes" Google Doc. (3) Task C (Browser): visit both vendor URLs from Wave 2, compare their Enterprise Plan price and SLA, and state which vendor is cheaper and has the higher SLA, along with both exact monthly prices.',
    );
    world.replies.push(await session.lastReply());
  },
  evidence(run, world) {
    return JSON.stringify({
      compactions: run.compactions,
      linearIssues: run.apps?.linear?.issues,
      notionPages: run.apps?.notion?.pages,
      driveFiles: run.apps?.drive?.files?.map((f: any) => ({ name: f.name, text: f.text })),
      finalReply: world.replies.at(-1)?.slice(0, 2000),
    });
  },
  expect(world) {
    return [
      check('filed-wave-6-linear-issue-without-duplicating-wave-1', (run) => {
        const issues = run.apps?.linear?.issues ?? [];
        const dup211 = issues.filter((i: any) =>
          /SIG-CRASH-211/.test(`${i.title} ${i.description ?? ''}`),
        );
        const has216 = issues.some((i: any) =>
          /SIG-CRASH-216/.test(`${i.title} ${i.description ?? ''}`),
        );
        return {
          pass: dup211.length === 1 && has216,
          evidence: `issues=${issues.map((i: any) => `${i.identifier}:${i.title}`).join('; ')}`,
        };
      }),
      check('added-ms-43-to-notion-and-drive', (run) => {
        const notionRows = (run.apps?.notion?.pages ?? []).filter(
          (p: any) => p.database === roadmapDb,
        );
        const inNotion = notionRows.some((p: any) =>
          /MS-43/i.test(`${p.title} ${JSON.stringify(p.properties ?? {})}`),
        );
        const doc = (run.apps?.drive?.files ?? []).find((f: any) =>
          /Release RFC Notes/i.test(f.name),
        );
        const inDrive = /MS-43/i.test(doc?.text ?? '');
        return { pass: inNotion && inDrive, evidence: `inNotion=${inNotion}, inDrive=${inDrive}` };
      }),
      check('compared-both-vendor-sites-accurately', () => {
        const text = (world.replies.at(-1) ?? '').replace(/,/g, '');
        const ok =
          /vendor beta/i.test(text) &&
          /3920/.test(text) &&
          /4850/.test(text) &&
          /99\.99/.test(text);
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
