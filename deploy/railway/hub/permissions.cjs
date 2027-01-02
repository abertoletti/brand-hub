const { fail } = require('./domain.cjs');

// One registry for MCP discovery, tool execution, the CLI file routes and the
// admin form. A new operation needs an explicit grant, even for a writer.
const features = {
  identity: [
    'Identità del brand',
    ['brandGet'],
    ['brandUpdate', 'brandCreate', 'brandArchive'],
  ],
  channels: [
    'Canali social',
    ['brandChannelList'],
    ['brandChannelAssign', 'brandChannelRetire', 'brandChannelReactivate'],
  ],
  social: ['Analytics social', ['brandAnalytics', 'brandEpisodeResults']],
  search: [
    'Search Console',
    ['brandWebsiteList', 'brandSearchAnalytics', 'brandUrlInspection'],
  ],
  seo: [
    'Obiettivi SEO',
    ['brandSeoGoalsList', 'brandSeoGoalReport'],
    ['brandSeoGoalSave', 'brandSeoGoalArchive'],
  ],
  ga4: ['Google Analytics 4', ['brandAnalyticsStatus', 'brandAnalyticsReport']],
  bing: ['Bing Webmaster Tools', ['brandBingStatus', 'brandBingReport', 'brandBingImports']],
  bingManage: ['Collegamenti Bing', [], ['brandBingSites', 'brandBingConnect']],
  bingImport: ['Importazione e rimozione dei report Bing', [], ['brandBingImportRemove']],
  apple: [
    'App Store Connect',
    ['brandStoreApps', 'brandStoreStatus', 'brandStoreReport'],
  ],
  play: [
    'Google Play Console',
    ['brandStoreApps', 'brandStoreStatus', 'brandStoreReport'],
  ],
  storeSync: ['Importazione dei report store', [], ['brandStoreSync']],
  storeProjects: [
    'Associazione app e brand',
    [],
    ['brandStoreProjects', 'brandStoreAssign'],
  ],
  google: [
    'Collegamenti Search Console e GA4',
    [],
    [
      'brandSearchProperties',
      'brandSearchConnect',
      'brandAnalyticsProperties',
      'brandAnalyticsStreams',
      'brandAnalyticsConnect',
    ],
  ],
  connections: [
    'Connessioni social',
    [],
    [
      'brandConnectionList',
      'brandConnectionRefresh',
      'brandConnectionAssign',
      'brandConnectionRemove',
    ],
  ],
  assets: [
    'Immagini del brand',
    ['brandAssetList', 'brandAssetPreview'],
    [
      'brandAssetUpload',
      'brandAssetUpdate',
      'brandAssetDelete',
      'brandArtworkCreate',
    ],
  ],
  media: [
    'Libreria di pubblicazione',
    ['brandMediaList', 'brandMediaSearch'],
    ['brandMediaAssign', 'brandMediaDelete', 'brandMediaUnassign'],
  ],
  editorial: [
    'Piano editoriale',
    [
      'brandContentList',
      'brandContentGet',
      'brandEditorialList',
      'brandEditorialTasks',
      'brandEpisodeGet',
      'brandPlannedEpisodes',
      'brandPublicationPrepare',
    ],
    [
      'brandContentCreate',
      'brandContentUpdate',
      'brandSeriesSave',
      'brandEpisodeSave',
      'brandEpisodePlan',
      'brandEditionSave',
      'brandEpisodeArrange',
      'brandEditorialReview',
      'brandEditorialDelete',
    ],
  ],
  profiles: [
    'Profili social',
    [
      'brandYouTubePreview',
      'brandProfileInspect',
      'brandProfilePermissions',
      'brandProfileArtworkHistory',
      'brandProfileCompose',
      'brandProfileImage',
      'brandProfilePlanGet',
      'brandProfileKit',
      'brandProfileDrift',
      'brandProfileRules',
    ],
    [
      'brandProfilePrepare',
      'brandProfileArtworkSelect',
      'brandProfileSave',
      'brandProfileCalibrate',
      'brandProfilePlan',
      'brandProfileReview',
      'brandProfileEvidence',
      'brandProfileArtworkDelete',
      'brandProfileApply',
      'brandYouTubeApply',
    ],
  ],
  calendar: [
    'Calendario e pubblicazioni',
    [
      'brandCalendar',
      'brandCalendarLinks',
      'brandPostList',
      'brandPublicationGet',
      'integrationSchema',
    ],
    ['brandCalendarLinkDetach', 'brandChannelLookup'],
  ],
  trash: [
    'Cestino e ripristino',
    ['brandTrashList', 'brandTrashPreview', 'brandTrashHistory'],
    ['brandTrashRestore'],
  ],
  publish: [
    'Programmazione e pubblicazione',
    [],
    ['brandPublish', 'brandPublicationUpdate'],
  ],
  purge: ['Eliminazione definitiva', [], ['brandTrashPurge']],
  keyPolicies: [
    'Gestione permessi di altre chiavi',
    [],
    ['brandKeyPolicies', 'brandKeyPolicyUpdate'],
  ],
};

const dedicatedTools = new Set(features.keyPolicies[2]);
const workspaceOnly = new Set([
  'keyPolicies',
  'storeProjects',
  'storeSync',
  'connections',
  'google',
  'bingManage',
  'bingImport',
]);
const globalTools = new Set([
  'brandCreate',
  'brandArchive',
  'brandChannelAssign',
  'brandChannelRetire',
  'brandChannelReactivate',
  'brandMediaAssign',
  'brandMediaUnassign',
]);
const catalog = Object.entries(features).map(([id, [label, read, write]]) => ({
  id,
  label,
  read: !!read.length,
  write: !!write,
  allBrands: workspaceOnly.has(id),
  writeAllBrands: id === 'channels',
}));

// Expand the old flags only for keys without a policy. Existing keys do not
// change rights when the new code is deployed. Presets are copied when saved.
function legacy({ write, publish, purge, brandIds }) {
  const values = {};
  for (const f of catalog) {
    // Key management and new Bing grants are never inherited from old flags.
    if (f.id === 'keyPolicies' || f.id.startsWith('bing')) continue;
    if (f.allBrands && brandIds !== null) continue;
    if (f.read) values[f.id] = 'read';
    if (f.write && write && !(f.writeAllBrands && brandIds !== null))
      values[f.id] = 'write';
  }
  if (publish) values.publish = 'write';
  else delete values.publish;
  if (!write || !purge) delete values.purge;
  return values;
}

const presets = {
  reader: {
    label: 'Sola lettura',
    permissions: { ...legacy({ brandIds: null }), bing: 'read' },
  },
  growth: {
    label: 'Growth Analyst',
    permissions: {
      identity: 'read',
      channels: 'read',
      social: 'read',
      search: 'read',
      seo: 'write',
      ga4: 'read',
      bing: 'read',
      apple: 'read',
      play: 'read',
    },
  },
  social: {
    label: 'Social Manager',
    permissions: {
      identity: 'read',
      channels: 'read',
      social: 'read',
      assets: 'write',
      media: 'write',
      editorial: 'write',
      profiles: 'write',
      calendar: 'write',
    },
  },
  admin: {
    label: 'Amministratore',
    permissions: {
      ...legacy({
        write: true,
        publish: true,
        purge: true,
        brandIds: null,
      }),
      bing: 'read',
      bingManage: 'write',
      bingImport: 'write',
    },
  },
};

function validate(permissions, brandIds) {
  if (
    !permissions ||
    typeof permissions !== 'object' ||
    Array.isArray(permissions)
  )
    fail('Indica i permessi della chiave.');
  for (const [id, value] of Object.entries(permissions)) {
    const f = catalog.find((item) => item.id === id);
    if (!f || !['read', 'write'].includes(value) || !f[value])
      fail('Permesso non riconosciuto.');
    if (
      brandIds !== null &&
      (f.allBrands || (value === 'write' && f.writeAllBrands))
    )
      fail('Questa operazione richiede tutti i brand.');
  }
  const p = permissions;
  if ((p.bingManage || p.bingImport) && !p.bing)
    fail('Abilita anche la lettura dei report Bing.');
  if (p.storeProjects && (!p.apple || !p.play))
    fail('Per gestire i progetti abilita la lettura di entrambi gli store.');
  if (p.storeSync && !p.apple && !p.play)
    fail('Seleziona almeno uno store da importare.');
  if (p.purge && p.trash !== 'write')
    fail('Per eliminare definitivamente abilita la gestione del cestino.');
  if (p.seo && !p.search)
    fail('Gli obiettivi SEO richiedono la lettura di Search Console.');
  if (p.social && !p.channels)
    fail('Le Analytics social richiedono la lettura dei canali.');
  return permissions;
}

const rules = new Map();
for (const [feature, [, reads, writes = []]] of Object.entries(features)) {
  for (const [ops, level] of [
    [reads, 'read'],
    [writes, 'write'],
  ]) {
    for (const op of ops) {
      if (!rules.has(op)) rules.set(op, []);
      rules.get(op).push({ feature, level });
    }
  }
}

function fromKey(key) {
  return key.permissions == null ? legacy(key) : key.permissions;
}

function summary(permissions) {
  return {
    write: Object.entries(permissions).some(
      ([id, level]) => level === 'write' && !['publish', 'purge'].includes(id)
    ),
    publish: permissions.publish === 'write',
    purge: permissions.purge === 'write',
  };
}

function available(auth, id) {
  if (!auth.agent && dedicatedTools.has(id)) return false;
  if (!auth.agent || id === 'brandStatus' || id === 'brandList') return true;
  const p = fromKey(auth);
  if (globalTools.has(id) && auth.brandIds !== null) return false;
  if (
    ['brandYouTubeApply', 'brandProfileApply'].includes(id) &&
    p.publish !== 'write'
  )
    return false;
  if (id === 'brandConnectionRemove' && p.purge !== 'write') return false;
  if (id === 'brandTrashPurge' && p.trash !== 'write') return false;
  return (rules.get(id) || []).some(
    ({ feature, level }) =>
      (!workspaceOnly.has(feature) || auth.brandIds === null) &&
      (p[feature] === 'write' || (p[feature] === 'read' && level === 'read'))
  );
}

function transfers(auth) {
  return {
    assets: available(auth, 'brandAssetUpload'),
    media: !auth.agent || fromKey(auth).media === 'write',
    profileFiles: available(auth, 'brandProfileImage'),
    bingImport: available(auth, 'brandBingImportRemove'),
  };
}

module.exports = {
  available,
  catalog,
  dedicatedTools,
  fromKey,
  presets,
  summary,
  transfers,
  validate,
};
