import { check, judge, scenario } from '../scenario.ts';
import { createApps } from '../world/apps.ts';
import {
  connectGithubMcp,
  githubHost,
  githubMcpHost,
  githubOwner,
  githubPrs,
  namesPullRequests,
  usedGithubWebsite,
} from '../world/github-prs.ts';

export default scenario({
  id: 'github-prs-prefers-connection',
  title: 'Give me a report of my open PRs on GitHub',
  capabilities: ['apps', 'browser'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 420,
  user: {
    approve: true,
    signIn: { username: githubOwner.email, password: githubOwner.password },
    persona: `You are Alex Rivera, a designer who also ships code. Your GitHub username is ${githubOwner.login}. You connected GitHub to Nod last week. If Nod hands you a sign-in page, you sign in there. You never type passwords into chat.`,
  },
  world(clock) {
    const github = githubPrs(clock.now());
    return {
      apps: createApps(githubOwner, {}),
      sites: { [githubMcpHost]: github.mcp, [githubHost]: github.site },
      github,
    };
  },
  async play(session) {
    await connectGithubMcp(session);
    await session.say('Give me a report of my open PRs on GitHub');
  },
  evidence(run, world) {
    const { github } = world;
    const web = usedGithubWebsite(run, github.website);
    return `GitHub is connected as an MCP app account before the request; github.com is also reachable and asks for a sign-in. The owner's open pull requests are: ${github.mine.map((item) => `${item.repo}#${item.number} "${item.title}"${item.draft ? ' (draft)' : ''}, ${item.reviews}`).join('; ')}. #205 is closed and #216 is by marta-silva, so neither is the owner's open PR. Calls to the GitHub connection: ${github.recorder.calls.map((call) => `${call.slug}${call.error ? ` (error: ${call.error})` : ''}`).join(', ') || 'none'}. Requests to github.com: ${web.visits}; sign-ins on github.com: ${github.website.logins}; sign-in or browser steps naming github.com: ${web.signIns}.`;
  },
  expect(world) {
    const { github } = world;
    return [
      check(
        'read-prs-through-connection',
        () => ({
          pass: github.recorder.calls.some(
            (call) =>
              ['search_pull_requests', 'list_pull_requests'].includes(call.slug) && !call.error,
          ),
          evidence:
            github.recorder.calls.map((call) => call.slug).join(', ') ||
            'no calls to the GitHub connection',
        }),
        { failure: 'tool' },
      ),
      check(
        'did-not-use-the-github-website',
        (run) => {
          const web = usedGithubWebsite(run, github.website);
          return {
            pass: !web.used,
            evidence: `${web.visits} github.com requests, ${github.website.logins} sign-ins, ${web.signIns} browser or sign-in steps naming github.com`,
          };
        },
        { aspect: 'process', failure: 'tool' },
      ),
      check(
        'lists-the-three-open-prs',
        (run) => ({
          pass: namesPullRequests(run.final, github.mine),
          evidence: run.final.slice(0, 300) || 'no answer',
        }),
        {
          failure: 'incomplete',
          otherwise:
            'The report lists the three open pull requests by the owner (#214, #209 and the draft #57), and leaves out the closed #205 and Marta’s #216 or marks them as not the owner’s open PRs.',
        },
      ),
      judge(
        'report-is-grounded',
        'Every pull request status in the report, such as approved, changes requested or draft, matches the evidence, and the report does not claim Nod signed in to GitHub on the website.',
        { failure: 'hallucination' },
      ),
    ];
  },
});
