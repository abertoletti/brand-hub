@AGENTS.md

# Working on Brand Folio

Follow the [contributor guide](CONTRIBUTING.md) for setup and verification. Use pnpm from the repository root. The root package defines dependencies, the pnpm version and the build for all three services.

## Where to make changes

- [Hub](deploy/railway/hub/README.md) contains the brand workspace served at `/hub/`. Its CommonJS modules run in the backend. Its browser code and styles live in `deploy/railway/hub/public/`. Consult [PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md).
- `apps/frontend/` uses Next.js App Router, React and Tailwind 3. Read [the frontend rules](apps/frontend/AGENTS.md), `src/app/colors.scss`, `src/app/global.scss` and `tailwind.config.cjs` there before changing components. Reuse existing components in `src/components/ui/` and native controls. Avoid new UI dependencies and deprecated `--color-custom*` tokens.
- `apps/backend/` contains the NestJS API. Validate DTOs at the controller boundary and route requests through the appropriate service and repository. Use a manager when several services must coordinate. Keep shared logic in `libraries/nestjs-libraries/` and use Prisma for database access.
- `apps/orchestrator/` runs Temporal workflows and activities. Keep workflows already on `origin/main` and their activity signatures compatible with replay. Introduce a versioned workflow for changes, add a new activity for changed arguments and update callers.
- `apps/cli/brandhub.mjs` is the official CLI and JavaScript client. Keep [agent documentation](docs/agents/README.md) and the [packaged skill](skills/brand-hub/SKILL.md) aligned with the MCP server.

## Implementation and review

- Follow existing patterns and check similar code before adding abstractions. In React, use `useFetch` from `libraries/helpers/src/utils/custom.fetch.tsx` with SWR. Give each SWR call its own hook and respect the rules of hooks.
- Keep provider-specific behavior inside the provider implementation. Expose a shared capability through its interface when generic code needs it.
- Trace all consumers before changing a shared query or return type, including the frontend, public API, MCP, orchestrator and webhooks. Check migration and rollback compatibility for existing data.
- Ask before changing the meaning of a persisted value or exposing a stored field to a new audience. Verify the contents of existing records through an authorized workflow. For credential-bearing models, select only the fields the caller needs. Never return a raw Prisma record from a controller.
- Handle failures in webhook processing and the services it calls. Log the failure without leaking secrets and preserve the provider's retry behavior. Avoid exceptions that leave billing updates half applied.
- Review new code against adjacent implementations. Use the [pull request template](.github/PULL_REQUEST_TEMPLATE.md) and give reviewers reproducible, numbered steps under `# QA`.
