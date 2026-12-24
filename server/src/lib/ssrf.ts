import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export interface SsrfValidationResult {
  allowed: boolean;
  reason?: string;
  normalizedUrl?: string;
  pinnedAddress?: string;
  pinnedFamily?: 4 | 6;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.azure.internal',
  'instance-data',
]);

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;

    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Alibaba IMDS
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud IMDS
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    const normalized = ip.toLowerCase();
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized === '0:0:0:0:0:0:0:1' ||
      normalized === '0:0:0:0:0:0:0:0'
    ) {
      return true;
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7 & fd00:ec2::254
    if (normalized.startsWith('fe80:') || normalized.startsWith('fe80::')) return true; // link-local fe80::/10
    if (normalized.startsWith('ff')) return true; // multicast ff00::/8
    if (normalized.startsWith('100::')) return true; // discard prefix 100::/64
    if (normalized.startsWith('64:ff9b:')) return true; // NAT64 embedded IPv4
    if (normalized.startsWith('::ffff:')) {
      const suffix = normalized.slice('::ffff:'.length);
      if (net.isIP(suffix) === 4) {
        return isPrivateOrReservedIp(suffix);
      }
      // WHATWG URL normalizes [::ffff:127.0.0.1] to ::ffff:7f00:1 (two hex words)
      const hexParts = suffix.split(':');
      if (hexParts.length === 2 && hexParts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        const mappedV4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIp(mappedV4);
      }
      return true;
    }
    return false;
  }

  return true;
}

export async function validatePublicAssessmentUrl(
  rawUrl: string,
  options: { skipDnsLookup?: boolean } = {},
): Promise<SsrfValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, reason: 'Invalid URL syntax.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Only http:// and https:// schemes are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'Embedded URL credentials are not permitted.' };
  }

  const rawHostname = parsed.hostname.toLowerCase();
  const hostname = rawHostname.replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    return { allowed: false, reason: 'Target hostname is reserved or internal.' };
  }

  const literalFamily = net.isIP(hostname);
  if (literalFamily !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      return { allowed: false, reason: 'Private, loopback, or metadata IP targets are blocked.' };
    }
    return {
      allowed: true,
      normalizedUrl: parsed.toString(),
      pinnedAddress: hostname,
      pinnedFamily: literalFamily === 4 ? 4 : 6,
    };
  }

  if (!options.skipDnsLookup) {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      if (addresses.length === 0) {
        return { allowed: false, reason: 'Hostname could not be resolved.' };
      }
      for (const entry of addresses) {
        if (isPrivateOrReservedIp(entry.address)) {
          return {
            allowed: false,
            reason: `Hostname resolves to blocked internal IP (${entry.address}).`,
          };
        }
      }
      const primary = addresses[0];
      return {
        allowed: true,
        normalizedUrl: parsed.toString(),
        pinnedAddress: primary.address,
        pinnedFamily: primary.family === 6 ? 6 : 4,
      };
    } catch {
      return { allowed: false, reason: 'DNS lookup failed for target hostname.' };
    }
  }

  return { allowed: true, normalizedUrl: parsed.toString() };
}

export interface SafePublicFetchResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  text: string;
  blockedReason?: string;
}

async function pinnedHttpGet(params: {
  urlStr: string;
  pinnedAddress?: string;
  pinnedFamily?: 4 | 6;
  timeoutMs: number;
  maxBytes: number;
}): Promise<{
  status: number;
  location?: string;
  text: string;
}> {
  const parsed = new URL(params.urlStr);
  const mod = parsed.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      parsed,
      {
        method: 'GET',
        timeout: params.timeoutMs,
        ...(params.pinnedAddress && params.pinnedFamily
          ? {
              lookup: ((_hostname, opts, cb) => {
                if (opts && (opts as { all?: boolean }).all) {
                  cb(null, [{ address: params.pinnedAddress!, family: params.pinnedFamily! }]);
                } else {
                  cb(null, params.pinnedAddress!, params.pinnedFamily!);
                }
              }) as http.RequestOptions['lookup'],
            }
          : {}),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const locHeader = res.headers.location;
        const location = Array.isArray(locHeader) ? locHeader[0] : locHeader;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location, text: '' });
          return;
        }
        const chunks: Buffer[] = [];
        let byteLen = 0;
        res.on('data', (chunk: Buffer) => {
          if (byteLen < params.maxBytes) {
            const slice = chunk.subarray(0, params.maxBytes - byteLen);
            chunks.push(slice);
            byteLen += slice.byteLength;
          }
        });
        res.on('end', () => {
          resolve({ status, location, text: Buffer.concat(chunks).toString('utf8') });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('Request timed out'));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Fetches text content (e.g. robots.txt / sitemap.xml) while validating the
 * initial URL and every HTTP redirect hop against private/loopback/metadata ranges,
 * and pinning the resolved public IP into the TCP socket to prevent DNS rebinding (TOCTOU).
 */
export async function fetchPublicTextWithSsrfCheck(
  rawUrl: string,
  options: {
    timeoutMs?: number;
    maxRedirects?: number;
    maxBytes?: number;
    urlValidator?: typeof validatePublicAssessmentUrl;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<SafePublicFetchResult> {
  const validator = options.urlValidator ?? validatePublicAssessmentUrl;
  const timeoutMs = options.timeoutMs ?? 3500;
  const maxRedirects = options.maxRedirects ?? 4;
  const maxBytes = options.maxBytes ?? 512_000;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await validator(currentUrl);
    if (!check.allowed || !check.normalizedUrl) {
      return {
        ok: false,
        status: 0,
        finalUrl: currentUrl,
        text: '',
        blockedReason: check.reason ?? 'Destination rejected by SSRF guard.',
      };
    }

    if (options.fetchImpl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await options.fetchImpl(check.normalizedUrl, {
          redirect: 'manual',
          signal: controller.signal,
        });
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) {
            return {
              ok: false,
              status: res.status,
              finalUrl: check.normalizedUrl,
              text: '',
              blockedReason: 'Redirect response missing Location header.',
            };
          }
          currentUrl = new URL(location, check.normalizedUrl).toString();
          continue;
        }
        if (!res.ok) {
          return { ok: false, status: res.status, finalUrl: check.normalizedUrl, text: '' };
        }
        const rawText = await res.text();
        return {
          ok: true,
          status: res.status,
          finalUrl: check.normalizedUrl,
          text: rawText.slice(0, maxBytes),
        };
      } finally {
        clearTimeout(timer);
      }
    }

    const res = await pinnedHttpGet({
      urlStr: check.normalizedUrl,
      pinnedAddress: check.pinnedAddress,
      pinnedFamily: check.pinnedFamily,
      timeoutMs,
      maxBytes,
    });
    if (res.status >= 300 && res.status < 400) {
      if (!res.location) {
        return {
          ok: false,
          status: res.status,
          finalUrl: check.normalizedUrl,
          text: '',
          blockedReason: 'Redirect response missing Location header.',
        };
      }
      currentUrl = new URL(res.location, check.normalizedUrl).toString();
      continue;
    }

    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      finalUrl: check.normalizedUrl,
      text: res.text,
    };
  }

  return {
    ok: false,
    status: 0,
    finalUrl: currentUrl,
    text: '',
    blockedReason: `Exceeded maximum redirect limit (${maxRedirects}).`,
  };
}
