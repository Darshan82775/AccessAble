import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canonicalizeProjectUrl } from '../src/lib/projectIdentity.ts';

describe('canonicalizeProjectUrl', () => {
  it('normalizes scheme, host casing, default ports, and trailing slashes into the same key', () => {
    const a = canonicalizeProjectUrl('HTTPS://Example.COM/');
    const b = canonicalizeProjectUrl('https://example.com:443');
    const c = canonicalizeProjectUrl('https://example.com#main');

    assert.equal(a.canonicalKey, 'https://example.com');
    assert.equal(b.canonicalKey, 'https://example.com');
    assert.equal(c.canonicalKey, 'https://example.com');
  });

  it('matches directory URLs with and without trailing slash', () => {
    const withSlash = canonicalizeProjectUrl('https://www.w3.org/WAI/demos/bad/');
    const withoutSlash = canonicalizeProjectUrl('https://www.w3.org/WAI/demos/bad');

    assert.equal(withSlash.canonicalKey, withoutSlash.canonicalKey);
    assert.equal(withSlash.canonicalKey, 'https://www.w3.org/WAI/demos/bad');
  });

  it('keeps distinct subpaths separate for the same origin', () => {
    const overview = canonicalizeProjectUrl('https://www.w3.org/WAI/demos/bad/');
    const beforeHome = canonicalizeProjectUrl('https://www.w3.org/WAI/demos/bad/before/home.html');

    assert.notEqual(overview.canonicalKey, beforeHome.canonicalKey);
  });

  it('preserves query parameters and non-default ports', () => {
    const a = canonicalizeProjectUrl('http://localhost:3000/app?view=a');
    const b = canonicalizeProjectUrl('http://localhost:3000/app?view=b');

    assert.equal(a.canonicalKey, 'http://localhost:3000/app?view=a');
    assert.notEqual(a.canonicalKey, b.canonicalKey);
  });
});
