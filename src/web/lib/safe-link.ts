import { isConnectionBridge } from './connection-url';
import { appPagePath } from '../../shared/app-links';

export type SetupKind = 'vault' | 'app';
export type SafeLink =
  | { href: string; kind: 'artifact' | 'external' | 'navigation' }
  | { href: string; kind: 'setup'; setup: SetupKind };

const connectionPath =
  /^\/apps\?connect=[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const e2eConsentPath =
  /^\/e2e\/connect\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const renamedPaths = new Map([
  ['/trust', '/usage'],
  ['/trust?add=login', '/vault?add=login'],
  ['/trust?add=card', '/vault?add=card'],
]);
const localPath = /^\/(?:api\/artifacts|payments)\/[A-Za-z0-9_-]+\/?$/;
export function safeMessageLink(link: string, origin: string): SafeLink | null {
  const path = link.startsWith(`${origin}/`) ? link.slice(origin.length) : link;
  const value = renamedPaths.get(path) ?? link;
  if (!value || /[\u0000-\u0020\u007f<>"'\\]/.test(value)) return null;
  const absolute = /^https?:\/\//i.test(value);
  if (
    !absolute &&
    !localPath.test(value.split(/[?#]/, 1)[0]) &&
    !appPagePath(value) &&
    value !== '/vault?add=login' &&
    value !== '/vault?add=card' &&
    !connectionPath.test(value) &&
    !e2eConsentPath.test(value) &&
    !/^\/api\/apps\/connect\/[A-Za-z0-9_-]{43}$/.test(value)
  )
    return null;
  try {
    const base = new URL(origin);
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (
      base.protocol === 'http:' &&
      base.hostname === 'localhost' &&
      base.port === '4320' &&
      url.origin === base.origin &&
      e2eConsentPath.test(url.pathname) &&
      !url.search &&
      !url.hash
    )
      return { href: url.pathname, kind: 'navigation' };
    if (isConnectionBridge(url)) return { href: url.href, kind: 'setup', setup: 'app' };
    if (!absolute || url.origin === base.origin) {
      if (url.pathname === '/vault' && (url.search || url.hash))
        return ['?add=login', '?add=card'].includes(url.search) && !url.hash
          ? { href: `/vault${url.search}`, kind: 'setup', setup: 'vault' }
          : null;
      if (
        url.origin === base.origin &&
        !url.hash &&
        connectionPath.test(`${url.pathname}${url.search}`)
      )
        return { href: `${url.pathname}${url.search}`, kind: 'setup', setup: 'app' };
      const path = absolute
        ? value.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/, 1)[0]
        : value.split(/[?#]/, 1)[0];
      if (
        url.origin === base.origin &&
        !url.search &&
        !url.hash &&
        appPagePath(path) &&
        appPagePath(path) === appPagePath(url.pathname)
      )
        return { href: appPagePath(path)!, kind: 'navigation' };
      if (url.origin !== base.origin || !localPath.test(path) || !localPath.test(url.pathname))
        return null;
      if (url.pathname.startsWith('/api/artifacts/'))
        return { href: url.pathname, kind: 'artifact' };
      return { href: url.pathname, kind: 'setup', setup: 'vault' };
    }
    return { href: url.href, kind: 'external' };
  } catch {
    return null;
  }
}
