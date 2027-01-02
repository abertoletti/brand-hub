const rules = require('./profile-rules.cjs');
const { fonts } = require('./profile-artwork.cjs');

// One list feeds MCP, the CLI and the dashboard, so no action exists in one place only.
function profileOperations(z, profiles) {
  const uuid = z.string().uuid();
  const version = z.number().int().positive();
  const channelId = z.string().min(1).max(200);
  const channelIds = z.array(channelId).min(1).max(40).optional();
  const digest = z.string().regex(/^[a-f0-9]{64}$/);
  const platform = z.enum(Object.keys(rules.platforms));
  const field = z.enum([...new Set(Object.values(rules.platforms).flatMap((p) => Object.keys(p.fields)))]);
  const slot = z.enum(['avatar', 'cover']);
  const color = z.string().regex(/^#[0-9a-f]{6}$/i);
  const ref = z.object({ id: uuid, digest }).strict();
  const point = (max) => z.object({ x: z.number().min(0).max(max), y: z.number().min(0).max(max) }).strict();
  const headline = z.string().trim().min(1).max(80);
  const message = z.string().trim().max(120);
  // Empty text is not a target: null removes the override and restores the brand value.
  const partial = (keys, value) => z.object(Object.fromEntries(keys.map((k) => [k, value.nullable().optional()]))).strict();
  const brand = { brandId: uuid };
  // Consent for this request only. It is never stored.
  const paidChannelIds = channelIds.describe('Accounts whose paid provider requests the owner has authorized for this call. Without it, no request that can be charged is sent. Only X charges.');
  const pixels = z.number().min(0).max(4096);
  const size = z.number().positive().max(4096);
  const fit = z.enum(['safe', 'cover', 'contain']).describe('safe keeps the declared regions, or the entire picture, visible on every device. cover fills the image and cuts from the focal point. contain shows the entire picture without device checks. Default safe.');
  const regions = z.array(z.object({ x: pixels, y: pixels, w: size, h: size }).strict()).min(1).max(12).describe('Areas of the original picture that must stay visible, such as words and logos, in its own pixels. Without them the text position is only estimated.');
  const campaign = z.string().trim().max(100).regex(/^[\p{L}\p{N} _.~{}-]*$/u);
  return {
    artwork: {
      channelId: channelId.optional(),
      template: z.enum(['brand', 'photo']).optional(),
      headline: headline.optional(),
      message: message.optional(),
      backgroundAssetId: uuid.optional(),
      focalPoint: point(1).optional(),
      placement: point(4096).optional(),
      includeLogo: z.boolean().optional(),
      surface: color.optional(),
      ruleVersion: z.string().max(40).optional(),
      previews: z.array(z.enum(['desktop', 'mobile', 'tv'])).max(3).optional(),
      select: z.boolean().optional(),
    },
    operations: [
      ['brandProfileRules', 'Read the versioned profile rules: fields, limits, image sizes, device masks, sources, confidence and age. Assumptions are provisional. Before connecting LinkedIn, use linkedin-page for the company Page creation URL and dimensions, linkedin for a personal profile. Page creation and consent belong to the owner.',
        { platform: platform.optional() }, 'read', (org, a) => rules.registry(a.platform)],
      ['brandProfileInspect', 'Audit public profile fields per account against the brand. live defaults to true and reads the providers. X is skipped unless paidChannelIds names the account. Returns field status, evidence, write method, reconnect actions and readiness. Never changes a profile.',
        { ...brand, channelIds, live: z.boolean().optional(), paidChannelIds }, 'read', profiles.inspect],
      ['brandProfilePermissions', 'Explain what can be read and written for each field today: available, missing_grant, reconnect, account_role, not_requested, app_review, unsupported, paid_consent or unknown. app_review appears only when the provider states it. With action check_app_access, verify the access of the app before anything else: a permission that is not requested, not granted or named in a refusal does not prove that a review is needed. Uses the grants the provider returns now and any refusal it gave to a write, which overrides the nominal permission. write.refusal tells an active refusal from a resolved one, says whether it was recorded by an earlier version and whether its connection is known, and states that a matching profile value does not prove write access. Includes official sources, cost and manual steps. Changes nothing.',
        { ...brand, channelIds, live: z.boolean().optional(), paidChannelIds }, 'read', profiles.permissions],
      ['brandProfilePrepare', 'Start here for a new brand. From the logo, identity, description, website and optional private artwork, prepare the missing images and bios for every account and return one before and after review in review. Keeps text already chosen. setup.problems lists what needs a decision. Nothing is published.',
        { ...brand, version: version.optional(), channelIds, paidChannelIds, avatarAssetId: uuid.optional(), avatarFit: fit.optional(), coverAssetId: uuid.optional(), coverFit: fit.optional(), coverRegions: regions.optional(),
          background: color.optional(), headline: headline.optional(), message: message.optional(), addressInBio: z.boolean().optional().describe('Write the site address as plain text in bios of accounts without a confirmed clickable link. It never counts as the website field.') },
        'create', profiles.prepare],
      ['brandProfileArtworkSelect', 'Use one private library image as the desired avatar or cover of several accounts, or select an earlier version with artworkId. Adapts size and format to each network, keeps the original, and returns device proofs, warnings and the previous version. Images that fail a check are saved but not selected. Does not publish.',
        { ...brand, assetId: uuid.optional(), artworkId: uuid.optional(), slot: slot.optional(), channelIds, name: z.string().trim().min(1).max(150).optional(), fit: fit.optional(), focalPoint: point(1).optional(), background: color.optional(), regions: regions.optional(), select: z.boolean().optional() },
        'create', profiles.selectArtwork],
      ['brandProfileArtworkHistory', 'List every prepared avatar and cover version per account, newest first, with source checksum, transform, checks and whether it can be selected again.',
        { ...brand, channelIds, slot: slot.optional() }, 'read', profiles.artworkHistory],
      ['brandProfileCompose', 'Propose long and short bios from the approved brand fields, counted with each network rule. Does not save.',
        { ...brand, channelIds }, 'read', profiles.compose],
      ['brandProfileSave', 'Save desired profile values for one account, or shared cover style and copy. Use kitVersion from brandProfileInspect as version (0 initially). null removes an override. Exceptions need the owner’s reason. attribution adds utm values to the website address without replacing the ones it has, shared or per account, and {platform} becomes the network name. retryWrites forgets a refusal by the provider, for use after its cause is fixed. Does not change a profile.',
        { ...brand, version: z.number().int().min(0), channelId: channelId.optional(),
          fields: partial(field.options.filter((f) => !['avatar', 'cover', 'url'].includes(f)), z.string().trim().min(1).max(5000)).optional(),
          artwork: partial(slot.options, uuid).optional(),
          exceptions: partial(field.options, z.string().trim().min(3).max(500)).optional(),
          linkAvailable: z.boolean().nullable().optional(),
          attribution: partial(rules.campaignKeys, campaign).optional(),
          retryWrites: z.array(field).min(1).max(20).optional(),
          style: z.object({ background: color.nullable().optional(), textColor: color.nullable().optional(), messageColor: color.nullable().optional(), surface: color.nullable().optional(),
            headingFont: z.enum(fonts).nullable().optional(), bodyFont: z.enum(fonts).nullable().optional() }).strict().optional(),
          copy: z.object({ headline: headline.nullable().optional(), message: message.nullable().optional() }).strict().optional() },
        'update', profiles.save],
      ['brandProfileCalibrate', 'Replace an estimated X, LinkedIn or Facebook cover mask for one account with measurements from a dated private screenshot. Upload it with brandAssetUpload, then give the visible cover, avatar circle and overlays in screenshot pixels. Returns the mask in cover pixels next to the estimate. Earlier covers for that account need a new preview. reset restores the estimate.',
        { ...brand, channelId, view: z.enum(['desktop', 'mobile', 'tv']), reset: z.boolean().optional(), screenshotAssetId: uuid.optional(), observedAt: z.string().datetime({ offset: true }).optional(),
          cover: z.object({ x: pixels, y: pixels, w: size, h: size }).strict().optional(),
          avatar: z.object({ cx: pixels, cy: pixels, r: size }).strict().optional(),
          overlays: z.array(z.object({ x: pixels, y: pixels, w: size, h: size, label: z.string().trim().min(1).max(60).optional() }).strict()).max(5).optional() },
        'update', profiles.calibrate],
      ['brandProfileImage', 'View a private profile image. ref is an artwork ID with a file name from its files, a review ID with before- followed by an item ID for the image shown as before, or a channel ID with name avatar or cover for the image last read from the provider.',
        { ...brand, ref: channelId, name: z.string().min(1).max(100) }, 'read', profiles.preview, z.object({ name: z.string() }).passthrough()],
      ['brandProfilePlan', 'Read the selected accounts again and prepare one private before and after review. Nothing is published. X is not read and stays manual unless paidChannelIds names the account. restoreWriteId prepares a rollback: use writeId from brandProfilePlanGet where restorable is true.',
        { ...brand, channelIds, paidChannelIds, fields: z.array(field).min(1).max(20).optional(), restoreWriteId: z.string().regex(/^profile-write:[a-f0-9]{64}$/).optional() }, 'create', profiles.plan],
      ['brandProfilePlanGet', 'Read one review with its approvals, validity and write outcomes, or list recent reviews when planId is omitted.',
        { ...brand, planId: uuid.optional() }, 'read', profiles.planGet],
      ['brandProfileReview', 'Record the owner’s explicit decision for exact fields using item id and digest. Blocked or outdated fields cannot be approved. Does not change a profile.',
        { ...brand, planId: uuid, version, items: z.array(ref).min(1).max(200), approved: z.boolean(), feedback: z.string().max(1500).optional(), confirm: z.literal(true) }, 'update', profiles.review],
      ['brandProfileApply', 'Write approved fields to the providers after a fresh read, then read them back. Requires write and publish. Returns an outcome per field. Repeating the call never repeats a verified write and never resends one refused for a permission unless retry is true. X fields are skipped unless paidChannelIds names the account in this call, also for a retry. Use retry only after checking an unverified field or fixing the cause of a refusal, and name only those fields. dryRun repeats every check and read without writing. Any other call needs confirm true.',
        { ...brand, planId: uuid, items: z.array(ref).min(1).max(200), paidChannelIds, retry: z.boolean().optional(), dryRun: z.boolean().optional(), confirm: z.literal(true).optional() }, 'update', profiles.apply],
      ['brandProfileEvidence', 'Record dated owner evidence for a field updated by hand that the provider does not expose. Reported separately from verification.',
        { ...brand, planId: uuid, itemId: uuid, digest, observedAt: z.string().datetime({ offset: true }), note: z.string().trim().min(3).max(500), screenshotAssetId: uuid.optional(), confirm: z.literal(true) }, 'update', profiles.evidence],
      ['brandProfileKit', 'Read the manual steps still outstanding in a review: exact copy, clean files, proofs, checksums, the value to restore and steps per field. A field refused by the provider is listed once, with refusal. Fields already verified, confirmed, excepted, blocked or ready for the API are only counted, and the counts add up to total. all returns every field. Download files with the CLI.',
        { ...brand, planId: uuid, all: z.boolean().optional() }, 'read', profiles.kit],
      ['brandProfileDrift', 'On-demand report of profile changes, outdated images and approvals. live defaults to true. X is skipped unless paidChannelIds names the account. Never schedules, overwrites or posts.',
        { ...brand, channelIds, live: z.boolean().optional(), paidChannelIds }, 'read', profiles.drift],
    ],
  };
}
function registerProfiles(profiles, tool, z) {
  for (const [id, description, fields, mode, run, output] of profileOperations(z, profiles).operations)
    tool(id, description, fields, mode, run, output);
}
// Dashboard requests go through the same schemas and service calls as the agents.
function profileRoutes({ router, store, dep, wrap, profiles }) {
  const { z } = dep('zod');
  const { artwork, operations } = profileOperations(z, profiles);
  const run = Object.fromEntries(operations.map(([id, , fields, , fn]) => [id, { schema: z.object(fields).strict(), fn }]));
  run.brandArtworkCreate = {
    schema: z.object({ brandId: z.string().uuid(), version: z.number().int().positive(), kind: z.enum(['avatar', 'banner']), name: z.string().trim().min(1).max(150), ...artwork, channelId: artwork.channelId.unwrap() }).strict(),
    fn: profiles.createArtwork,
  };
  router.post('/api/profiles/:operation', wrap(async (req, res) => {
    const { fail } = require('./domain.cjs');
    if (!Object.hasOwn(run, req.params.operation)) fail('Operazione non disponibile.', 404);
    const { schema, fn } = run[req.params.operation];
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) fail('Controlla i dati inseriti: ' + parsed.error.issues[0].path.join('.') + '.');
    res.json(await fn(req.org.id, parsed.data, 'user:' + req.user.id));
  }));
  router.get('/api/profiles/:brand/files/:ref/:name', wrap(async (req, res) => {
    await store.get(req.org.id, req.params.brand, 'brand');
    sendFile(res, await profiles.file(req.org.id, req.params.brand, req.params.ref, req.params.name), req.query.download);
  }));
}
function sendFile(res, file, download) {
  // Editable SVG is a download only: it must never run in the workspace origin.
  if (download || !['image/png', 'image/jpeg', 'image/webp'].includes(file.mime)) res.attachment(file.name);
  res.type(file.mime).set('X-Content-SHA256', file.sha256).sendFile(file.path, { dotfiles: 'allow' });
}
module.exports = { profileOperations, registerProfiles, profileRoutes, sendFile };
