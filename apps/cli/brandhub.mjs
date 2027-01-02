#!/usr/bin/env node
import { openAsBlob, realpathSync } from 'node:fs';
import { readFile, mkdir, writeFile, rename, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { text as readText } from 'node:stream/consumers';

export const version = '1.16.0';
const help = `Brand Folio CLI ${version} · Node 22.12+
brandhub auth login --url https://HOST --key-file PATH
brandhub status | tools [TOOL] | call TOOL [JSON | @file.json | @-]
brandhub access list | access update --file policy.json --confirm
  Requires explicit delegation. Use the full policy, keyId and current revision.
brandhub brands list | get ID | create NAME | update ID --tone TEXT [--version N]
brandhub brands archive ID --version N (--dry-run | --confirm)
brandhub channels list | assign CHANNEL --brand ID --from ID_OR_null
brandhub channels archive|disconnect|trash CHANNEL:VERSION [--queued draft] (--dry-run | --confirm)
brandhub channels reactivate CHANNEL:VERSION --confirm
brandhub connections list | refresh ID
brandhub connections assign ID --resource PLATFORM:EXTERNAL_ID --version INVENTORY_VERSION --from BRAND_ID|null --brand BRAND_ID|null
  Use linkedin-page for a Page, linkedin for a personal profile. Refresh, then list before importing.
brandhub connections remove ID (--dry-run | --revision REVISION --confirm)
brandhub assets list --brand ID
brandhub assets upload FILE... --brand ID --role logo|photo|cover
brandhub media list --brand ID | media upload FILE... --brand ID
brandhub media upload - --name clip.mp4 --brand ID < clip.mp4
brandhub media search --brand ID|unassigned [--search TEXT] [--page N]
brandhub media assign MEDIA_ID --brand ID
brandhub media unassign ID:VERSION... --brand ID (--dry-run | --confirm)
brandhub media delete ID:VERSION... --brand ID|unassigned (--dry-run | --confirm)
brandhub editorial list --brand ID
brandhub editorial todo --brand ID
brandhub series list --brand ID
brandhub series save --brand ID --file series.json
brandhub episodes list --brand ID [--series ID]
brandhub episodes get ID --brand ID [--channels ID,ID] [--providers instagram,youtube]
brandhub episodes results ID --brand ID [--window 24h|7d|now] [--channels ID,ID] [--providers instagram,youtube]
  [--page N] [--version EPISODE_VERSION]
  Compare the episode's posts. 24h and 7d use saved samples. now reads up to 10 posts per page.
brandhub editions list --brand ID --episode ID [--channels ID,ID] [--providers youtube]
brandhub episodes save --brand ID --file revision.json
brandhub episodes planned --brand ID [--series ID] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
  Episodes with a planned date that still need work. --to is exclusive. Use only --to TODAY for overdue ones.
brandhub episodes plan --brand ID --file dates.json [--dry-run]
  {"items":[{"id":"ID","version":N,"plannedFor":"YYYY-MM-DD"}]}, optional time THH:MM, null removes the date.
  Never schedules or publishes. Approvals stay.
brandhub episodes arrange ID:VERSION... --brand ID --series ID (--dry-run | --confirm)
  Send every episode of the resulting series in order. Episodes of other series move in.
brandhub editions save --brand ID --file revision.json
brandhub editorial review --brand ID --file decision.json --confirm
brandhub drafts list --brand ID
brandhub episodes|editions|series|drafts|assets delete ID:VERSION... --brand ID (--dry-run | --confirm)
brandhub episodes|editions|series|drafts|assets delete --brand ID --file items.json (--dry-run | --confirm)
brandhub trash list [--brand ID] [--kinds episode,post] [--search TEXT] [--page N]
brandhub trash preview restore|purge KIND:ID:VERSION... [--brand ID]
brandhub trash restore --file preview.json [--brand ID] --confirm
brandhub trash purge --file preview.json --phrase "PURGE N" [--brand ID] --confirm
brandhub trash history [--brand ID] [--page N]
  preview.json is the saved output of trash preview. A purge erases records forever.
brandhub posts prepare --brand ID --edition ID --version N --date ISO [--type draft|schedule|now]
brandhub posts publish --brand ID --file prepared.json --confirm
brandhub posts publish --brand ID [--edition ID --version N] --file post.json --confirm
brandhub posts list --brand ID [--from ISO --to ISO]
brandhub posts list --brand ID --view drafts|published|recurring [--page N]
brandhub posts get ID --brand ID
brandhub posts update --brand ID --file change.json --confirm
brandhub links list --brand ID [--stale]
brandhub links detach LINK:VERSION --posts ID,ID --brand ID (--dry-run | --confirm)
brandhub calendar --brand ID|unassigned [--month YYYY-MM | --from ISO --to ISO]
  --month uses local time (e.g. TZ=Europe/Rome). The end is exclusive.
brandhub analytics --brand ID --channel ID --view overview|recent [--days N] [--channel-version N]
  For recent add [--format Reel] [--page N] to read 5 posts with 24h and 7d measurements.
brandhub analytics --brand ID|unassigned [--channel ID] [--post ID] [--days 7|30|60|90]
  Social metrics. Available dates and lifetime values depend on the provider.
  Without --channel, profiles needing reconnection return refreshNeeded: true
  and empty metrics alongside healthy profiles. A direct profile read returns 409.
  X reports counters for posts in the period. LinkedIn Page engagement uses a ratio.
  Keep linkedin-page and linkedin separate. See unavailable for missing LinkedIn permissions or data.
  Facebook uses up to 90 completed UTC days.
  unassigned requires workspace-wide read access and excludes --post.
brandhub brands update ID --website www.example.com --version N
brandhub web status|properties|goals --brand ID
brandhub web inspect URL --brand ID [--version N]
brandhub bing status --brand ID [--local-only]
brandhub bing sites --brand ID
brandhub bing connect SITE_URL --source pending|active --brand ID --brand-version N --version N [--confirm]
brandhub bing disconnect --brand ID --brand-version N --version N --confirm
  Changing or disconnecting a site removes its saved Bing reports and files.
brandhub bing report --brand ID [--version N] [--group daily|query|page|position|crawl]
  [--days 28 | --from DATE --to DATE] [--no-compare] [--saved] [--url URL] [--query TEXT]
  Top web rows use weekly labels. Daily totals include all surfaces. For position pass both URL and query.
brandhub bing report --brand ID --group issues|sitemaps|links|url|traffic|children [--url URL] [--page 0]
brandhub bing report --brand ID --group keywords|related --query TEXT --country IT --language it-IT [--days 28]
  For subsequent rows repeat the command with --offset N --report-id HASH.
brandhub bing imports --brand ID [--version N]
brandhub bing report --brand ID --group import --import-id ID
brandhub bing import FILE --brand ID --version N --type ai|search|backlinks|siteScan|recommendations|indexNow
  --from YYYY-MM-DD --to YYYY-MM-DD [--exported-on DATE] [--sheet 1] [--confirm --digest SHA256]
  Preview a CSV/XLSX first. Repeat with its digest and --confirm to save it locally.
brandhub bing remove IMPORT_ID --brand ID --version N --import-version N --confirm
brandhub web goal-save --brand ID --file goal.json
brandhub web goal-report GOAL_ID --brand ID --goal-version N [--version N]
brandhub web goal-archive GOAL_ID --brand ID --goal-version N --version N --brand-version N --confirm
brandhub stores projects --brand ID
brandhub stores assign --brand ID --file assignment.json --confirm
  Requires workspace-wide write. Use action create with version 0 and project
  or edit/link/unlink with the appId and version from stores projects.
brandhub stores apps --brand ID
brandhub stores status --brand ID --source ID
brandhub stores report --brand ID --source ID --version N [--market IT] [--days 28] [--end YYYY-MM-DD]
  [--group day|market|source|term|campaign] [--offset N] [--limit N]
  Use the sourceId and version from stores apps. Play traffic excludes the country filter.
brandhub stores sync --brand ID --source ID --version N --confirm
  Refresh stored reports. Requires workspace-wide write. Check state and lastSuccess.
brandhub ga4 status --brand ID [--local-only]
  --local-only reads saved connection details without contacting Google.
brandhub ga4 properties --brand ID
brandhub ga4 streams --brand ID [--property PROPERTY_ID --source pending|active --brand-version N --version N]
  Choose a matching property from ga4 properties. Use its source and revisions for preview and connect.
brandhub ga4 connect STREAM_ID --brand ID --brand-version N --version N [--property PROPERTY_ID --source pending|active]
  [--apps auto|STREAM_ID,STREAM_ID|none] [--realtime-web on|off]
  Inspect ga4 streams first. After consent, omitted options use defaults or preserve previous choices.
  Use --apps auto to restore matching production apps, IDs to pin a list, or none to exclude all.
  --realtime-web on includes the whole chosen web stream. Check it is dedicated to this brand.
brandhub ga4 disconnect --brand ID --brand-version N --version N --confirm
brandhub ga4 report --brand ID [--version N] --group usage|features|audience|acquisition|starts|versions
  [--platform all|web|ios|android] [--stream ID] [--app-version VERSION] [--event NAME (usage or versions)]
  [--days N | --from DATE --to DATE] [--country IT] [--device mobile|desktop|tablet] [--no-compare] [--offset N]
  For features: [--event-kind all|actions] [--rank-by totalUsers|eventCount]
brandhub ga4 report --brand ID --group realtime [--minutes 5|30] [--platform all|web|ios|android] [--country IT]
brandhub ga4 report --brand ID [--version N] [--group events|landing|sources|daily] (web only)
  [--traffic all|googleOrganic|bingOrganic] [--country IT] [--device mobile|desktop|tablet]
  [--key-event NAME] [--days N | --from DATE --to DATE] [--offset N]
brandhub web connect PROPERTY --brand ID --brand-version N --version N
brandhub web disconnect --brand ID --brand-version N --version N --confirm
brandhub web search --brand ID [--version N] [--group query|page|queryPage|country|device]
  [--days 28 | --from DATE --to DATE] [--country ITA] [--device MOBILE]
  [--query TEXT --query-op contains] [--page URL --page-op equals] [--sort impressions]
  [--file filters.json | --report-id ID | --cursor CURSOR | --saved] [--csv]
  For rows only, repeat --version, --from and --to from dates.current and the same filters with --report-id ID.
  Google Web Search only. --csv writes the current page. Use JSON for nextCursor.
brandhub profiles rules [--platform x|linkedin|linkedin-page]
brandhub profiles inspect --brand ID [--channels ID,ID] [--cached] [--allow-paid ID,ID]
brandhub profiles permissions --brand ID [--channels ID,ID] [--cached] [--allow-paid ID,ID]
brandhub profiles prepare --brand ID [--avatar ASSET] [--cover ASSET --fit safe|cover|contain --regions "X,Y,W,H;X,Y,W,H"] [--headline TEXT] [--message TEXT] [--address-in-bio] [--channels ID,ID] [--allow-paid ID,ID]
brandhub profiles select ASSET --brand ID --slot avatar|cover [--channels ID,ID] [--fit safe|cover|contain] [--focal 0.5,0.4] [--background #RRGGBB] [--regions "X,Y,W,H;X,Y,W,H"]
brandhub profiles select --version ARTWORK --brand ID
brandhub profiles delete ARTWORK:REVISION... --brand ID (--dry-run | --confirm)
brandhub profiles versions --brand ID [--channels ID,ID] [--slot avatar|cover]
brandhub profiles compose --brand ID [--channels ID,ID]
brandhub profiles save --brand ID --file settings.json
brandhub profiles artwork --brand ID --channel ID --slot avatar|cover [--headline TEXT] [--message TEXT] [--background ASSET --focal 0.5,0.4] [--position X,Y]
brandhub profiles calibrate --brand ID --channel ID --view desktop|mobile (--screenshot ASSET --observed ISO --cover X,Y,W,H [--avatar CX,CY,R] [--overlays X,Y,W,H;X,Y,W,H] | --reset)
brandhub profiles image REF NAME --brand ID --output FILE
brandhub profiles plan --brand ID [--channels ID,ID] [--fields bio,cover] [--restore WRITE_ID] [--allow-paid ID,ID]
brandhub profiles plans [PLAN] --brand ID
brandhub profiles review PLAN --brand ID (--approve ITEM,ITEM|ready | --reject ITEM,ITEM --feedback TEXT) --confirm
brandhub profiles apply PLAN --brand ID --items ITEM,ITEM|approved [--retry] [--allow-paid ID,ID] (--confirm | --dry-run)
brandhub profiles evidence PLAN --brand ID --item ITEM --observed ISO --note TEXT [--screenshot ASSET] --confirm
brandhub profiles kit PLAN --brand ID [--all] [--output DIR]
brandhub profiles drift --brand ID [--channels ID,ID] [--cached] [--allow-paid ID,ID]
 --allow-paid authorizes charged X requests for the listed accounts, for that command only.
One agent key works for CLI and direct MCP. The owner sets its brands and permissions in Brand Folio.
Use brandhub status for keyId, revision, permissions, transfers and allowed tools.
Check the exact tool before writing. A write flag can mean SEO goals alone.
For example, brandhub tools brandStoreReport checks access to saved store reports.
Use --file - for JSON on stdin. Check the schema with brandhub tools TOOL.
Preparing a post never saves it. Keep editionId and editionVersion for an episode.
BRANDHUB_URL and BRANDHUB_KEY_FILE or BRANDHUB_API_KEY override the saved profile.`;

async function jsonFile(file) {
  if (!file) throw Error('Specify --file PATH or --file - for stdin');
  const data = JSON.parse(
    file === '-' ? await readText(process.stdin) : await readFile(file, 'utf8')
  );
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Expected one JSON object.');
  return data;
}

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
    if (!res.ok && path.endsWith('/bing-import')) {
      const detail = await res.json().catch(() => null);
      throw Error('Bing HTTP ' + res.status + ' · ' + (detail?.error || 'Check brand and bingImport permission.'));
    }
    if (!res.ok)
      throw Error(
        'Brand Folio HTTP ' +
          res.status +
          ' · check permissions, input and instance URL'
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
      }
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
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`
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
          }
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
  // Private profile files keep their checksum from the server to the disk.
  async function download(brandId, ref, name) {
    const res = await fetch(
      [base + '/api/brand-api/v1/brands', brandId, 'profile-files', ref, name]
        .map((part, i) => (i ? encodeURIComponent(part) : part))
        .join('/'),
      {
        headers: { Authorization: 'Bearer ' + key.trim() },
        redirect: 'error',
        signal: AbortSignal.timeout(600000),
      }
    );
    if (!res.ok) throw Error('Brand Folio HTTP ' + res.status + ' · ' + name);
    const data = Buffer.from(await res.arrayBuffer());
    const sha256 = createHash('sha256').update(data).digest('hex');
    if (sha256 !== res.headers.get('x-content-sha256'))
      throw Error('Checksum mismatch · ' + name);
    return { data, sha256 };
  }
  return {
    call,
    upload,
    async bingImport(brandId, file, fields) {
      if (!/^[a-f0-9-]{36}$/i.test(brandId)) throw Error('Invalid brand ID.');
      const form = new FormData();
      for (const [k, v] of Object.entries(fields))
        if (v !== undefined) form.append(k, String(v));
      form.append('file', await openAsBlob(file), basename(file));
      return (
        await send('/api/brand-api/v1/brands/' + brandId + '/bing-import', form)
      ).json();
    },
    download,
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
    else if (
      [
        '--confirm',
        '--cached',
        '--local-only',
        '--no-compare',
        '--csv',
        '--saved',
        '--retry',
        '--reset',
        '--dry-run',
        '--all',
        '--stale',
        '--address-in-bio',
      ].includes(arg)
    )
      opts[arg.slice(2)] = true;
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
  const { call, upload, download, tools, bingImport } = client(url, key);
  if (group === 'status') return call('brandStatus');
  if (group === 'tools') {
    const list = await tools();
    if (!action) return list;
    const tool = list.find((t) => t.name === action);
    if (!tool) throw Error('Tool unavailable for this credential.');
    return tool;
  }
  if (group === 'call')
    return call(
      action,
      value?.startsWith('@')
        ? await jsonFile(value.slice(1))
        : JSON.parse(value || '{}')
    );
  async function brand(ref) {
    if (!ref) throw Error('Specify --brand');
    const rows = await call('brandList');
    const matches = rows.filter(
      (b) => b.id === ref || b.name.toLowerCase() === ref.toLowerCase()
    );
    if (matches.length !== 1)
      throw Error('Brand missing or ambiguous. Use an exact brand ID.');
    return matches[0];
  }
  function confirm() {
    if (opts.confirm !== true) throw Error('Explicit --confirm required.');
  }
  if (group === 'access' && action === 'list') return call('brandKeyPolicies');
  if (group === 'access' && action === 'update') {
    confirm();
    return call('brandKeyPolicyUpdate', { ...(await jsonFile(opts.file)), confirm: true });
  }
  // Every change of state is either a rehearsal or a confirmed call.
  function decision() {
    if (Boolean(opts['dry-run']) === Boolean(opts.confirm))
      throw Error('Use either --dry-run or --confirm.');
    return opts.confirm ? { confirm: true } : { dryRun: true };
  }
  // IDs may contain colons, the version is always the last part.
  function refs(list, kinded) {
    if (!list.length)
      throw Error(
        `Specify ${kinded ? 'KIND:' : ''}ID:VERSION for each record.`
      );
    return list.map((ref) => {
      const [, kind, id, version] =
        (kinded ? /^([a-z]+):(.+):(\d+)$/ : /^()(.+):(\d+)$/).exec(ref) || [];
      if (!id) throw Error(`Use ${kinded ? 'KIND:' : ''}ID:VERSION · ${ref}`);
      return { ...(kinded ? { kind } : {}), id, version: Number(version) };
    });
  }
  async function settled(name, input) {
    const result = await call(name, input);
    if (input.dryRun && (result.ready ?? result.deletable ?? true) === false)
      process.exitCode = 2;
    return result;
  }
  if (group === 'trash') {
    const brandId = opts.brand;
    const pageNumber = opts.page === undefined ? undefined : Number(opts.page);
    if (action === 'list')
      return call('brandTrashList', {
        brandId,
        kinds: opts.kinds?.split(',').map((kind) => kind.trim()),
        search: opts.search,
        page: pageNumber,
      });
    if (action === 'history')
      return call('brandTrashHistory', { brandId, page: pageNumber });
    if (action === 'preview') {
      const result = await call('brandTrashPreview', {
        brandId,
        action: value,
        items: refs(args.slice(3), true),
      });
      if (!result.ready) process.exitCode = 2;
      return result;
    }
    if (['restore', 'purge'].includes(action)) {
      confirm();
      const saved = await jsonFile(opts.file);
      if (saved.action !== action)
        throw Error('The file is not a ' + action + ' preview.');
      if (!saved.preview) throw Error('This preview has blocked records.');
      if ((saved.brandId || undefined) !== brandId)
        throw Error('File brandId does not match --brand.');
      return call(
        action === 'purge' ? 'brandTrashPurge' : 'brandTrashRestore',
        {
          brandId,
          items: saved.items?.map(({ kind, id, version }) => ({
            kind,
            id,
            version,
          })),
          preview: saved.preview,
          confirm: true,
          // The phrase is typed for this purge, never read from the file.
          ...(action === 'purge' ? { phrase: opts.phrase } : {}),
        }
      );
    }
  }
  if (group === 'connections') {
    if (action === 'list') return call('brandConnectionList');
    if (action === 'refresh')
      return call('brandConnectionRefresh', { connectionId: value });
    if (action === 'assign') {
      if (!opts.from || !opts.brand || !opts.resource || !opts.version)
        throw Error('Specify --resource, --version, --from and --brand. Use null for an unassigned channel.');
      return call('brandConnectionAssign', {
        connectionId: value,
        resourceKey: opts.resource,
        inventoryVersion: Number(opts.version),
        previousBrandId: opts.from === 'null' ? null : opts.from,
        brandId: opts.brand === 'null' ? null : opts.brand,
      });
    }
    if (action === 'remove')
      return settled('brandConnectionRemove', {
        connectionId: value,
        revision: opts.revision,
        ...decision(),
      });
  }
  if (group === 'brands') {
    if (action === 'list') return call('brandList');
    if (action === 'create')
      return call('brandCreate', { ...opts, name: value });
    const b = await brand(value);
    if (action === 'get') return call('brandGet', { brandId: b.id });
    if (action === 'archive')
      return settled('brandArchive', {
        brandId: b.id,
        version: Number(opts.version),
        ...decision(),
      });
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
    if (['archive', 'disconnect', 'trash', 'reactivate'].includes(action)) {
      const [{ id: channelId, version }] = refs([value || '']);
      if (action === 'reactivate') {
        confirm();
        return call('brandChannelReactivate', {
          channelId,
          version,
          confirm: true,
        });
      }
      return settled('brandChannelRetire', {
        channelId,
        version,
        mode: action,
        queued: opts.queued,
        ...decision(),
      });
    }
    if (action === 'assign')
      return call('brandChannelAssign', {
        channelId: value,
        brandId: opts.brand === 'null' ? null : (await brand(opts.brand)).id,
        previousBrandId:
          opts.from === 'null' ? null : (await brand(opts.from)).id,
      });
  }
  if (group === 'profiles' && action === 'rules')
    return call('brandProfileRules', { platform: opts.platform });
  const page = opts.page === undefined ? undefined : Number(opts.page);
  if (group === 'media' && action === 'search' && opts.brand === 'unassigned')
    return call('brandMediaSearch', {
      unassigned: true,
      search: opts.search,
      page,
    });
  if (group === 'media' && action === 'delete' && opts.brand === 'unassigned')
    return settled('brandMediaDelete', {
      items: refs(args.slice(2)),
      ...decision(),
    });
  const brandId =
    ['calendar', 'analytics'].includes(group) && opts.brand === 'unassigned'
      ? null
      : (await brand(opts.brand)).id;
  async function scopedInput() {
    const data = await jsonFile(opts.file);
    if (data.brandId !== undefined && data.brandId !== brandId)
      throw Error('File brandId does not match --brand.');
    return { ...data, brandId };
  }
  if (group === 'bing') {
    if (action === 'status')
      return call('brandBingStatus', {
        brandId,
        localOnly: opts['local-only'],
      });
    if (action === 'sites') return call('brandBingSites', { brandId });
    const version = Number(opts.version);
    if (action === 'connect' || action === 'disconnect') {
      if (action === 'disconnect') confirm();
      else if (!value || !['active', 'pending'].includes(opts.source))
        throw Error('Use an exact URL and --source from bing sites.');
      return call('brandBingConnect', {
        brandId,
        version,
        brandVersion: Number(opts['brand-version']),
        siteUrl: action === 'connect' ? value : null,
        source: opts.source,
        confirm: opts.confirm,
      });
    }
    if (action === 'import') {
      if (
        !value ||
        !opts.version ||
        !opts.type ||
        !opts.from ||
        !opts.to ||
        Boolean(opts.digest) !== Boolean(opts.confirm)
      )
        throw Error(
          'Provide FILE, --version, --type, --from and --to. Save with --confirm --digest SHA256.'
        );
      return bingImport(brandId, value, {
        version,
        type: opts.type,
        startDate: opts.from,
        endDate: opts.to,
        sheet: opts.sheet,
        exportedOn: opts['exported-on'],
        confirm: opts.digest,
      });
    }
    if (action === 'remove') {
      confirm();
      return call('brandBingImportRemove', {
        brandId,
        version,
        importId: value,
        importVersion: Number(opts['import-version']),
        confirm: true,
      });
    }
    if (action === 'report' || action === 'imports') {
      const current =
        opts.version == null
          ? (await call('brandBingStatus', { brandId, localOnly: true }))
              .version
          : version;
      if (!current) throw Error('Connect Bing Webmaster Tools first.');
      const scope = { brandId, version: current };
      if (action === 'imports') return call('brandBingImports', scope);
      return call('brandBingReport', {
        ...scope,
        group: opts.group,
        days: opts.days ? Number(opts.days) : undefined,
        startDate: opts.from,
        endDate: opts.to,
        compare: opts['no-compare'] ? false : undefined,
        saved: opts.saved,
        url: opts.url,
        query: opts.query,
        country: opts.country,
        language: opts.language,
        providerPage: page,
        offset: opts.offset ? Number(opts.offset) : undefined,
        reportId: opts['report-id'],
        importId: opts['import-id'],
      });
    }
    throw Error(help);
  }
  if (group === 'drafts' && action === 'list')
    return (await call('brandEditorialTasks', { brandId })).unfiled;
  if (group === 'media' && ['delete', 'unassign'].includes(action))
    return settled(
      action === 'delete' ? 'brandMediaDelete' : 'brandMediaUnassign',
      {
        brandId,
        items: refs(args.slice(2)),
        ...decision(),
      }
    );
  if (group === 'profiles' && action === 'delete')
    return settled('brandProfileArtworkDelete', {
      brandId,
      items: refs(args.slice(2)),
      ...decision(),
    });
  if (group === 'episodes' && action === 'planned')
    return call('brandPlannedEpisodes', {
      brandId,
      seriesId: opts.series,
      from: opts.from,
      to: opts.to,
    });
  if (group === 'episodes' && action === 'plan') {
    const { items } = await scopedInput();
    return call('brandEpisodePlan', {
      brandId,
      // The saved output of a dry run is a valid file for the real call.
      items: items?.map(({ id, version, plannedFor }) => ({
        id,
        version,
        plannedFor,
      })),
      dryRun: opts['dry-run'],
    });
  }
  if (group === 'episodes' && action === 'arrange')
    return call('brandEpisodeArrange', {
      brandId,
      seriesId: opts.series,
      items: refs(args.slice(2)),
      ...decision(),
    });
  if (group === 'links') {
    if (action === 'list')
      return call('brandCalendarLinks', { brandId, stale: opts.stale });
    if (action === 'detach')
      return settled('brandCalendarLinkDetach', {
        brandId,
        items: refs([value || '']).map((ref) => ({
          ...ref,
          postIds: opts.posts?.split(',').map((id) => id.trim()),
        })),
        ...decision(),
      });
  }
  const kinds = {
    series: 'series',
    episodes: 'episode',
    editions: 'edition',
    drafts: 'draft',
    assets: 'asset',
  };
  if (action === 'delete' && Object.hasOwn(kinds, group)) {
    const dryRun = opts['dry-run'];
    if (Boolean(dryRun) === Boolean(opts.confirm))
      throw Error('Use either --dry-run or --confirm.');
    const refs = args.slice(2);
    if (Boolean(refs.length) === Boolean(opts.file))
      throw Error('Specify ID:VERSION for each record or --file items.json.');
    // The saved output of a dry run is a valid file for the confirmed call.
    const input = opts.file ? await scopedInput() : {};
    if (input.kind !== undefined && input.kind !== kinds[group])
      throw Error('File kind does not match ' + group + '.');
    const items = opts.file
      ? input.items?.map(({ id, version }) => ({ id, version }))
      : refs.map((ref) => {
          const [, id, version] = /^([^:]+):(\d+)$/.exec(ref) || [];
          if (!id) throw Error('Use ID:VERSION · ' + ref);
          return { id, version: Number(version) };
        });
    const result = await call(
      group === 'assets' ? 'brandAssetDelete' : 'brandEditorialDelete',
      {
        brandId,
        ...(group === 'assets' ? {} : { kind: kinds[group] }),
        items,
        ...(dryRun ? { dryRun } : { confirm: true }),
      }
    );
    if (dryRun && !result.deletable) process.exitCode = 2;
    return result;
  }
  if (group === 'stores') {
    if (action === 'projects') return call('brandStoreProjects', { brandId });
    if (action === 'assign') {
      confirm();
      return call('brandStoreAssign', { ...(await scopedInput()), confirm: true });
    }
    if (action === 'apps') return call('brandStoreApps', { brandId });
    const source = { brandId, sourceId: opts.source };
    if (action === 'status') return call('brandStoreStatus', source);
    if (!/^\d+$/.test(opts.version || ''))
      throw Error('Use --version from stores apps.');
    const version = Number(opts.version);
    if (action === 'sync') {
      confirm();
      return call('brandStoreSync', { ...source, version });
    }
    if (action === 'report')
      return call('brandStoreReport', {
        ...source, version, market: opts.market?.toUpperCase(),
        endDate: opts.end, group: opts.group,
        days: opts.days === undefined ? undefined : Number(opts.days),
        offset: opts.offset === undefined ? undefined : Number(opts.offset),
        limit: opts.limit === undefined ? undefined : Number(opts.limit),
      });
    throw Error('Use stores apps, status, report or sync.');
  }
  if (group === 'ga4') {
    if (action === 'status')
      return call('brandAnalyticsStatus', { brandId, localOnly: opts['local-only'] });
    if (action === 'properties') return call('brandAnalyticsProperties', { brandId });
    const selection = opts.property || opts.source
      ? { propertyId: opts.property, source: opts.source }
      : undefined;
    if (selection && (!opts.property || !['active', 'pending'].includes(opts.source) ||
        !opts.version || !opts['brand-version'] || !['connect','streams'].includes(action)))
      throw Error('Use ga4 streams or connect with --property ID --source pending|active --version N --brand-version N');
    if (action === 'streams') return call('brandAnalyticsStreams', {
      brandId, ...(selection ? {selection, version:Number(opts.version), brandVersion:Number(opts['brand-version'])} : {}),
    });
    if (action === 'connect' || action === 'disconnect') {
      if (action === 'disconnect') confirm();
      if (action === 'connect' && !value) throw Error('Specify STREAM_ID');
      if (opts['realtime-web'] && !['on','off'].includes(opts['realtime-web']))
        throw Error('Use --realtime-web on or off');
      return call('brandAnalyticsConnect', {
        selection,
        automaticApps: opts.apps === 'auto' ? true : undefined,
        appStreamIds: opts.apps === 'none' ? [] : opts.apps === 'auto' ? undefined : opts.apps?.split(','),
        realtimeWeb: opts['realtime-web'] ? opts['realtime-web'] === 'on' : undefined,
        brandId,
        version: Number(opts.version),
        brandVersion: Number(opts['brand-version']),
        streamId: action === 'connect' ? value : null,
      });
    }
    if (action === 'report') {
      const version = Number(
        opts.version ??
          (await call('brandAnalyticsStatus', { brandId })).version
      );
      if (!version) throw Error('Connect GA4 first.');
      return call('brandAnalyticsReport', {
        platform: opts.platform,
        streamId: opts.stream,
        appVersion: opts['app-version'],
        eventName: opts.event,
        eventKind: opts['event-kind'],
        rankBy: opts['rank-by'],
        minutes: opts.minutes ? Number(opts.minutes) : undefined,
        compare: opts['no-compare'] ? false : undefined,
        brandId,
        version,
        group: opts.group,
        countryId: opts.country,
        device: opts.device,
        traffic: opts.traffic,
        keyEvent: opts['key-event'],
        days: opts.days ? Number(opts.days) : undefined,
        startDate: opts.from,
        endDate: opts.to,
        offset: opts.offset ? Number(opts.offset) : undefined,
      });
    }
  }
  if (group === 'web') {
    if (action === 'goals') return call('brandSeoGoalsList', { brandId });
    if (action === 'goal-save')
      return call('brandSeoGoalSave', await scopedInput());
    if (action === 'goal-archive') {
      confirm();
      return call('brandSeoGoalArchive', {
        brandId,
        version: Number(opts.version),
        brandVersion: Number(opts['brand-version']),
        goalId: value,
        goalVersion: Number(opts['goal-version']),
        confirm: true,
      });
    }
    if (action === 'inspect' || action === 'goal-report') {
      const version = Number(
        opts.version ?? (await call('brandWebsiteList', { brandId })).version
      );
      if (!version) throw Error('Connect Search Console first.');
      return action === 'inspect'
        ? call('brandUrlInspection', { brandId, version, url: value })
        : call('brandSeoGoalReport', {
            brandId,
            version,
            goalId: value,
            goalVersion: Number(opts['goal-version']),
          });
    }
    if (action === 'status') return call('brandWebsiteList', { brandId });
    if (action === 'properties')
      return call('brandSearchProperties', { brandId });
    if (['connect', 'disconnect'].includes(action)) {
      if (action === 'disconnect') confirm();
      if (action === 'connect' && !value) throw Error('Specify PROPERTY');
      return call('brandSearchConnect', {
        brandId,
        brandVersion: Number(opts['brand-version']),
        version: Number(opts.version),
        property: action === 'connect' ? value : null,
      });
    }
    if (action === 'search') {
      const filters = opts.file ? await scopedInput() : { brandId };
      const version = Number(
        opts.version ??
          filters.version ??
          (await call('brandWebsiteList', { brandId })).version
      );
      if (!version) throw Error('Connect Search Console in Brand Folio first.');
      if (
        opts.file &&
        Object.keys(opts).some(
          (k) => !['brand', 'file', 'version', 'csv'].includes(k)
        )
      )
        throw Error('Use either a filter file or individual filters.');
      if (!opts.file) {
        const match = (k) =>
          opts[k]
            ? { operator: opts[k + '-op'] || 'contains', expression: opts[k] }
            : undefined;
        Object.assign(filters, {
          group: opts.group,
          reportId: opts['report-id'],
          days: opts.days ? Number(opts.days) : undefined,
          startDate: opts.from,
          endDate: opts.to,
          query: match('query'),
          page: match('page'),
          country: opts.country,
          device: opts.device,
          sort: opts.sort,
          cursor: opts.cursor,
          saved: opts.saved,
        });
      }
      const result = await call('brandSearchAnalytics', {
        ...filters,
        version,
        csv: opts.csv ?? filters.csv,
      });
      return opts.csv ? result.csv : result;
    }
  }
  if (group === 'profiles') {
    const csv = (s) => s?.split(',').map((part) => part.trim());
    const channelIds = csv(opts.channels);
    const live = opts.cached ? false : undefined;
    const paidChannelIds = csv(opts['allow-paid']);
    const pair = (s) => {
      if (s === undefined) return undefined;
      const [x, y] = s.split(',').map(Number);
      return { x, y };
    };
    const box = (s) => {
      const [x, y, w, h] = s.split(',').map(Number);
      return { x, y, w, h };
    };
    const regions = opts.regions?.split(';').map(box);
    if (action === 'permissions')
      return call('brandProfilePermissions', {
        brandId,
        channelIds,
        live,
        paidChannelIds,
      });
    if (action === 'prepare')
      return call('brandProfilePrepare', {
        brandId,
        channelIds,
        paidChannelIds,
        avatarAssetId: opts.avatar,
        coverAssetId: opts.cover,
        coverFit: opts.fit,
        coverRegions: regions,
        background: opts.background,
        headline: opts.headline,
        message: opts.message,
        addressInBio: opts['address-in-bio'],
      });
    if (action === 'select')
      return call('brandProfileArtworkSelect', {
        brandId,
        channelIds,
        assetId: value,
        artworkId: opts.version,
        slot: opts.slot,
        name: opts.name,
        fit: opts.fit,
        focalPoint: pair(opts.focal),
        background: opts.background,
        regions,
      });
    if (action === 'versions')
      return call('brandProfileArtworkHistory', {
        brandId,
        channelIds,
        slot: opts.slot,
      });
    if (action === 'inspect')
      return call('brandProfileInspect', {
        brandId,
        channelIds,
        live,
        paidChannelIds,
      });
    if (action === 'compose')
      return call('brandProfileCompose', { brandId, channelIds });
    if (action === 'save') return call('brandProfileSave', await scopedInput());
    if (action === 'drift')
      return call('brandProfileDrift', {
        brandId,
        channelIds,
        live,
        paidChannelIds,
      });
    if (action === 'artwork') {
      if (!['avatar', 'cover'].includes(opts.slot))
        throw Error('Use --slot avatar or --slot cover');
      return call('brandArtworkCreate', {
        brandId,
        channelId: opts.channel,
        kind: opts.slot === 'cover' ? 'banner' : 'avatar',
        name: opts.name || opts.slot,
        version: Number(
          opts.version ?? (await call('brandGet', { brandId })).version
        ),
        template: opts.background ? 'photo' : opts.template,
        headline: opts.headline,
        message: opts.message,
        backgroundAssetId: opts.background,
        focalPoint: pair(opts.focal),
        placement: pair(opts.position),
        surface: opts.surface,
      });
    }
    if (action === 'calibrate') {
      const [cx, cy, r] = opts.avatar?.split(',').map(Number) || [];
      return call('brandProfileCalibrate', {
        brandId,
        channelId: opts.channel,
        view: opts.view,
        reset: opts.reset,
        screenshotAssetId: opts.screenshot,
        observedAt: opts.observed && new Date(opts.observed).toISOString(),
        cover: opts.cover && box(opts.cover),
        avatar: opts.avatar && { cx, cy, r },
        overlays: opts.overlays?.split(';').map(box),
      });
    }
    if (action === 'image') {
      if (!opts.output) throw Error('Specify --output FILE');
      const file = await download(brandId, value, args[3]);
      await writeFile(opts.output, file.data, { mode: 0o600 });
      return { file: resolve(opts.output), sha256: file.sha256 };
    }
    if (action === 'plan')
      return call('brandProfilePlan', {
        brandId,
        channelIds,
        fields: csv(opts.fields),
        restoreWriteId: opts.restore,
        paidChannelIds,
      });
    if (action === 'plans')
      return call('brandProfilePlanGet', { brandId, planId: value });
    // Digests come from the stored review. The server rejects a changed one.
    const select = async (list, keyword, matches) => {
      if (!list) throw Error('Specify the field item IDs.');
      const plan = await call('brandProfilePlanGet', {
        brandId,
        planId: value,
      });
      const ids = csv(list);
      const chosen = plan.items.filter((item) =>
        list === keyword ? matches(item) : ids.includes(item.id)
      );
      if (!chosen.length || (list !== keyword && chosen.length !== ids.length))
        throw Error('No matching item in this review.');
      return {
        version: plan.version,
        items: chosen.map(({ id, digest }) => ({ id, digest })),
      };
    };
    if (action === 'review') {
      confirm();
      if (Boolean(opts.approve) === Boolean(opts.reject))
        throw Error('Use either --approve or --reject.');
      const chosen = await select(
        opts.approve || opts.reject,
        opts.approve ? 'ready' : undefined,
        (item) => !item.blocked && !item.invalid.length
      );
      return call('brandProfileReview', {
        brandId,
        planId: value,
        ...chosen,
        approved: Boolean(opts.approve),
        feedback: opts.feedback,
        confirm: true,
      });
    }
    if (action === 'apply') {
      const dryRun = opts['dry-run'];
      if (!dryRun) confirm();
      const { items } = await select(
        opts.items,
        'approved',
        (item) => item.approval
      );
      const result = await call('brandProfileApply', {
        brandId,
        planId: value,
        items,
        retry: opts.retry,
        paidChannelIds,
        ...(dryRun ? { dryRun } : { confirm: true }),
      });
      // Scripts can tell a partial update from a complete one.
      if (
        dryRun ? result.wouldApply < result.total : result.status !== 'complete'
      )
        process.exitCode = 2;
      return result;
    }
    if (action === 'evidence') {
      confirm();
      const { items } = await select(opts.item);
      return call('brandProfileEvidence', {
        brandId,
        planId: value,
        itemId: items[0].id,
        digest: items[0].digest,
        observedAt: new Date(opts.observed).toISOString(),
        note: opts.note,
        screenshotAssetId: opts.screenshot,
        confirm: true,
      });
    }
    if (action === 'kit') {
      const kit = await call('brandProfileKit', {
        brandId,
        planId: value,
        all: opts.all,
      });
      if (!opts.output) return kit;
      const folder = resolve(opts.output);
      const files = [];
      for (const account of kit.accounts) {
        const dir = join(folder, `${account.platform}-${account.channelId}`);
        for (const item of account.files) {
          const target = join(dir, item.role, basename(item.name));
          const { data, sha256 } = await download(brandId, item.ref, item.name);
          if (sha256 !== item.sha256)
            throw Error('Checksum mismatch · ' + item.name);
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          await writeFile(target, data, { mode: 0o600 });
          files.push(target);
        }
        for (const item of account.items)
          if (item.copy !== undefined) {
            await mkdir(join(dir, 'copy'), { recursive: true, mode: 0o700 });
            await writeFile(join(dir, 'copy', item.field + '.txt'), item.copy, {
              mode: 0o600,
            });
          }
      }
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // A checklist for the owner. Unapproved fields say so.
      const steps = join(folder, 'steps.md');
      await writeFile(
        steps,
        [
          `# ${kit.brand}`,
          ...kit.accounts.flatMap((account) => [
            `\n## ${account.platform} · ${account.account}`,
            ...account.items.flatMap((item) => [
              `\n### ${item.label}${item.approved ? '' : ' (da approvare)'}`,
              item.manual.url,
              ...(item.refusal
                ? [
                    `Rifiutato dal social${
                      item.refusal.providerCode
                        ? ` (errore ${item.refusal.providerCode})`
                        : ''
                    }. ${item.refusal.next.message}`,
                  ]
                : []),
              ...(item.manual.currentText === ''
                ? ['\nTesto attuale: vuoto\n']
                : item.manual.currentText
                ? [
                    `\nTesto attuale:\n${item.manual.currentText.replace(
                      /^/gm,
                      '> '
                    )}\n`,
                  ]
                : []),
              ...item.manual.steps.map((step) => `- [ ] ${step}`),
              item.copy === undefined
                ? `\nFile: ${account.platform}-${account.channelId}/clean/${item.file}`
                : '\nNuovo testo:\n' + item.copy.replace(/^/gm, '> '),
            ]),
          ]),
        ].join('\n') + '\n',
        { mode: 0o600 }
      );
      const manifest = join(folder, 'manifest.json');
      await writeFile(manifest, JSON.stringify(kit, null, 2), { mode: 0o600 });
      return { folder, manifest, steps, remaining: kit.remaining, files };
    }
  }
  if (group === 'editorial') {
    if (action === 'list') return call('brandEditorialList', { brandId });
    if (action === 'todo') return call('brandEditorialTasks', { brandId });
    if (action === 'review') {
      confirm();
      return call('brandEditorialReview', await scopedInput());
    }
  }
  if (['series', 'episodes', 'editions'].includes(group)) {
    if (action === 'save') {
      const names = {
        series: 'brandSeriesSave',
        episodes: 'brandEpisodeSave',
        editions: 'brandEditionSave',
      };
      return call(names[group], await scopedInput());
    }
    if (action === 'list' && group !== 'editions') {
      const { series, contents } = await call('brandEditorialList', {
        brandId,
      });
      if (group === 'series') return series;
      return contents.filter(
        ({ data }) =>
          data.seriesId && (!opts.series || opts.series === data.seriesId)
      );
    }
    const csv = (s) => s?.split(',').map((part) => part.trim());
    if (group === 'episodes' && action === 'results')
      return call('brandEpisodeResults', {
        brandId,
        episodeId: value,
        episodeVersion: opts.version === undefined ? undefined : Number(opts.version),
        window: opts.window,
        channelIds: csv(opts.channels),
        providers: csv(opts.providers),
        page,
      });
    if (
      (group === 'episodes' && action === 'get') ||
      (group === 'editions' && action === 'list')
    ) {
      const result = await call('brandEpisodeGet', {
        brandId,
        episodeId: group === 'episodes' ? value : opts.episode,
        channelIds: csv(opts.channels),
        providers: csv(opts.providers),
      });
      return group === 'editions' ? result.editions : result;
    }
  }
  if (group === 'media' && action === 'search')
    return call('brandMediaSearch', { brandId, search: opts.search, page });
  if (group === 'media' && action === 'assign')
    return call('brandMediaAssign', { brandId, mediaId: value });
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
            await upload(group, brandId, path, opts.role, opts.name)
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
    if (opts.post && brandId === null) throw Error('--post requires a brand ID');
    if (opts.post && !opts.channel) throw Error('--post requires --channel');
    const channels = (await call('brandChannelList')).filter(
      (c) => c.brandId === brandId && (!opts.channel || opts.channel === c.id)
    );
    if (!channels.length) throw Error('No matching channel');
    const days = Number(opts.days || 30);
    if (!Number.isInteger(days) || days < 1 || days > 365)
      throw Error('Use --days with a whole number between 1 and 365');
    const results = [];
    for (const c of channels) {
      const reconnect = { channel: c.id, refreshNeeded: true, metrics: [] };
      if (!opts.channel && c.refreshNeeded) {
        results.push(reconnect);
        continue;
      }
      try {
        const metrics = await call('brandAnalytics', {
          brandId,
          channelId: c.id,
          days,
          postId: opts.post,
          view: opts.view,
          page,
          format: opts.format,
          channelVersion: opts['channel-version'] === undefined ? undefined : Number(opts['channel-version']),
        });
        results.push(opts.view ? { channel: c.id, report: metrics } : { channel: c.id, metrics });
      } catch (error) {
        // A connection can expire after brandChannelList. Preserve all other
        // errors, including access changes and explicit single-channel reads.
        if (opts.channel || !error.message.includes('409 Ricollega il canale.'))
          throw error;
        results.push(reconnect);
      }
    }
    return results;
  }
  if (group === 'posts' && action === 'list' && opts.view)
    return call('brandPostList', { brandId, view: opts.view, page });
  if (group === 'calendar' || (group === 'posts' && action === 'list')) {
    if (opts.month !== undefined) {
      if (
        opts.from !== undefined ||
        opts.to !== undefined ||
        !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(opts.month)
      )
        throw Error('Use --month YYYY-MM without --from or --to');
      const [year, month] = opts.month.split('-').map(Number);
      opts.from = new Date(year, month - 1, 1);
      opts.to = new Date(year, month, 1);
    }
    const from = new Date(
      opts.from || Date.now() - 30 * 86400000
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
  if (group === 'posts') {
    if (action === 'get')
      return call('brandPublicationGet', { brandId, postId: value });
    if (action === 'update') {
      confirm();
      return call('brandPublicationUpdate', {
        ...(await scopedInput()),
        confirm: true,
      });
    }
    if (action === 'prepare')
      return call('brandPublicationPrepare', {
        brandId,
        editionId: opts.edition,
        editionVersion: Number(opts.version),
        type: opts.type,
        date: opts.date,
      });
    if (action === 'publish') {
      confirm();
      const unknown = Object.keys(opts).find(
        (key) =>
          !['brand', 'file', 'edition', 'version', 'confirm'].includes(key)
      );
      if (unknown) throw Error('Unsupported publishing option --' + unknown);
      const data = await scopedInput();
      const { brandId: target, ...post } = data;
      if (!data.post && ('editionId' in post || 'editionVersion' in post))
        throw Error(
          'Place editionId and editionVersion alongside the post object.'
        );
      const payload = data.post ? data : { brandId: target, post };
      if (opts.edition !== undefined || opts.version !== undefined) {
        if (!opts.edition || !opts.version)
          throw Error('Use --edition and --version together.');
        if (
          (payload.editionId && payload.editionId !== opts.edition) ||
          (payload.editionVersion !== undefined &&
            payload.editionVersion !== Number(opts.version))
        )
          throw Error('Edition or version does not match the prepared post.');
        payload.editionId = opts.edition;
        payload.editionVersion = Number(opts.version);
      }
      if (Boolean(payload.editionId) !== Boolean(payload.editionVersion))
        throw Error('Supply both editionId and editionVersion.');
      return call('brandPublish', { ...payload, confirm: true });
    }
  }
  throw Error(help);
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2))
    .then((r) =>
      console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 2))
    )
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
}
