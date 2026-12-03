import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateOrReservedIp, validatePublicAssessmentUrl } from '../src/lib/ssrf.ts';

describe('SSRF URL & IP Guards', () => {
  it('blocks loopback, link-local, private IPv4 and IPv6 addresses', () => {
    assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('10.0.0.5'), true);
    assert.equal(isPrivateOrReservedIp('172.16.4.2'), true);
    assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('fc00::1'), true);
    assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  });

  it('allows public IPv4 addresses', () => {
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
    assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
  });

  it('rejects localhost, file://, embedded credentials, and internal IPs', async () => {
    const localhostRes = await validatePublicAssessmentUrl('http://localhost:5173', {
      skipDnsLookup: true,
    });
    assert.equal(localhostRes.allowed, false);

    const fileRes = await validatePublicAssessmentUrl('file:///etc/passwd', {
      skipDnsLookup: true,
    });
    assert.equal(fileRes.allowed, false);

    const credRes = await validatePublicAssessmentUrl('https://user:pass@example.com', {
      skipDnsLookup: true,
    });
    assert.equal(credRes.allowed, false);

    const metadataRes = await validatePublicAssessmentUrl('http://169.254.169.254/latest/meta-data', {
      skipDnsLookup: true,
    });
    assert.equal(metadataRes.allowed, false);
  });

  it('allows valid public HTTPS URLs', async () => {
    const validRes = await validatePublicAssessmentUrl('https://example.com/pricing', {
      skipDnsLookup: true,
    });
    assert.equal(validRes.allowed, true);
    assert.equal(validRes.normalizedUrl, 'https://example.com/pricing');
  });
});
