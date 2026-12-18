export function isPublicIpv4Address(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  )
    return false;
  const [a, b, c] = octets;
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

const blockedHostSuffixes = ['.localhost', '.local', '.internal', '.home.arpa', '.lan'];

function isPublicIpv6Address(hostname: string): boolean {
  const cleaned = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(cleaned);
  if (mappedHex) {
    const [high, low] = [parseInt(mappedHex[1], 16), parseInt(mappedHex[2], 16)];
    return isPublicIpv4Address([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  if (cleaned.startsWith('::ffff:')) {
    const mapped = cleaned.slice('::ffff:'.length);
    return mapped.includes('.') ? isPublicIpv4Address(mapped) : false;
  }
  const nat64 = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(cleaned);
  if (nat64) {
    const [high, low] = [parseInt(nat64[1], 16), parseInt(nat64[2], 16)];
    return isPublicIpv4Address([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  return (
    /^[23][0-9a-f]{3}:/.test(cleaned) &&
    !/^2002:/.test(cleaned) &&
    !/^2001:(?::|0:|db8:|2:|10:|20:)/.test(cleaned) &&
    !/^3fff:[0-9a-f]{0,3}:/.test(cleaned)
  );
}

export function isPublicHttpUrl(
  raw: string,
): { ok: true; url: URL; host: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Enter a valid http or https URL.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only public http and https websites are allowed.' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'Website addresses cannot contain embedded credentials.' };
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname) return { ok: false, reason: 'The URL has no host.' };
  if (hostname === 'localhost' || blockedHostSuffixes.some((suffix) => hostname.endsWith(suffix))) {
    return { ok: false, reason: 'Local and private network addresses are not allowed.' };
  }
  if (/^\d+(?:\.\d+){3}$/.test(hostname)) {
    if (!isPublicIpv4Address(hostname)) {
      return { ok: false, reason: 'Private or loopback IP addresses are not allowed.' };
    }
    return { ok: true, url, host: hostname };
  }
  if (hostname.includes(':')) {
    if (!isPublicIpv6Address(hostname)) {
      return { ok: false, reason: 'Private or loopback IPv6 addresses are not allowed.' };
    }
    return { ok: true, url, host: hostname };
  }
  if (!hostname.includes('.')) {
    return { ok: false, reason: 'Single-label internal hostnames are not allowed.' };
  }
  return { ok: true, url, host: hostname };
}
