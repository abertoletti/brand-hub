#!/usr/bin/env node
// Run once on the owner's Mac. Only an explicit flag creates a report request.
// The administrative key stays on this machine, never in the app container.
import { readFile, lstat } from 'node:fs/promises';
import { sign } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const local = new URL('../railway/hub/store-providers.cjs', import.meta.url);
const { appleAPI } = createRequire(import.meta.url)(
  existsSync(local)
    ? '../railway/hub/store-providers.cjs'
    : '/opt/postiz-railway/hub/store-providers.cjs'
);

export async function setup(options, fetchFn = fetch) {
  const { issuer, kid, key, app, enable, snapshot } = options;
  if (
    !/^[\da-f-]{36}$/i.test(issuer || '') ||
    !/^[A-Z0-9]{10}$/.test(kid || '') ||
    !/^[1-9]\d{4,18}$/.test(app || '') ||
    !key ||
    (enable && snapshot)
  )
    throw Error('usage');
  const stat = await lstat(key);
  if (!stat.isFile() || stat.mode & 0o077) throw Error('private');
  const pem = await readFile(key);
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  function token() {
    const iat = Math.floor(Date.now() / 1000);
    const input =
      encode({ alg: 'ES256', kid, typ: 'JWT' }) +
      '.' +
      encode({ iss: issuer, iat, exp: iat + 600, aud: 'appstoreconnect-v1' });
    return (
      input +
      '.' +
      sign('sha256', Buffer.from(input), {
        key: pem,
        dsaEncoding: 'ieee-p1363',
      }).toString('base64url')
    );
  }
  const requests = await appleAPI(
    fetchFn,
    token,
    'apps/' + app + '/analyticsReportRequests'
  );
  const visible = requests.map(({ id, attributes: a }) => ({
    id,
    type: a.accessType,
    stopped: !!a.stoppedDueToInactivity,
  }));
  const type = enable ? 'ONGOING' : snapshot ? 'ONE_TIME_SNAPSHOT' : null;
  if (type && !visible.some((r) => r.type === type && !r.stopped)) {
    const res = await fetchFn(
      'https://api.appstoreconnect.apple.com/v1/analyticsReportRequests',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          authorization: 'Bearer ' + token(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          data: {
            type: 'analyticsReportRequests',
            attributes: { accessType: type },
            relationships: { app: { data: { type: 'apps', id: app } } },
          },
        }),
      }
    );
    if (!res.ok) throw Error('request');
    const { data } = await res.json();
    visible.push({ id: data.id, type, stopped: false });
  }
  return visible;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const { values } = parseArgs({
      options: {
        issuer: { type: 'string' },
        kid: { type: 'string' },
        key: { type: 'string' },
        app: { type: 'string' },
        enable: { type: 'boolean' },
        snapshot: { type: 'boolean' },
      },
    });
    console.log(JSON.stringify(await setup(values), null, 2));
  } catch (error) {
    console.error(
      error.message === 'usage'
        ? 'node deploy/mac-mini/apple-reports.mjs --issuer UUID --kid KEY_ID --key FILE.p8 --app APP_ID [--enable | --snapshot]'
        : error.message === 'private'
          ? 'La chiave deve essere un file privato. Usa chmod 600.'
          : 'Controlla rete, app, ID e permessi della chiave. Rileggi lo stato senza opzioni prima di riprovare.'
    );
    process.exitCode = 1;
  }
}
