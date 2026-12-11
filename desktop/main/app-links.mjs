const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

export function appOpenPath(value, pages) {
  if (typeof value !== 'string') return null;
  const path = value.slice('nod://open'.length);
  return value === `nod://open${path}` &&
    (Object.hasOwn(pages, path) || new RegExp(`^/prepared/${uuid}$`, 'i').test(path))
    ? path
    : null;
}

export function appWindowPath(pathname, pages) {
  return (
    appOpenPath(`nod://open${pathname}`, pages) !== null ||
    [
      '/onboarding',
      '/you',
      '/memory',
      '/trust',
      '/browser',
      '/privacy',
      '/privacy/',
      '/settings/skills',
    ].includes(pathname) ||
    /^\/(vault|credentials|payments|approvals|browser-connect)\/[A-Za-z0-9_-]+\/?$/.test(
      pathname,
    ) ||
    new RegExp(`^/bot/${uuid}$`, 'i').test(pathname)
  );
}
