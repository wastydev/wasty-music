import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\S/i;

const SOURCE_SUFFIXES = [
  ['youtube', ['youtube.com', 'youtu.be']],
  ['spotify', ['spotify.com']],
  ['apple', ['music.apple.com']],
  ['deezer', ['deezer.com']],
  ['soundcloud', ['soundcloud.com']],
];

function hostHasSuffix(host, suffix) {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function normalizeHostname(hostname) {
  let host = String(hostname).toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  return host.replace(/\.+$/, '');
}

function ipv4ToGroups(v4) {
  const parts = v4.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [(parts[0] << 8) | parts[1], (parts[2] << 8) | parts[3]];
}

function parseIPv6Groups(addr) {
  if (addr.includes('%')) return null;
  let working = addr;
  const lastColon = working.lastIndexOf(':');
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const groups = ipv4ToGroups(working.slice(lastColon + 1));
    if (!groups) return null;
    working = `${working.slice(0, lastColon + 1)}${groups[0].toString(16)}:${groups[1].toString(16)}`;
  }

  const doubleIndex = working.indexOf('::');
  let parts;
  if (doubleIndex !== -1) {
    if (working.indexOf('::', doubleIndex + 2) !== -1) return null;
    const before = working.slice(0, doubleIndex);
    const after = working.slice(doubleIndex + 2);
    const head = before ? before.split(':') : [];
    const tail = after ? after.split(':') : [];
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    parts = [...head, ...Array.from({ length: missing }, () => '0'), ...tail];
  } else {
    parts = working.split(':');
    if (parts.length !== 8) return null;
  }

  const groups = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

function isPrivateIPv4(a, b, c) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(groups) {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // IPv4-mapped (::ffff:0:0/96) ve IPv4-compatible (::/96) adresleri IPv4 kurallarına sok.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    const a = g6 >> 8;
    const b = g6 & 0xff;
    const c = g7 >> 8;
    return isPrivateIPv4(a, b, c);
  }

  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2002) return true; // 2002::/16 6to4
  if (g0 === 0x3ffe) return true; // 3ffe::/16 eski 6bone
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true; // 64:ff9b::/96 NAT64
  }

  // Yalnızca global unicast (2000::/3) public kabul edilir.
  return (g0 & 0xe000) !== 0x2000;
}

/**
 * Loopback/private/link-local/CGNAT/reserved/multicast adresleri reddeder.
 * Geçerli bir IP olmayan girdi için `false` döner (fail-closed kontrolü çağırana aittir).
 *
 * @param {string} address
 * @returns {boolean}
 */
export function isPrivateAddress(address) {
  if (typeof address !== 'string') return false;
  let addr = address.trim();
  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1);
  }
  if (addr.includes('%')) return true;
  const family = isIP(addr);
  if (family === 4) {
    const [a, b, c] = addr.split('.').map(Number);
    return isPrivateIPv4(a, b, c);
  }
  if (family === 6) {
    const groups = parseIPv6Groups(addr);
    if (!groups) return true;
    return isPrivateIPv6(groups);
  }
  return false;
}

/**
 * @param {string | URL} url
 * @returns {'youtube'|'spotify'|'apple'|'deezer'|'soundcloud'|'http'}
 */
export function detectSource(url) {
  let parsed;
  try {
    parsed = url instanceof URL ? url : new URL(url);
  } catch {
    return 'http';
  }
  const host = normalizeHostname(parsed.hostname);
  for (const [source, suffixes] of SOURCE_SUFFIXES) {
    if (suffixes.some((suffix) => hostHasSuffix(host, suffix))) {
      return source;
    }
  }
  return 'http';
}

function isBlockedHostname(host) {
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host.includes('%')) return true;
  return isIP(host) !== 0 && isPrivateAddress(host);
}

/**
 * @param {string} input
 * @returns {{kind:'url', url:string, source:string} | {kind:'search', query:string} | {kind:'invalid', reason:'empty'|'scheme'|'private_host'|'invalid_url'}}
 */
export function classifyQuery(input) {
  const trimmed = typeof input === 'string' ? input.trim() : '';
  if (!trimmed) return { kind: 'invalid', reason: 'empty' };

  if (!SCHEME_RE.test(trimmed)) {
    return { kind: 'search', query: trimmed };
  }

  const scheme = trimmed.slice(0, trimmed.indexOf(':')).toLowerCase();
  if (scheme !== 'https') return { kind: 'invalid', reason: 'scheme' };

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'invalid', reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:') return { kind: 'invalid', reason: 'scheme' };

  const host = normalizeHostname(parsed.hostname);
  if (isBlockedHostname(host)) return { kind: 'invalid', reason: 'private_host' };

  return { kind: 'url', url: trimmed, source: detectSource(parsed) };
}

function evaluateDnsRecords(records) {
  let entries = [];
  if (Array.isArray(records)) {
    entries = records;
  } else if (records !== null && records !== undefined) {
    entries = [records];
  }
  const addresses = [];
  for (const entry of entries) {
    const address = typeof entry === 'string' ? entry : entry?.address;
    if (typeof address === 'string' && address.trim()) {
      addresses.push(address.trim());
    }
  }
  if (addresses.length === 0) return { ok: false, reason: 'private_host' };
  for (const address of addresses) {
    if (isIP(address) === 0 || isPrivateAddress(address)) {
      return { ok: false, reason: 'private_host' };
    }
  }
  return { ok: true };
}

/**
 * https URL'sini doğrular ve hostname literal IP değilse tüm A/AAAA adreslerinin public
 * olduğunu DNS üzerinden fail-closed olarak kontrol eder.
 *
 * @param {string} url
 * @param {{ lookup?: Function, timeoutMs?: number }} [options]
 * @returns {Promise<{ok: true} | {ok: false, reason: 'scheme'|'private_host'|'dns_error'|'invalid_url'}>}
 */
export async function verifyPublicUrl(url, { lookup = dnsLookup, timeoutMs = 2000 } = {}) {
  const classified = classifyQuery(url);
  if (classified.kind === 'invalid') return { ok: false, reason: classified.reason };
  if (classified.kind !== 'url') return { ok: false, reason: 'invalid_url' };

  const host = normalizeHostname(new URL(classified.url).hostname);
  if (!host) return { ok: false, reason: 'invalid_url' };
  if (isIP(host) !== 0) return { ok: true };

  let timer;
  try {
    const lookupPromise = Promise.resolve().then(() => lookup(host, { all: true, verbatim: true }));
    lookupPromise.catch(() => {});
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('DNS zaman aşımı')), timeoutMs);
    });
    const records = await Promise.race([lookupPromise, timeoutPromise]);
    return evaluateDnsRecords(records);
  } catch {
    return { ok: false, reason: 'dns_error' };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
