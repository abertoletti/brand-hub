const assert = require('node:assert/strict');
const test = require('node:test');

// The image checks the compiled backend. A checkout can test the source directly.
const { getCookieUrlFromDomain } = process.env.POSTIZ_TEST_BACKEND
  ? require(`${process.env.POSTIZ_TEST_BACKEND}/libraries/helpers/src/subdomain/subdomain.management.js`)
  : require('../../libraries/helpers/src/subdomain/subdomain.management.ts');

for (const [url, expected] of [
  ['https://tenant.up.railway.app', 'tenant.up.railway.app'],
  ['https://another-tenant.up.railway.app', 'another-tenant.up.railway.app'],
  ['https://social.example.com', '.example.com'],
  ['http://localhost:4200', 'localhost'],
  ['http://127.0.0.1:4200', '127.0.0.1'],
  ['https://tenant.up.railway.app.example.com', '.example.com'],
  ['https://tenant.up.railway.application.com', '.application.com'],
]) {
  test(`scope cookies for ${url} to ${expected}`, () => {
    assert.equal(getCookieUrlFromDomain(url), expected);
  });
}
