# Agents and API

Open **Agenti e API** in the sidebar or under Settings. Choose a client and copy the configuration. The URL comes from the current origin. A remote agent must have network access to that origin. There is no public relay.

## Credentials

Under **Chiavi e permessi**, a workspace administrator can issue a key, select its brands, and grant write and publish separately. The secret appears once. Store it in a password manager or a private file. The server persists a SHA-256 digest and records the last authentication time. Revocation applies to subsequent requests.

| Grant | Capabilities |
| --- | --- |
| Read | Inspect permitted brands, channels, assets, drafts, publishing media, calendar and metrics |
| Write | Edit identity and drafts, manage images, generate artwork and upload media |
| Write on all brands | Also create brands and move or unlink channels |
| Publish | Submit calendar drafts, schedule and publish on assigned channels via brandPublish with explicit confirmation |

All brands includes future brands. Read access includes content on channels assigned to each selected brand. Moving a channel changes the visibility of its history. A restricted agent cannot move channels. Review channel ownership before making a change.

Use `Authorization: Bearer <key>` at `/api/mcp`. The connection test reads the available tool list. With a dedicated key the server only exposes permitted tools. Standard workspace API keys and OAuth retain full workspace access, including existing publishing tools. Avoid giving those credentials to a restricted agent.

For OAuth clients supporting dynamic registration, use `/mcp-oauth-dynamic`. Discovery is at `/.well-known/oauth-protected-resource/mcp-oauth-dynamic` and `/.well-known/oauth-authorization-server/mcp-oauth-dynamic`. Complete consent in your browser. The agent key manager is independent of OAuth grants.

## CLI and JavaScript SDK

Download the CLI and skill under **Skill e CLI**. The ZIP includes all references. The individual SKILL.md includes the reference text. The CLI runs on Node 22.12 or newer and accepts a private key file. The profile stores a file path and origin. Do not store credentials in Git, chat messages or shell history.

```sh
brandhub auth login --url https://HOST --key-file ~/.config/brandhub/key
brandhub status
brandhub tools
brandhub brands list
brandhub brands create "Example"
brandhub brands update ID --tone "Friendly" --version 1
brandhub assets upload logo.png --role logo --brand ID
brandhub channels list
brandhub channels assign CHANNEL --from null --brand ID
brandhub calendar --brand ID
brandhub analytics --brand ID --days 30
```

The same downloadable module exports the SDK without a separate dependency. Use the .mjs filename when importing.

```js
import { client } from './brandhub.mjs';
import { readFile } from 'node:fs/promises';
const api = client(process.env.BRANDHUB_URL, await readFile(process.env.BRANDHUB_KEY_FILE, 'utf8'));
const brands = await api.call('brandList');
const tools = await api.tools();
```

For file transfers use `api.upload('assets', brandId, filePath, 'photo')` or `api.upload('media', brandId, filePath)`. Both POST multipart form data with a file part named `file` to `/api/brand-api/v1/brands/{id}/{assets|media}`. The private assets endpoint also expects a role. It validates and normalizes raster files up to 10 MiB. Publishing media uses the configured upload provider and can be publicly accessible. Media uploaded through this path is associated with its originating brand.

Consult [the skill](../../skills/brand-hub/SKILL.md) for private assets and [the publishing guide](../../skills/brand-hub/references/publishing.md) for scheduling. On a partial batch failure the CLI reports completed uploads. Reconcile results before retrying.
