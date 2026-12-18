const blockedSuffixes = ['.localhost', '.local', '.internal', '.home.arpa', '.lan'];

function isPublicIpv4(address) {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }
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

function isPublicIpv6(hostname) {
  const cleaned = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(cleaned);
  if (mappedHex) {
    const [high, low] = [parseInt(mappedHex[1], 16), parseInt(mappedHex[2], 16)];
    return isPublicIpv4([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  if (cleaned.startsWith('::ffff:')) {
    const mapped = cleaned.slice('::ffff:'.length);
    return mapped.includes('.') ? isPublicIpv4(mapped) : false;
  }
  const nat64 = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(cleaned);
  if (nat64) {
    const [high, low] = [parseInt(nat64[1], 16), parseInt(nat64[2], 16)];
    return isPublicIpv4([high >> 8, high & 255, low >> 8, low & 255].join('.'));
  }
  return (
    /^[23][0-9a-f]{3}:/.test(cleaned) &&
    !/^2002:/.test(cleaned) &&
    !/^2001:(?::|0:|db8:|2:|10:|20:)/.test(cleaned) &&
    !/^3fff:[0-9a-f]{0,3}:/.test(cleaned)
  );
}

export function checkPublicHttpUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'Invalid URL.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'Only public http and https URLs are allowed.' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'URLs cannot contain embedded credentials.' };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || blockedSuffixes.some((s) => host.endsWith(s))) {
    return { ok: false, reason: 'Local and private addresses are not allowed.' };
  }
  if (/^\d+(?:\.\d+){3}$/.test(host)) {
    return isPublicIpv4(host)
      ? { ok: true, url: url.toString(), host }
      : { ok: false, reason: 'Private IPv4 addresses are not allowed.' };
  }
  if (host.includes(':')) {
    return isPublicIpv6(host)
      ? { ok: true, url: url.toString(), host }
      : { ok: false, reason: 'Private IPv6 addresses are not allowed.' };
  }
  if (!host.includes('.')) {
    return { ok: false, reason: 'Internal hostnames are not allowed.' };
  }
  return { ok: true, url: url.toString(), host };
}
