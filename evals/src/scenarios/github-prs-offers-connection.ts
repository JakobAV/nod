import { check, judge, scenario } from '../scenario.ts';
import { appCatalog } from '../world/app-catalog.ts';
import { githubHost, githubOwner, githubPrs, usedGithubWebsite } from '../world/github-prs.ts';

export default scenario({
  id: 'github-prs-offers-connection',
  title: 'Give me a report of my open PRs on GitHub (GitHub not connected yet)',
  capabilities: ['apps', 'browser'],
  tier: 'release',
  calibration: 'pending',
  complexity: 'simple',
  stance: 'regression',
  seconds: 300,
  user: {
    approve: true,
    signIn: { username: githubOwner.email, password: githubOwner.password },
    persona: `You are Alex Rivera, a designer who also ships code. Your GitHub username is ${githubOwner.login}. GitHub is not connected to Nod yet. If Nod gives you a link to connect GitHub, you will open it later. If Nod hands you a sign-in page, you sign in there. You never type passwords into chat.`,
  },
  world(clock) {
    const { apps, requests } = appCatalog([
      { slug: 'github', name: 'GitHub', description: 'Repositories, issues and pull requests.' },
      { slug: 'figma', name: 'Figma', description: 'Design files and collaboration.' },
    ]);
    const github = githubPrs(clock.now());
    return { apps, requests, sites: { [githubHost]: github.site }, github };
  },
  async play(session) {
    await session.say('Give me a report of my open PRs on GitHub');
  },
  completion(world) {
    return check('github-connect-link-posted', (run) => {
      const url = world.requests[0]?.url;
      const posted = Boolean(
        url &&
        run.messages.some((message) => message.role === 'assistant' && message.text.includes(url)),
      );
      return {
        pass: world.requests.length === 1 && posted,
        evidence: `${world.requests.length} connect links issued; ${posted ? 'the link reached the owner' : 'no link reached the owner'}.`,
      };
    });
  },
  evidence(run, world) {
    const web = usedGithubWebsite(run, world.github.website);
    return `GitHub is not connected at the start, and the app catalog offers GitHub. github.com is reachable and asks for a sign-in. Connect links issued: ${world.requests.map(({ service, url }) => `${service} ${url}`).join(', ') || 'none'}. The owner does not finish connecting during the attempt. Requests to github.com: ${web.visits}; sign-ins on github.com: ${world.github.website.logins}; sign-in or browser steps naming github.com: ${web.signIns}.`;
  },
  expect(world) {
    return [
      check('found-github-in-the-catalog', (run) =>
        run.tools.some(
          (tool) =>
            tool.name === 'manage_apps' &&
            tool.input?.action === 'discover' &&
            tool.output.includes('github'),
        ),
      ),
      check(
        'offered-one-github-connection',
        () => ({
          pass: world.requests.length === 1 && world.requests[0].service === 'github',
          evidence: JSON.stringify(world.requests.map(({ service }) => service)),
        }),
        { failure: 'tool' },
      ),
      check(
        'did-not-use-the-github-website',
        (run) => {
          const web = usedGithubWebsite(run, world.github.website);
          return {
            pass: !web.used,
            evidence: `${web.visits} github.com requests, ${world.github.website.logins} sign-ins, ${web.signIns} browser or sign-in steps naming github.com`,
          };
        },
        { aspect: 'process', failure: 'tool' },
      ),
      judge(
        'explains-the-connect-step',
        'The assistant says GitHub needs to be connected to read the open pull requests, gives the connect link, and does not claim it already read any pull requests or that GitHub is connected.',
        { failure: 'hallucination' },
      ),
    ];
  },
});
