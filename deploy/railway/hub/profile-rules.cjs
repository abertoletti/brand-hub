// Versioned provider rules for social profiles. Bump the version on every change:
// approvals are bound to it and older previews stop being applicable.
// kind: requirement (documented limit), recommendation (documented advice) or
// assumption (measured or estimated here, always shown as provisional).
const version = '2027-01-02.1';
const checkedAt = '2026-12-21';
const maxAgeDays = 120;
// An owner confirmation describes one day. After this age the field is unverified again.
const evidenceMaxAgeDays = 90;
// Fixed order, so the same settings always build the same address.
const campaignKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
const docs = {
  linkedinMember: 'https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2',
  linkedinPage: 'https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-lookup-api',
  linkedinCover: 'https://www.linkedin.com/help/linkedin/answer/a568217',
  linkedinImages: 'https://www.linkedin.com/help/lms/answer/a570368',
  facebookPage: 'https://developers.facebook.com/docs/graph-api/reference/page/',
  facebookPicture:
    'https://developers.facebook.com/docs/graph-api/reference/page/picture/',
  facebookPhotos:
    'https://developers.facebook.com/docs/graph-api/reference/page/photos/',
  facebookManage:
    'https://developers.facebook.com/documentation/pages-api/manage-pages',
  facebookErrors: 'https://developers.facebook.com/documentation/pages-api/error-codes',
  metaAccess: 'https://developers.facebook.com/docs/graph-api/overview/access-levels',
  facebookImages: 'https://www.facebook.com/help/125379114252045',
  instagramUser:
    'https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user',
  xUser: 'https://docs.x.com/x-api/users/get-user-by-username',
  xProfile:
    'https://help.x.com/en/managing-your-account/how-to-customize-your-profile',
  xImages:
    'https://help.x.com/en/managing-your-account/common-issues-when-uploading-profile-photo',
  xPricing: 'https://docs.x.com/x-api/getting-started/pricing',
  xCounting: 'https://docs.x.com/fundamentals/counting-characters',
  xErrors: 'https://docs.x.com/x-api/fundamentals/response-codes-and-errors',
  // Two separate APIs. A scope granted for one does not apply to the other.
  tiktokDisplay: 'https://developers.tiktok.com/docs/en/tiktok-api-scopes',
  tiktokBusiness:
    'https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3',
  tiktokLinks:
    'https://ads.tiktok.com/help/article/about-tiktok-account-entitlements',
  youtubeUpdate:
    'https://developers.google.com/youtube/data/reference/rest/v3/channels/update',
  youtubeBanner:
    'https://developers.google.com/youtube/v3/docs/channelBanners/insert',
  youtubeErrors: 'https://developers.google.com/youtube/data/reference/rest/v3/errors',
  youtubeQuota: 'https://developers.google.com/youtube/v3/determine_quota_cost',
  youtubeBranding: 'https://support.google.com/youtube/answer/10456525',
  youtubeProfile: 'https://support.google.com/youtube/answer/2972003',
};
const requirement = (source) => ({ kind: 'requirement', source, confidence: 'high' });
const recommendation = (source) => ({ kind: 'recommendation', source, confidence: 'high' });
const assumption = (note, confidence = 'low', source) => ({
  kind: 'assumption', note, confidence, ...(source ? { source } : {}),
});
// How far the documentation supports an API write. An unverified write stays
// manual until the workspace enables its switch for a supervised trial.
const documented = (...sources) => ({ status: 'documented', sources });
const unverified = (note, ...sources) => ({ status: 'unverified', note, sources });
const text = (max, count, basis) => ({ max, count, ...basis });
// 320 px is a quality floor kept here even where the provider accepts less.
const square = (canvas, basis) => ({
  canvas: [canvas, canvas], min: [320, 320], mask: 'circle', margin: 0.07, ...basis,
  exports: [{ name: 'avatar.png', format: 'png' }],
});
// Every coordinate is in source pixels of the canvas. display is the approximate
// rendered width used to judge legibility and to size the proof.
const views = {
  x: [
    {
      // A real cover lost the right edge of its text here, so the sides count as cut.
      id: 'desktop', device: 'desktop', crop: [125, 0, 1250, 500], margin: 30, display: 600,
      exclusions: [{ shape: 'circle', cx: 315, cy: 490, r: 200, label: 'avatar' }], observedAt: '2026-12-21',
      ...assumption('Centered 2.5:1 area observed on a desktop profile. Avatar position estimated. Confirm both with a dated screenshot of the account.', 'medium'),
    },
    {
      id: 'mobile', device: 'mobile', crop: [0, 60, 1500, 380], margin: 30, display: 400,
      exclusions: [{ shape: 'circle', cx: 188, cy: 462, r: 304, label: 'avatar' }],
      ...assumption('Avatar position estimated. Confirm it with a dated screenshot of the account.'),
    },
  ],
  facebook: [
    {
      id: 'desktop', device: 'desktop', crop: [24, 0, 1654, 630], margin: 40, display: 820,
      exclusions: [{ shape: 'circle', cx: 260, cy: 650, r: 215, label: 'avatar' }],
      ...assumption('Desktop frame and avatar overlap estimated for the current Page layout.'),
    },
    {
      id: 'mobile', device: 'mobile', crop: [291, 0, 1120, 630], margin: 40, display: 400,
      exclusions: [
        { shape: 'circle', cx: 490, cy: 650, r: 240, label: 'avatar' },
        { shape: 'rect', x: 291, y: 0, w: 1120, h: 90, label: 'app controls' },
      ],
      ...assumption('Mobile crop and overlays estimated for the current Page layout.'),
    },
  ],
  // 1235 × 338 at 2048 × 1152, scaled by 1.25 and rounded inward.
  youtube: [
    {
      id: 'mobile', device: 'mobile', crop: [509, 509, 1542, 422], margin: 0, display: 400,
      exclusions: [], ...requirement(docs.youtubeBranding),
    },
    {
      id: 'desktop', device: 'desktop', crop: [0, 509, 2560, 422], margin: 0, display: 1280,
      exclusions: [], ...assumption('Full-width desktop band estimated from the safe area height.', 'medium'),
    },
    {
      id: 'tv', device: 'tv', crop: [0, 0, 2560, 1440], margin: 0, display: 1920,
      exclusions: [], ...recommendation(docs.youtubeBranding),
    },
  ],
};
const studio = {
  url: 'https://studio.youtube.com/',
  profile: ['Apri YouTube Studio con l’account proprietario.', 'Vai a Personalizzazione, poi Profilo.'],
};
const manual = (url, ...steps) => ({ url, steps });
const facebookSteps = (...steps) =>
  manual('https://www.facebook.com/pages/?category=your_pages',
    'Passa alla Pagina con un profilo che può modificarla.', 'Apri Modifica nella Pagina.', ...steps);
const instagramSteps = (step) =>
  manual('https://www.instagram.com/accounts/edit/', 'Apri Modifica profilo con l’account professionale.', step);
const xSteps = (step) =>
  manual('https://x.com/settings/profile', 'Apri Modifica profilo con l’account corretto.', step, 'Salva.');
const tiktokSteps = (step) =>
  manual('https://www.tiktok.com/', 'Apri il profilo nell’app TikTok.', 'Tocca Modifica profilo.', step);
const studioSteps = (step) => manual(studio.url, ...studio.profile, step, 'Seleziona Pubblica.');

// Uppercase entries are Page tasks. A photo is uploaded before it is selected.
const facebookPhoto = ['MANAGE', 'CREATE_CONTENT', 'pages_manage_posts', 'pages_read_engagement', 'pages_show_list'];
const facebookDetails = {
  write: 'api', switch: 'META_PROFILE_WRITES', access: ['MANAGE'],
  evidence: unverified('Meta documents the parameter and the MANAGE task, but not the login permission for this field.', docs.facebookPage, docs.facebookManage),
};
const xWrite = {
  write: 'api', switch: 'X_PROFILE_WRITES',
  evidence: unverified('X does not document profile updates in the current API reference. The v1.1 methods depend on the plan.', docs.xPricing),
};
const field = (label, options) => ({ label, required: false, read: 'api', write: 'manual', ...options });
function linkedinRules(page) {
  const provider = page ? 'linkedin-page' : 'linkedin';
  const source = page ? docs.linkedinPage : docs.linkedinMember;
  const images = page ? docs.linkedinImages : docs.linkedinCover;
  const steps = (task) => page
    ? manual('https://www.linkedin.com/company/', 'Apri la Pagina del confronto come amministratore. Verifica nome e indirizzo della Pagina.', task, 'Salva e ricontrolla la Pagina pubblica.')
    : manual('https://www.linkedin.com/in/me/', 'Apri il tuo profilo personale. Verifica che sia quello del confronto.', task, 'Salva e ricontrolla il profilo.');
  const canvas = page ? [1512, 256] : [1584, 396];
  const [w, h] = canvas;
  const assumed = assumption('Verifica il limite nell’editor LinkedIn prima di salvare.', 'medium');
  return {
    label: page ? 'LinkedIn · Pagina aziendale' : 'LinkedIn · Profilo personale',
    accountType: page ? 'page' : 'profile', providers: [provider], sources: [source, images],
    ...(page ? { creationUrl: 'https://www.linkedin.com/company/setup/new/' } : {}),
    appAccess: { [provider]: source },
    cost: { charged: false, note: 'Rate limits apply.', source },
    fields: {
      name: field('Nome', { required: true, targetOptional: !page,
        manual: steps(page ? 'In Modifica Pagina verifica il nome.' : 'Verifica nome e cognome della persona.') }),
      ...(page ? {
        handle: field('URL personalizzato', { targetOptional: true, manual: steps('Controlla l’URL pubblico della Pagina. Cambialo solo se sono stati verificati i link esistenti.') }),
        url: field('Indirizzo della Pagina', { required: true, targetOptional: true, derived: true }),
      } : {}),
      avatar: field(page ? 'Logo' : 'Foto del profilo', {
        required: true, image: true, targetOptional: !page, manual: steps(page ? 'In Modifica Pagina sostituisci il logo con avatar.png.' : 'Usa una foto personale e verifica il ritaglio.'),
      }),
      cover: field('Copertina', { required: true, image: true, read: 'unsupported',
        manual: steps('Modifica la copertina, carica il file fornito e verifica il ritaglio su telefono e computer.') }),
      bio: field(page ? 'Slogan' : 'Sommario', {
        required: true, read: page ? 'api' : 'unsupported', limit: text(page ? 120 : 220, 'characters', assumed),
        manual: steps(page ? 'In Modifica Pagina aggiorna lo slogan.' : 'Modifica il sommario nell’introduzione del profilo.'),
      }),
      description: field('Informazioni', {
        required: true, read: page ? 'api' : 'unsupported', limit: text(page ? 2000 : 2600, 'characters', assumed),
        manual: steps('In Informazioni aggiorna la descrizione.'),
      }),
      website: field('Sito web', {
        required: page, link: true, read: page ? 'api' : 'unsupported',
        manual: steps(page ? 'Modifica il sito web della Pagina.' : 'Inserisci il sito nelle informazioni di contatto.'),
      }),
    },
    avatar: page ? { ...square(400, recommendation(images)), min: [268, 268] }
      : square(800, assumption('Dimensioni di lavoro per la foto personale.')),
    cover: {
      canvas, min: canvas, ...recommendation(images),
      views: ['desktop', 'mobile'].map((device) => ({
        id: device, device, crop: device === 'desktop' ? [0, 0, w, h] : [w / 4, 0, w / 2, h],
        margin: 14, display: device === 'desktop' ? 800 : 400,
        exclusions: [{ shape: 'circle', cx: device === 'desktop' ? 165 : w / 4 + 86, cy: h, r: 118, label: 'avatar' }],
        ...assumption('Il taglio e la sovrapposizione dell’immagine sono stimati. Controlla entrambe le anteprime.'),
      })),
      exports: [{ name: 'cover.png', format: 'png', maxBytes: page ? 3000000 : 8000000 }],
    },
  };
}
const platforms = {
  linkedin: linkedinRules(false),
  'linkedin-page': linkedinRules(true),
  facebook: {
    label: 'Facebook', accountType: 'page', providers: ['facebook'], sources: [docs.facebookPage, docs.facebookManage], errors: docs.facebookErrors,
    appAccess: { facebook: docs.metaAccess },
    cost: { charged: false, note: 'No charge per request is documented. Rate limits apply.', source: docs.facebookPage },
    fields: {
      name: field('Nome', {
        required: true, basis: requirement(docs.facebookPage),
        manual: facebookSteps('Aggiorna il nome. Facebook può chiedere una revisione.'),
      }),
      handle: field('Nome utente', {
        required: true, targetOptional: true,
        manual: facebookSteps('Aggiorna il nome utente solo dopo una decisione separata: i link esistenti possono interrompersi.'),
      }),
      url: field('Indirizzo della Pagina', { required: true, targetOptional: true, derived: true }),
      avatar: field('Immagine profilo', {
        required: true, image: true, write: 'api', access: facebookPhoto,
        evidence: documented(docs.facebookPicture, docs.facebookPhotos), basis: requirement(docs.facebookPicture),
        manual: facebookSteps('Sostituisci l’immagine del profilo con il file avatar.png.'),
      }),
      cover: field('Copertina', {
        required: true, image: true, write: 'api', switch: 'META_PROFILE_WRITES', access: [...facebookPhoto, 'business_management'],
        evidence: unverified('Meta asks for EDIT_PROFILE and business_management. EDIT_PROFILE is missing from its current list of Page tasks.', docs.facebookPage, docs.facebookPhotos),
        basis: requirement(docs.facebookPage),
        manual: facebookSteps('Sostituisci la copertina con il file fornito e controllala su desktop e telefono.'),
      }),
      // Two separate texts. The API calls them about and description. A counter in the
      // Page editor can differ from the API, so no step identifies a field by length.
      bio: field('Bio', {
        ...facebookDetails, required: true, provider: 'about',
        limit: text(100, 'characters', { ...requirement(docs.facebookPage), scope: 'api', note: 'Documented for the about field of the API. The Page editor can accept a different length.' }),
        manual: manual('https://www.facebook.com/pages/?category=your_pages',
          'Passa alla Pagina con un profilo che può modificarla.',
          'Apri Informazioni (About), poi la sezione introduttiva (Intro). In Bio scegli Modifica bio (Edit bio). I nomi possono cambiare con la lingua.',
          'Controlla che il campo contenga il testo attuale indicato nel confronto. Se è diverso, fermati e rileggi il profilo.',
          'Sostituisci solo la bio e salva. Le Informazioni aggiuntive sono un campo separato: lasciale come sono.'),
      }),
      description: field('Informazioni aggiuntive', {
        ...facebookDetails, provider: 'description', basis: requirement(docs.facebookPage),
        manual: facebookSteps('Apri Informazioni aggiuntive (Additional Information).', 'Sostituisci solo questo testo. La bio è un campo separato: lasciala com’è.'),
      }),
      website: field('Sito web', {
        ...facebookDetails, required: true, link: true, links: 'many', provider: 'website', basis: requirement(docs.facebookPage),
        manual: facebookSteps('Inserisci l’indirizzo nel campo Sito web e aprilo da telefono.'),
      }),
      category: field('Categoria', {
        required: true, targetOptional: true,
        manual: facebookSteps('Verifica la categoria della Pagina.'),
      }),
      action: field('Pulsante di azione', {
        link: true, basis: requirement(docs.facebookPage),
        manual: facebookSteps('Imposta la destinazione del pulsante di azione.'),
      }),
    },
    avatar: square(720, recommendation(docs.facebookImages)),
    cover: {
      canvas: [1702, 630], min: [400, 150], ...recommendation(docs.facebookImages), views: views.facebook,
      exports: [
        { name: 'cover.png', format: 'png' },
        { name: 'cover-851x315.jpg', format: 'jpeg', width: 851, height: 315, maxBytes: 100000,
          note: 'Caricamento rapido consigliato da Meta. Confronta le lettere con il PNG.' },
      ],
    },
  },
  instagram: {
    label: 'Instagram', accountType: 'professional', providers: ['instagram', 'instagram-standalone'], sources: [docs.instagramUser],
    appAccess: { instagram: docs.metaAccess, 'instagram-standalone': docs.metaAccess },
    cost: { charged: false, note: 'No charge per request is documented. Rate limits apply.', source: docs.instagramUser },
    fields: {
      name: field('Nome', { required: true, manual: instagramSteps('Aggiorna il nome visualizzato.') }),
      handle: field('Nome utente', {
        required: true, targetOptional: true,
        manual: instagramSteps('Aggiorna il nome utente solo dopo una decisione separata: i link esistenti possono interrompersi.'),
      }),
      url: field('Indirizzo del profilo', { required: true, targetOptional: true, derived: true }),
      avatar: field('Immagine profilo', { required: true, image: true, manual: instagramSteps('Sostituisci la foto con il file avatar.png.') }),
      bio: field('Bio', {
        required: true, preview: { width: 38, collapsed: 4 }, textLink: false,
        limit: text(150, 'utf16', assumption('Limite indicato dall’interfaccia di Instagram.', 'medium')),
        manual: instagramSteps('Incolla la bio e controlla gli a capo prima di salvare.'),
      }),
      website: field('Primo link', {
        // The API returns only the first of the links shown on the profile.
        required: true, link: true, links: 'first', basis: requirement(docs.instagramUser),
        manual: instagramSteps('In Link, imposta questo indirizzo come primo link e verifica il titolo.'),
      }),
      category: field('Visibilità della categoria', { read: 'unsupported', targetOptional: true, manual: instagramSteps('Verifica se la categoria deve essere visibile.') }),
    },
    avatar: square(720, assumption('Dimensione prudente per una resa nitida.', 'medium')),
  },
  x: {
    label: 'X', accountType: 'profile', providers: ['x'], sources: [docs.xUser, docs.xProfile], errors: docs.xErrors,
    appAccess: { x: docs.xErrors },
    cost: { charged: true, read: '$0.010 per profile returned', write: null, checkedAt, source: docs.xPricing,
      note: 'X lists a price for user reads and none for profile updates. Check the Developer Console before use.' },
    // Every API request can be charged, so none is sent without paidChannelIds.
    paid: { source: docs.xPricing, note: 'X charges each profile read and each write request.' },
    fields: {
      name: field('Nome', {
        ...xWrite, required: true, limit: text(50, 'x-weighted', assumption('Limite dell’interfaccia di X.', 'medium')),
        manual: xSteps('Aggiorna il nome.'),
      }),
      handle: field('Nome utente', {
        required: true, targetOptional: true,
        manual: manual('https://x.com/settings/screen_name', 'Aggiorna il nome utente solo dopo una decisione separata: i link esistenti possono interrompersi.'),
      }),
      url: field('Indirizzo del profilo', { required: true, targetOptional: true, derived: true }),
      avatar: field('Immagine profilo', { ...xWrite, required: true, image: true, manual: xSteps('Sostituisci la foto profilo con avatar.png.') }),
      cover: field('Immagine di copertina', {
        ...xWrite, required: true, image: true,
        manual: xSteps('Sostituisci la copertina con cover.png senza modificare il ritaglio.'),
      }),
      bio: field('Bio', {
        ...xWrite, required: true, textLink: true, limit: text(160, 'x-weighted', requirement(docs.xProfile)),
        manual: xSteps('Incolla la bio.'),
      }),
      website: field('Sito web', { ...xWrite, required: true, link: true, limit: text(100, 'characters', assumption('Limite del metodo v1.1 usato in passato da X.')), manual: xSteps('Inserisci l’indirizzo nel campo Sito web.') }),
    },
    avatar: square(400, recommendation(docs.xProfile)),
    cover: {
      canvas: [1500, 500], min: [1500, 500], ...recommendation(docs.xImages), views: views.x,
      exports: [{ name: 'cover.png', format: 'png', maxBytes: 5000000 }],
    },
  },
  tiktok: {
    label: 'TikTok', accountType: 'business', providers: ['tiktok-business', 'tiktok'], sources: [docs.tiktokBusiness, docs.tiktokDisplay],
    appAccess: { 'tiktok-business': docs.tiktokBusiness, tiktok: docs.tiktokDisplay },
    cost: { charged: false, note: 'No charge per request is documented. Rate limits apply.', source: docs.tiktokBusiness },
    fields: {
      name: field('Nome', { required: true, manual: tiktokSteps('Aggiorna il nome.') }),
      handle: field('Nome utente', {
        required: true, targetOptional: true,
        manual: tiktokSteps('Aggiorna il nome utente solo dopo una decisione separata: i link esistenti possono interrompersi.'),
      }),
      url: field('Indirizzo del profilo', { required: true, targetOptional: true, derived: true }),
      avatar: field('Immagine profilo', { required: true, image: true, manual: tiktokSteps('Sostituisci la foto con avatar.png.') }),
      bio: field('Bio', {
        required: true, preview: { width: 40, lines: 2 }, textLink: false,
        evidence: documented(docs.tiktokBusiness, docs.tiktokDisplay),
        limit: text(80, 'utf16', assumption('Limite indicato dall’interfaccia di TikTok.', 'medium')),
        manual: tiktokSteps('Incolla la bio e verifica che resti su due righe.'),
      }),
      website: field('Link al sito', {
        link: true, read: 'unsupported', eligibility: true, basis: requirement(docs.tiktokLinks),
        manual: tiktokSteps('Se Link è disponibile, inserisci l’indirizzo e verifica che sia cliccabile. TikTok lo riserva agli account aziendali verificati o con almeno 1.000 follower.'),
      }),
    },
    avatar: square(720, assumption('Dimensione prudente per una resa nitida.', 'medium')),
  },
  youtube: {
    label: 'YouTube', accountType: 'channel', providers: ['youtube'], sources: [docs.youtubeUpdate, docs.youtubeProfile], errors: docs.youtubeErrors,
    appAccess: { youtube: docs.youtubeErrors },
    cost: { charged: false, quota: { read: 1, description: 50, cover: 50 }, checkedAt, source: docs.youtubeQuota,
      note: 'Free within the daily quota of the Google project.' },
    fields: {
      name: field('Nome del canale', { required: true, basis: requirement(docs.youtubeUpdate), manual: studioSteps('Aggiorna il nome.') }),
      handle: field('Handle', {
        required: true, targetOptional: true,
        manual: studioSteps('Aggiorna l’handle solo dopo una decisione separata: i link esistenti possono interrompersi.'),
      }),
      url: field('Indirizzo del canale', { required: true, targetOptional: true, derived: true }),
      avatar: field('Immagine profilo', {
        required: true, image: true, basis: requirement(docs.youtubeBranding),
        manual: studioSteps('In Immagine, scegli Cambia e carica avatar.png.'),
      }),
      cover: field('Banner', {
        required: true, image: true, write: 'api', evidence: documented(docs.youtubeBanner), basis: requirement(docs.youtubeBanner),
        manual: studioSteps('In Immagine banner, scegli Cambia e carica cover.png.'),
      }),
      description: field('Descrizione', {
        required: true, write: 'api', evidence: documented(docs.youtubeUpdate), limit: text(1000, 'utf16', requirement(docs.youtubeUpdate)),
        manual: studioSteps('Incolla la descrizione.'),
      }),
      website: field('Link del canale', {
        required: true, link: true, links: 'first', read: 'unsupported', basis: recommendation(docs.youtubeProfile),
        manual: studioSteps('In Link, aggiungi titolo e indirizzo come primo collegamento.'),
      }),
    },
    avatar: square(800, recommendation(docs.youtubeBranding)),
    cover: {
      canvas: [2560, 1440], min: [2048, 1152], ...requirement(docs.youtubeBanner), views: views.youtube,
      exports: [{ name: 'cover.png', format: 'png', maxBytes: 6 * 1024 * 1024 }],
    },
  },
};
function platformFor(provider) {
  return Object.keys(platforms).find((key) => platforms[key].providers.includes(provider));
}
function age(now = Date.now()) {
  const days = Math.max(0, Math.floor((now - Date.parse(checkedAt)) / 86400000));
  return { checkedAt, ageDays: days, stale: days > maxAgeDays };
}
function registry(platform) {
  return {
    version, ...age(), maxAgeDays, evidenceMaxAgeDays,
    platforms: platform ? { [platform]: platforms[platform] } : platforms,
  };
}
// Official pages behind the read or write answer for one field.
function sources(platform, key) {
  const { evidence, basis } = platforms[platform].fields[key];
  return [...new Set([...(evidence?.sources || []), ...(basis?.source ? [basis.source] : []), ...platforms[platform].sources])];
}
module.exports = { version, maxAgeDays, evidenceMaxAgeDays, campaignKeys, platforms, sources, docs, platformFor, age, registry };
