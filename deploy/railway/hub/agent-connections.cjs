const { fail } = require('./domain.cjs');
const { connectionContext } = require('./connections.cjs');
const { credentialService } = require('./credentials.cjs');
const { youtubeBranding } = require('./youtube.cjs');

const connectionService = ({ db, store, dep }) =>
  credentialService(connectionContext({ db, list: store.list, dep }));
function registerConnections(
  { db, store, dep, brandId, channelId, version },
  tool,
  z,
) {
  const service = () => connectionService({ db, store, dep });
  const youtube = youtubeBranding({ db, store, dep });
  tool(
    'brandConnectionList',
    'List authorized LinkedIn profiles (linkedin), LinkedIn Pages (linkedin-page), Meta and Google connections and their cached resources. Requires the connections grant on all brands. Credentials and tokens are never returned.',
    {},
    'read',
    (org) => service().read(org),
  );
  tool(
    'brandConnectionRefresh',
    'Refresh the available channels of an existing LinkedIn, Meta or Google connection. Re-read brandConnectionList before assigning them.',
    { connectionId: channelId },
    'update',
    (org, a) => service().refresh(org, a.connectionId),
  );
  tool(
    'brandConnectionAssign',
    'Import an already authorized resource or change its assignment. Use platform:externalId as resourceKey and supply previousBrandId (null if free). For LinkedIn supply the exact inventoryVersion from brandConnectionList after refresh. A Page grant never authorizes a personal channel. Choose brandId, null to unlink, or newName to create a brand.',
    {
      connectionId: channelId,
      inventoryVersion: version.optional(),
      resourceKey: z.string().min(1).max(400),
      previousBrandId: brandId.nullable(),
      brandId: brandId.nullable().optional(),
      newName: z.string().trim().min(1).max(100).optional(),
    },
    'update',
    (org, a) => {
      if ((a.brandId !== undefined) === Boolean(a.newName))
        fail(
          'Specifica il brand di destinazione oppure il nome del nuovo brand.',
        );
      return service().assign(org, a.connectionId, a);
    },
  );
  tool(
    'brandYouTubePreview',
    'Compare the linked YouTube channel with the brand description. Returns the snapshot and brandVersion required for a confirmed update.',
    { brandId, channelId },
    'read',
    youtube.preview,
  );
  tool(
    'brandYouTubeApply',
    'Apply the explicitly approved description and/or banner to YouTube after brandYouTubePreview. Requires profile edit and publishing access.',
    {
      brandId,
      channelId,
      brandVersion: version,
      snapshot: z.string().regex(/^[a-f0-9]{64}$/),
      description: z.boolean(),
      banner: z.boolean(),
      confirm: z.literal(true),
    },
    'update',
    youtube.apply,
  );
}
module.exports = { registerConnections, connectionService };
