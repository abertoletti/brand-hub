# Brand Folio contributor rules

Before designing or changing Analytics, SEO or conversion reports, consult the owner's Growth Analyst bot about the decisions it needs to make, the data it needs through MCP and how to verify the result. Incorporate the feedback and verify the supported read-only workflow. Keep customer data and credentials out of examples.

Every product operation must be usable by agents, including Social Manager, through the Brand Folio MCP server or the official `brandhub` CLI. Treat this as a release requirement for new features and changes to existing ones.

- Provide the operation, inputs, current state, IDs, version checks, results and recoverable errors in the same change as the UI. Reuse the same domain functions and workspace and brand checks. Keep authorization, decision recording and publication separate.
- Agents use MCP or CLI. Never require browser automation, dashboard cookies, direct database access or a copied workspace key. Leave interactive sign-in, provider consent and human editorial decisions to the owner.
- Document every operation in `skills/brand-hub/` and update `docs/agents/README.md`, the CLI help and examples when relevant. `brandhub call TOOL @-` is the generic CLI path to an MCP tool. Keep large binary transfers on the streaming CLI path.
- Exercise the supported agent path with synthetic data, including denied access and stale revisions. For editorial changes compare agent results to the UI model. Run `deploy/mac-mini/test-image.sh IMAGE` on the production image. Verify downloads and the installed skill after an authorized rollout. Use read-only checks on real brands unless the owner requested a specific change.

## Skill review and release

At the end of every implementation, review `skills/brand-hub/SKILL.md` and the relevant references against the behavior you verified. Check that an agent can discover the operation, use the right inputs and permissions, interpret the result and recover from errors. Correct stale instructions and examples in the same change. If the workflow is unchanged, leave the skill as is and briefly explain why in your handoff.

For an authorized Mac mini release run `./deploy/mac-mini/deploy.py --deploy` from a clean checkout of the current `origin/main` on the build Mac. It handles image tests, backups, the app switch, live probes, skill synchronization, automatic rollback and cleanup. Use `--check` for read-only verification. A merge alone never authorizes a deployment. Report the actual live revision and any recovery required. See [the release procedure](deploy/mac-mini/README.md).
