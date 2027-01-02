const { platforms, fail } = require('./domain.cjs');
const { roles } = require('./store.cjs');
// Leave room for JSON-RPC metadata inside the 4 MiB HTTP transport limit.
const maxBytes = 3_000_000;

const access = require('./access.cjs');
function buildTools(store, getAuth, dep, runtime) {
  const { createTool } = dep('@mastra/core/tools');
  const { z } = dep('zod');
  const tools = {};
  function tool(id, description, fields, mode, run, outputSchema) {
    const read = mode === 'read';
    const inputSchema = z.object(fields).strict();
    tools[id] = createTool({
      id,
      description,
      inputSchema,
      outputSchema,
      mcp: {
        annotations: {
          title: id,
          readOnlyHint: read,
          destructiveHint: mode === 'update',
          idempotentHint: read,
          openWorldHint: ['brandPublish', 'brandPublicationUpdate', 'brandChannelLookup',
            'brandBingStatus','brandBingReport','brandBingSites','brandBingConnect',
            'brandConnectionRefresh','brandYouTubePreview','brandYouTubeApply','brandAnalytics','brandEpisodeResults','brandSearchAnalytics',
            'brandUrlInspection','brandSeoGoalReport','brandAnalyticsReport','brandAnalyticsStatus','brandAnalyticsProperties','brandAnalyticsStreams','brandAnalyticsConnect','brandStoreSync',
            'brandProfileInspect','brandProfilePermissions','brandProfilePrepare','brandProfilePlan','brandProfileApply','brandProfileDrift'].includes(id),
        },
      },
      execute: async (input) => {
        const org = getAuth()?.id;
        if (!org) throw Error('Workspace non autenticato.');
        const args = inputSchema.parse(input);
        try {
          const auth = getAuth();
          access.authorize(auth, id, args);
          let result = await run(org, args, auth.agent ? 'agent:' + auth.agent : 'workspace');
          if (auth.agent && auth.brandIds !== null) {
            if (id === 'brandList')
              result = result.filter((b) => access.allowed(auth, b.id));
            if (id === 'brandChannelList')
              result = result.filter((c) => access.allowed(auth, c.brandId));
          }
          if (['brandGet', 'brandUpdate', 'brandCreate'].includes(id) &&
              result.data && !access.available(auth, 'brandChannelList')) {
            const { channelIds, ...identityData } = result.data;
            result = { ...result, data: identityData };
          }
          return outputSchema ? result : { output: result };
        } catch (error) {
          if ([400, 403, 404, 409].includes(error.status) ||
              ((id.startsWith('brandBing') || ['brandSearchAnalytics','brandUrlInspection','brandSeoGoalReport','brandAnalyticsReport','brandAnalyticsStatus','brandAnalyticsProperties','brandAnalyticsStreams','brandAnalyticsConnect'].includes(id)) && [429,503].includes(error.status)))
            throw Error(error.status + ' ' + error.message);
          throw Error(
            'Errore Brand Folio. Verifica lo stato prima di riprovare.'
          );
        }
      },
    });
  }
  const uuid = z.string().uuid();
  const version = z.number().int().positive();
  const name = z.string().trim().min(1).max(100);
  const title = z.string().trim().min(1).max(150);
  const color = z.string().regex(/^#[0-9a-f]{6}$/i);
  const identity = z
    .object({
      name,
      website: z.string().max(500),
      tagline: z.string().max(4000),
      description: z.string().max(4000),
      audience: z.string().max(4000),
      tone: z.string().max(4000),
      cta: z.string().max(4000),
      keywords: z.string().max(4000),
      youtubeDescription: z.string().max(1000),
      color,
      accent: color,
    })
    .partial()
    .strict();
  const patch = (schema) =>
    schema.refine((value) => Object.keys(value).length > 0, 'Modifica vuota.');
  const role = z.enum(roles);
  const scope = { brandId: uuid };
  async function owned(org, brandId, id, kind) {
    const row = await store.get(org, id, kind);
    if (row.data.brandId !== brandId) fail('Elemento non trovato.', 404);
    return row;
  }

  tool(
    'brandList',
    'List workspace brands and current versions. Use brandGet for full identity.',
    {},
    'read',
    async (org) =>
      (await store.list(org, 'brand')).map(({ id, version, data }) => ({
        id,
        version,
        name: data.name,
        ...(access.available(getAuth(), 'brandGet') || access.available(getAuth(), 'brandWebsiteList')
          ? { website: data.website } : {}),
        ...(access.available(getAuth(), 'brandChannelList') ? { channelIds: data.channelIds } : {}),
      }))
  );
  tool(
    'brandGet',
    'Read identity, official logo ID and current version. Channel IDs require channel access.',
    scope,
    'read',
    (org, a) => store.get(org, a.brandId, 'brand')
  );
  tool(
    'brandCreate',
    'Create a workspace brand. Check brandList first to avoid duplicates.',
    { ...identity.shape, name },
    'create',
    (org, a) => store.createBrand(org, a)
  );
  tool(
    'brandUpdate',
    'Patch identity using the latest brandGet version. Set logoId to a brand asset ID or empty string to clear. Does not update social profiles.',
    {
      ...scope,
      version,
      changes: patch(
        identity.extend({ logoId: uuid.or(z.literal('')).optional() })
      ),
    },
    'update',
    (org, a) => store.updateBrand(org, a.brandId, a.version, a.changes)
  );

  tool(
    'brandChannelList',
    'List connected workspace channels and their current brandId (null if free). Use id for brandChannelAssign. Check providerIdentifier before choosing an author. linkedin-page is a Page and linkedin a personal profile.',
    {},
    'read',
    async (org) => {
      const [brands, channels] = await Promise.all([
        store.list(org, 'brand'),
        store.channels(org),
      ]);
      return channels.map((c) => ({
        ...c,
        brandId:
          brands.find((b) => b.data.channelIds.includes(c.id))?.id ?? null,
      }));
    }
  );
  tool(
    'brandChannelAssign',
    'Assign or move one connected channel. Pass its exact previousBrandId (null if free); brandId null removes only the local link. Refresh brand versions afterwards.',
    {
      channelId: z.string().min(1).max(200),
      previousBrandId: uuid.nullable(),
      brandId: uuid.nullable(),
    },
    'update',
    (org, a) => store.assign(org, a)
  );

  tool(
    'brandAssetList',
    'List private brand images with roles, dimensions and versions.',
    { ...scope, role: role.optional() },
    'read',
    async (org, a) => {
      await store.get(org, a.brandId, 'brand');
      return (await store.list(org, 'asset', a.brandId)).filter(
        (row) => !a.role || row.data.role === a.role
      );
    }
  );
  tool(
    'brandAssetPreview',
    'View a private thumbnail of one brand asset.',
    { ...scope, assetId: uuid },
    'read',
    async (org, a) => {
      const image = await store.asset(org, a.assetId);
      if (image.data.brandId !== a.brandId) fail('Elemento non trovato.', 404);
      const png = await dep('sharp')(image.file)
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
      const metadata = { assetId: image.id, version: image.version };
      // Mastra validates the full result first, then MCP validates structuredContent.
      return {
        ...metadata,
        structuredContent: metadata,
        content: [
          {
            type: 'image',
            mimeType: 'image/png',
            data: png.toString('base64'),
          },
        ],
      };
    },
    z.object({ assetId: uuid, version }).passthrough()
  );
  tool(
    'brandArtworkCreate',
    'Save an avatar from the official logo or a YouTube banner from the brand template in the private library. With channelId, prepare an image for that account: safe layout, device proofs, clean files and checks. version is the brand version. Does not publish.',
    {
      ...scope,
      version,
      kind: z.enum(['avatar', 'banner']),
      name: title,
      ...require('./agent-profiles.cjs').profileOperations(z, {}).artwork,
    },
    'create',
    async (org, a) => {
      if (a.channelId) return runtime.profiles.createArtwork(org, a);
      if (Object.keys(a).some((k) => !['brandId', 'version', 'kind', 'name'].includes(k)))
        fail('Indica channelId per usare le opzioni del profilo.');
      const brand = await store.get(org, a.brandId, 'brand');
      if (brand.version !== a.version)
        fail('Brand modificato. Rileggi il brand.', 409);
      const png = await store.artwork(org, brand.data, a.kind);
      return store.uploadAsset(
        org,
        a.brandId,
        a.name,
        a.kind === 'avatar' ? 'logo' : 'cover',
        png
      );
    }
  );
  tool(
    'brandAssetUpload',
    'Add a private PNG, JPEG or WebP up to 3,000,000 bytes. Send raw standard base64 without data URL prefix. To select the official logo use brandUpdate afterwards.',
    {
      ...scope,
      name: title,
      role,
      base64: z
        .string()
        .min(4)
        .max(4 * Math.ceil(maxBytes / 3)),
    },
    'create',
    async (org, a) => {
      const buffer = Buffer.from(a.base64, 'base64');
      if (buffer.toString('base64') !== a.base64) fail('Base64 non valido.');
      return store.uploadAsset(org, a.brandId, a.name, a.role, buffer);
    }
  );
  tool(
    'brandAssetUpdate',
    'Rename or reclassify an image. Use its asset version. Official logo selection is independent.',
    {
      ...scope,
      assetId: uuid,
      version,
      changes: patch(
        z.object({ name: title.optional(), role: role.optional() }).strict()
      ),
    },
    'update',
    async (org, a) => {
      const old = await owned(org, a.brandId, a.assetId, 'asset');
      return store.save(
        org,
        a.assetId,
        'asset',
        { ...old.data, ...a.changes },
        a.version
      );
    }
  );

  const body = z.string().max(5000);
  const variant = z.object({ title: z.string().max(150), text: body }).strict();
  const variants = z
    .object(Object.fromEntries(platforms.map((p) => [p, variant.optional()])))
    .strict();
  tool(
    'brandContentList',
    'List original documents and brief IDs. Use brandEditorialList for series and episodes.',
    scope,
    'read',
    async (org, a) => {
      await store.get(org, a.brandId, 'brand');
      return (await store.list(org, 'content', a.brandId)).map(
        ({ id, version, data }) => ({
          id,
          version,
          title: data.title,
          seriesId: data.seriesId,
          platforms: Object.keys(data.variants),
        })
      );
    }
  );
  tool(
    'brandContentGet',
    'Read one brand draft and all of its platform variants.',
    { ...scope, contentId: uuid },
    'read',
    (org, a) => owned(org, a.brandId, a.contentId, 'content')
  );
  tool(
    'brandContentCreate',
    'Create one standalone legacy draft. For new ideas use brandSeriesSave with one episode per idea, or brandEpisodeSave in an existing series.',
    { ...scope, title, body: body.optional(), variants: variants.optional() },
    'create',
    (org, a) => store.saveContent(org, a)
  );
  tool(
    'brandContentUpdate',
    'Patch a standalone legacy draft. For episodes and channel editions use brandEpisodeSave and brandEditionSave. Converted originals are read-only.',
    {
      ...scope,
      contentId: uuid,
      version,
      changes: patch(z.object({ title, body, variants }).partial().strict()),
    },
    'update',
    async (org, a) => {
      const old = await owned(org, a.brandId, a.contentId, 'content');
      return store.saveContent(org, {
        ...old.data,
        ...a.changes,
        id: old.id,
        version: a.version,
        variants: { ...old.data.variants, ...a.changes.variants },
      });
    }
  );
  if (runtime) runtime.profiles = require('./profiles.cjs').createProfiles(runtime);
  if (runtime) require('./operations.cjs').register(runtime, tool, z, tools);
  return tools;
}
module.exports = { buildTools };
