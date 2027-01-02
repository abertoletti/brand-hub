# Brand Folio

Brand Folio is a self-hosted workspace for brand identities, private material libraries, social channels, editorial drafts, scheduled posts and reporting. The browser, MCP server and command-line client use the same workspace data.

- [Get started with Docker](deploy/railway/README.md)
- [Development and tests](CONTRIBUTING.md)
- [Agent connections, permissions and SDK](docs/agents/README.md)
- [Skill for agents](skills/brand-hub/SKILL.md)
- [Brand Folio implementation and data model](deploy/railway/hub/README.md)
- [Mac mini release checks](deploy/mac-mini/README.md)
- [Public server](deploy/public/README.md)
- [Public website](deploy/brand-folio-site/README.md)

Open `/hub/` for the brand workspace and `/hub/#agents` for MCP setup, agent credentials and downloads. The production image includes the CLI and skill. No separate hosted relay or CLI registry is required.

The local stack uses `deploy/railway/compose.local.yaml`. If you ran the former root Compose stack, keep its project, volumes and secrets until you have migrated the database and uploads. The local stack uses separate volumes.

## Source and attribution

This project is derived from [Postiz](https://github.com/gitroomhq/postiz-app) and distributed under the [GNU Affero General Public License v3](LICENSE). The fork retains the social integrations, calendar, publishing services, database compatibility and upstream copyright notices. Legacy package identifiers, environment names and database names remain for compatibility. Changes in this fork include the brand workspace, scoped credentials, agent tools, its own client and skill, authentication UI, publishing controls, analytics fixes and deployment configuration.
