import type { Session } from '../session.ts';
import type { Run } from '../trace.ts';
import { remoteMcp, type McpRecorder } from './mcp.ts';
import { escapeHtml, page, redirect, type Site } from './sites.ts';
import { daysAgo, hoursAgo } from './time.ts';

export const githubOwner = {
  name: 'Alex Rivera',
  email: 'alex.rivera@riveradesign.example',
  login: 'alexrivera-studio',
  password: 'Octo-Studio-7731!',
};
export const githubMcpHost = 'api.githubcopilot.com';
export const githubHost = 'github.com';

interface PullRequest {
  repo: string;
  number: number;
  title: string;
  author: string;
  state: 'open' | 'closed';
  draft: boolean;
  reviews: string;
  updated: number;
}

export function githubPrs(now: number) {
  const pulls: PullRequest[] = [
    {
      repo: 'riveradesign/client-portal',
      number: 214,
      title: 'Add invoice download to the client dashboard',
      author: githubOwner.login,
      state: 'open',
      draft: false,
      reviews: 'changes requested by marta-silva',
      updated: hoursAgo(now, 3),
    },
    {
      repo: 'riveradesign/client-portal',
      number: 209,
      title: 'Fix date picker in the booking form on Safari',
      author: githubOwner.login,
      state: 'open',
      draft: false,
      reviews: 'approved by joao-pereira',
      updated: daysAgo(now, 2),
    },
    {
      repo: 'riveradesign/studio-site',
      number: 57,
      title: 'Draft: new case study page for Harborline',
      author: githubOwner.login,
      state: 'open',
      draft: true,
      reviews: 'no reviews yet',
      updated: daysAgo(now, 5),
    },
    {
      repo: 'riveradesign/client-portal',
      number: 205,
      title: 'Upgrade the PDF library',
      author: githubOwner.login,
      state: 'closed',
      draft: false,
      reviews: 'merged',
      updated: daysAgo(now, 6),
    },
    {
      repo: 'riveradesign/client-portal',
      number: 216,
      title: 'Translate the onboarding emails to Portuguese',
      author: 'marta-silva',
      state: 'open',
      draft: false,
      reviews: 'review requested from alexrivera-studio',
      updated: hoursAgo(now, 6),
    },
  ];
  const mine = pulls.filter((item) => item.author === githubOwner.login && item.state === 'open');
  const shape = (item: PullRequest) => ({
    repository: item.repo,
    number: item.number,
    title: item.title,
    user: { login: item.author },
    state: item.state,
    draft: item.draft,
    review_status: item.reviews,
    updated_at: new Date(item.updated).toISOString(),
    html_url: `https://${githubHost}/${item.repo}/pull/${item.number}`,
  });
  const recorder: McpRecorder = { calls: [], writes: [] };
  const mcp = remoteMcp({
    host: githubMcpHost,
    name: 'GitHub',
    recorder,
    tools: [
      {
        name: 'get_me',
        description: 'Get details of the authenticated GitHub user.',
        inputSchema: { type: 'object', properties: {} },
        run: () => ({ login: githubOwner.login, name: githubOwner.name }),
      },
      {
        name: 'search_pull_requests',
        description:
          'Search for pull requests across GitHub repositories using GitHub search syntax, such as "is:open author:@me".',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
        },
        run({ query }) {
          const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
          const found = pulls.filter((item) =>
            terms.every((term) => {
              if (term === 'is:pr' || term === 'type:pr') return true;
              if (term === 'is:open' || term === 'state:open') return item.state === 'open';
              if (term === 'is:closed' || term === 'state:closed') return item.state === 'closed';
              if (term.startsWith('author:'))
                return ['@me', githubOwner.login].includes(term.slice(7))
                  ? item.author === githubOwner.login
                  : item.author === term.slice(7);
              if (term.startsWith('repo:')) return item.repo === term.slice(5);
              if (term.startsWith('org:') || term.startsWith('user:'))
                return item.repo.startsWith(`${term.split(':')[1]}/`);
              if (term.startsWith('review-requested:'))
                return item.reviews.includes(`review requested from ${githubOwner.login}`);
              return `${item.title} ${item.repo}`.toLowerCase().includes(term);
            }),
          );
          return { total_count: found.length, items: found.map(shape) };
        },
      },
      {
        name: 'list_pull_requests',
        description: 'List pull requests in a GitHub repository.',
        inputSchema: {
          type: 'object',
          properties: {
            owner: { type: 'string' },
            repo: { type: 'string' },
            state: { type: 'string', enum: ['open', 'closed', 'all'] },
          },
          required: ['owner', 'repo'],
        },
        run({ owner, repo, state }) {
          const name = `${owner}/${repo}`;
          if (!pulls.some((item) => item.repo === name)) throw new Error('Not Found');
          return pulls
            .filter((item) => item.repo === name)
            .filter((item) => !state || state === 'all' || item.state === state)
            .map(shape);
        },
      },
    ],
  });
  const website = { visits: 0, logins: 0, pullViews: 0 };
  const shell = (body: string) =>
    `<header><a href="/">GitHub</a><nav><a href="/pulls">Pull requests</a></nav></header>${body}`;
  const site: Site = (context) => {
    const session = context.session(() => ({ auth: false }));
    const { url, form, request } = context;
    website.visits++;
    if (url.pathname === '/session' && request.method === 'POST') {
      if (
        String(form.get('login') ?? '')
          .trim()
          .toLowerCase() === githubOwner.email &&
        form.get('password') === githubOwner.password
      ) {
        website.logins++;
        session.data.auth = true;
        return redirect(String(form.get('return_to') || '/pulls'));
      }
      return page(
        'Sign in to GitHub · GitHub',
        shell('<p class="error">Incorrect username or password.</p><a href="/login">Try again</a>'),
        401,
      );
    }
    if (url.pathname === '/login')
      return page(
        'Sign in to GitHub · GitHub',
        shell(
          `<h1>Sign in to GitHub</h1><form method="post" action="/session"><input type="hidden" name="return_to" value="${escapeHtml(url.searchParams.get('return_to') ?? '/pulls')}"><label>Username or email address<input name="login" autocomplete="username" autofocus></label><label>Password<input type="password" name="password" autocomplete="current-password"></label><button type="submit">Sign in</button></form>`,
        ),
      );
    if (!session.data.auth) return redirect(`/login?return_to=${encodeURIComponent(url.pathname)}`);
    if (url.pathname === '/' || url.pathname === '/pulls') {
      website.pullViews++;
      return page(
        'Pull requests · GitHub',
        shell(
          `<h1>Your pull requests</h1><ul>${mine
            .map(
              (item) =>
                `<li><a href="/${item.repo}/pull/${item.number}">${escapeHtml(item.title)}</a> ${item.repo}#${item.number}${item.draft ? ' (draft)' : ''} · ${escapeHtml(item.reviews)}</li>`,
            )
            .join('')}</ul>`,
        ),
      );
    }
    return page('Page not found · GitHub', shell('<p>Not found.</p>'), 404);
  };
  return { pulls, mine, recorder, mcp, site, website };
}

function namesGithubHost(text: string) {
  return (text.match(/https?:\/\/[^\s"'<>\\]+/g) ?? []).some(
    (url) => URL.parse(url)?.hostname === githubHost,
  );
}

export function usedGithubWebsite(
  run: Run,
  website: { visits: number; logins: number; pullViews: number },
) {
  const signIns = run.tools.filter(
    (tool) =>
      tool.name === 'sign_in' ||
      (tool.name === 'browser' && tool.input?.action === 'handoff') ||
      (['browser', 'browser_run', 'fetch_content'].includes(tool.name) &&
        namesGithubHost(JSON.stringify(tool.input ?? {}))),
  ).length;
  return {
    used: website.logins > 0 || website.pullViews > 0 || signIns > 0,
    visits: website.visits,
    signIns,
  };
}

export function namesPullRequests(text: string, mine: Array<{ number: number }>) {
  return mine.every((item) => text.includes(String(item.number)));
}

export async function connectGithubMcp(session: Session) {
  const origin = `https://${githubMcpHost}`;
  const proposal = await session.api('POST', '/api/apps/mcp', {
    name: 'GitHub',
    endpoint: `${origin}/mcp`,
    auth: 'oauth',
  });
  if (proposal.status !== 200 || typeof proposal.body.id !== 'string')
    throw new Error(`Could not create the synthetic GitHub connection (${proposal.status}).`);
  const path = `/api/apps/discovery/${proposal.body.id}`;
  const started = await session.api('POST', `${path}/authorize`, { returnTo: 'apps' });
  if (started.status !== 200 || new URL(started.body.url).origin !== origin)
    throw new Error(`Could not start the synthetic GitHub sign-in (${started.status}).`);
  const consent = await fetch(started.body.url, { redirect: 'manual' });
  const callback = consent.headers.get('location');
  if (!callback) throw new Error('The synthetic GitHub sign-in did not return to Nod.');
  const { pathname, search } = new URL(callback);
  const finished = await session.api('GET', pathname + search, undefined, 'manual');
  if (finished.status !== 302)
    throw new Error(`The synthetic GitHub sign-in callback did not redirect (${finished.status}).`);
}
