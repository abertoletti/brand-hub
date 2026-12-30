# Contributing

Read the [contributor rules](AGENTS.md) before making changes. For a change of more than a few lines, describe the proposal in a draft pull request first.

## Run and test

Use [the Docker stack](deploy/railway/README.md) to run the complete workspace, including the Hub, agent downloads and reverse proxy. For development on the individual services, `pnpm dev:docker` starts their dependencies. Copy [.env.example](.env.example) to a local `.env`, set a unique `JWT_SECRET` and an absolute writable `UPLOAD_DIRECTORY`, then use `pnpm prisma-db-push` against your local development database and `pnpm dev`.

Run the same checks as CI from the repository root with Node from [.node-version](.node-version), pnpm from [package.json](package.json) and Python 3.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm test
pnpm run build
python3 -B -m unittest discover -s deploy/mac-mini -p 'test_*.py'
python3 -B -m unittest discover -s deploy/brand-folio-site -p 'test_*.py'
```

`pnpm test` runs the Node tests for the Hub, cookie scope and Apple reports. For the production image and disposable database tests, see the [local build rehearsal](deploy/mac-mini/README.md). Never use a live workspace as a test fixture.

## Maintaining dependencies

Keep the lockfile and the patches in `patches/` together. The pinned fetch-blob version uses Node's built-in `DOMException`. Quill Delta imports `isEqual` from Lodash. Streamdown needs only the types for HAST, so its empty legacy package is excluded. Recheck these version-specific overrides when updating their parent packages.

Next supplies ESLint 10 adapters for the React and import plugins. The pinned versions of these plugins and JSX accessibility still declare peers through ESLint 9. The three version-specific overrides match the installed ESLint, with a regression test in `deploy/lint.test.cjs`. Remove them when the plugins support ESLint 10 directly. Nest schematics uses Chokidar 6 for its Angular devkit while the CLI still uses Chokidar 5. Check both versions after upgrading Nest with `pnpm install --strict-peer-dependencies`.

## Submit a change

Open a pull request to `main` using the [template](.github/PULL_REQUEST_TEMPLATE.md). Include numbered steps and expected results under `# QA`. A merge runs CI. Deployment requires separate authorization.

Contributions are distributed under the [GNU Affero General Public License v3](LICENSE), like the rest of the project.

To report a vulnerability follow the [security policy](SECURITY.md) instead.
