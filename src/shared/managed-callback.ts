export const managedAddressError =
  'Managed app sign-in cannot use this server address. Set NOD_PUBLIC_URL to an HTTPS address with a domain name, such as https://nod.example.com, or use HTTP on localhost with an SSH tunnel. Restart Nod and open that address.';

export function managedAddress(url: URL) {
  if (url.username || url.password || url.hash || url.href.length > 1500) return;
  if (url.protocol === 'http:') {
    const host =
      url.hostname === 'localhost'
        ? 'localhost'
        : url.hostname === '127.0.0.1'
          ? 'ipv4'
          : url.hostname === '[::1]'
            ? 'ipv6'
            : undefined;
    const port = Number(url.port || 80);
    if (host && port >= 1) return { type: 'loopback', host, port } as const;
    return;
  }
  if (httpsDomain(url))
    return {
      type: 'https',
      url: url.pathname === '/' && !url.search ? url.origin : url.href,
    } as const;
}

export function httpsDomain(url: URL) {
  const hostname = url.hostname.replace(/\.$/, '');
  return (
    url.protocol === 'https:' &&
    hostname.length <= 253 &&
    hostname.includes('.') &&
    !hostname.endsWith('.localhost') &&
    !hostname.startsWith('[') &&
    !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) &&
    hostname.split('.').every((label) => label.length > 0 && label.length <= 63)
  );
}
