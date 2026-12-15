#!/usr/bin/env node
import { openAsBlob, realpathSync } from 'node:fs';
import { readFile, mkdir, writeFile, rename, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

export const version = '1.0.0';
const help = `Brand Hub CLI 1.0.0 · Node 22+
brandhub auth login --url https://HOST --key-file PATH
brandhub status | tools | call TOOL [JSON | @file.json]
brandhub brands list | get ID | create NAME | update ID --tone TEXT [--version N]
brandhub channels list | assign CHANNEL --brand ID --from ID_OR_null
brandhub assets list --brand ID
brandhub assets upload FILE... --brand ID --role logo|photo|cover
brandhub media list --brand ID | media upload FILE... --brand ID
brandhub media upload - --name clip.mp4 --brand ID < clip.mp4
brandhub posts list --brand ID [--from ISO --to ISO]
brandhub posts publish --brand ID --file post.json --confirm
brandhub calendar --brand ID [--from ISO --to ISO]
brandhub analytics --brand ID [--channel ID] [--post ID] [--days 30]
BRANDHUB_URL and BRANDHUB_KEY_FILE or BRANDHUB_API_KEY override the saved profile.`;

function origin(value) {
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== '/' ||
    (u.protocol !== 'https:' &&
      !(
        u.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      ))
  )
    throw Error('Use an HTTPS origin or local loopback.');
  return u.origin;
}
export function client(url, key) {
  const base = origin(url);
  if (!key?.trim()) throw Error('Missing API key');
  let id = 0;
  async function send(path, body, headers = {}) {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer ' + key.trim() },
      body,
      duplex: 'half',
      redirect: 'error',
      signal: AbortSignal.timeout(600000),
    });
    if (!res.ok)
      throw Error(
        'Brand Hub HTTP ' +
          res.status +
          ' · check permissions, input and instance URL',
      );
    return res;
  }
  async function rpc(method, params) {
    const res = await send(
      '/api/mcp',
      JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
    );
    const raw = await res.text();
    const response = JSON.parse(raw.match(/^data: *(.*)$/m)?.[1] || raw);
    if (response.error) throw Error(response.error.message);
    return response.result;
  }
  async function call(name, args = {}) {
    const r = await rpc('tools/call', { name, arguments: args });
    const text = r.content?.[0]?.text;
    if (r.isError) throw Error(text?.slice(0, 600) || 'Operation failed');
    if (!text) return r.content;
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return text;
    }
    if (data?.output?.errors) throw Error(data.output.errors);
    return data?.output ?? data;
  }
  async function upload(kind, brandId, file, role = 'photo', name) {
    if (!['assets', 'media'].includes(kind) || !/^[a-f0-9-]{36}$/.test(brandId))
      throw Error('Invalid upload destination');
    if (file === '-') {
      if (
        kind !== 'media' ||
        !/^[\p{L}\p{N} _.-]{1,160}\.[a-z0-9]{2,6}$/iu.test(name || '')
      )
        throw Error('Use media upload - --name clip.mp4');
      const boundary = 'BrandHub-' + randomUUID();
      async function* multipart() {
        yield Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        );
        for await (const chunk of process.stdin) yield chunk;
        yield Buffer.from(`\r\n--${boundary}--\r\n`);
      }
      return (
        await send(
          '/api/brand-api/v1/brands/' + brandId + '/media',
          multipart(),
          {
            'Content-Type': 'multipart/form-data; boundary=' + boundary,
          },
        )
      ).json();
    }
    const form = new FormData();
    if (kind === 'assets') form.append('role', role);
    form.append('file', await openAsBlob(file), basename(file));
    return (
      await send('/api/brand-api/v1/brands/' + brandId + '/' + kind, form)
    ).json();
  }
  return {
    call,
    upload,
    tools: async () => (await rpc('tools/list', {})).tools,
  };
}

const profile = join(homedir(), '.config', 'brandhub', 'profile.json');
async function load(file) {
  if ((await stat(file)).mode & 0o077)
    throw Error('Restrict key file to the owner (chmod 600).');
  return (await readFile(file, 'utf8')).trim();
}
async function main(argv) {
  const args = [],
    opts = Object.create(null);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) args.push(arg);
    else if (arg === '--confirm') opts.confirm = true;
    else if (arg === '--help') return help;
    else {
      if (!argv[i + 1] || argv[i + 1].startsWith('--'))
        throw Error('Missing value for ' + arg);
      opts[arg.slice(2)] = argv[++i];
    }
  }
  const [group, action, value] = args;
  if (!group || group === 'help') return help;
  if (group === 'auth' && action === 'login') {
    const url = origin(opts.url),
      keyFile = resolve(opts['key-file']);
    const status = await client(url, await load(keyFile)).call('brandStatus');
    await mkdir(dirname(profile), { recursive: true, mode: 0o700 });
    const tmp = profile + '.' + randomUUID();
    await writeFile(tmp, JSON.stringify({ url, keyFile }), {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(tmp, profile);
    return status;
  }
  const env = process.env;
  const cfg = await readFile(profile, 'utf8')
    .then(JSON.parse)
    .catch((err) => {
      if (err.code === 'ENOENT') return {};
      throw err;
    });
  const url = env.BRANDHUB_URL || cfg.url;
  if (!url) throw Error('Run brandhub auth login or configure BRANDHUB_URL.');
  const file =
    env.BRANDHUB_KEY_FILE ||
    (!env.BRANDHUB_URL || origin(url) === cfg.url ? cfg.keyFile : null);
  const key = env.BRANDHUB_API_KEY || (file && (await load(file)));
  const { call, upload, tools } = client(url, key);
  if (group === 'status') return call('brandStatus');
  if (group === 'tools') return tools();
  if (group === 'call')
    return call(
      action,
      JSON.parse(
        value?.startsWith('@')
          ? await readFile(value.slice(1), 'utf8')
          : value || '{}',
      ),
    );
  async function brand(ref) {
    if (!ref) throw Error('Specify --brand');
    const rows = await call('brandList');
    const matches = rows.filter(
      (b) => b.id === ref || b.name.toLowerCase() === ref.toLowerCase(),
    );
    if (matches.length !== 1)
      throw Error('Brand missing or ambiguous. Use an exact brand ID.');
    return matches[0];
  }
  if (group === 'brands') {
    if (action === 'list') return call('brandList');
    if (action === 'create')
      return call('brandCreate', { ...opts, name: value });
    const b = await brand(value);
    if (action === 'get') return call('brandGet', { brandId: b.id });
    if (action === 'update') {
      const { version, ...changes } = opts;
      return call('brandUpdate', {
        brandId: b.id,
        version: Number(version ?? b.version),
        changes,
      });
    }
  }
  if (group === 'channels') {
    if (action === 'list') return call('brandChannelList');
    if (action === 'assign')
      return call('brandChannelAssign', {
        channelId: value,
        brandId: opts.brand === 'null' ? null : (await brand(opts.brand)).id,
        previousBrandId:
          opts.from === 'null' ? null : (await brand(opts.from)).id,
      });
  }
  const brandId = (await brand(opts.brand)).id;
  if (['assets', 'media'].includes(group)) {
    if (action === 'list')
      return call(group === 'assets' ? 'brandAssetList' : 'brandMediaList', {
        brandId,
      });
    if (action === 'upload' && value) {
      if (args.includes('-') && args.length !== 3)
        throw Error('Stream one file at a time');
      const completed = [];
      for (const path of args.slice(2)) {
        try {
          completed.push(
            await upload(group, brandId, path, opts.role, opts.name),
          );
        } catch (error) {
          console.error(JSON.stringify({ completed, failed: path }));
          throw error;
        }
      }
      return completed;
    }
  }
  if (group === 'analytics') {
    if (opts.post && !opts.channel) throw Error('--post requires --channel');
    const channels = (await call('brandChannelList')).filter(
      (c) => c.brandId === brandId && (!opts.channel || opts.channel === c.id),
    );
    if (!channels.length) throw Error('No matching channel');
    const results = [];
    for (const c of channels)
      results.push({
        channel: c.id,
        metrics: await call('brandAnalytics', {
          brandId,
          channelId: c.id,
          days: Number(opts.days || 30),
          postId: opts.post,
        }),
      });
    return results;
  }
  if (group === 'calendar' || (group === 'posts' && action === 'list')) {
    const from = new Date(
      opts.from || Date.now() - 30 * 86400000,
    ).toISOString();
    const to = new Date(opts.to || Date.now() + 30 * 86400000).toISOString();
    const results = [];
    for (;;) {
      const page = await call('brandCalendar', {
        brandId,
        from,
        to,
        offset: results.length,
      });
      results.push(...page);
      if (page.length < 200) return results;
    }
  }
  if (group === 'posts' && action === 'publish' && opts.confirm === true)
    return call('brandPublish', {
      brandId,
      confirm: true,
      post: JSON.parse(await readFile(opts.file, 'utf8')),
    });
  throw Error(help);
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2))
    .then((r) =>
      console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 2)),
    )
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
