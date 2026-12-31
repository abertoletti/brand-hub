const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  bannerSvg,
  cleanBrand,
  fail,
  platforms,
  text,
} = require('./domain.cjs');
const { revision, room } = require('./usage.cjs');
const roles = ['logo', 'photo', 'cover'];
const maxBytes = 10 * 1024 * 1024;

function createStore(db, sharp, uploadDir) {
  async function list(org, kind, brandId, client = db) {
    if (brandId)
      return client.$queryRawUnsafe(
        "SELECT id,version,data FROM brand_hub.documents WHERE org_id=$1 AND kind=$2 AND data->>'brandId'=$3 ORDER BY updated_at DESC",
        org,
        kind,
        brandId
      );
    return client.$queryRawUnsafe(
      'SELECT id,version,data FROM brand_hub.documents WHERE org_id=$1 AND kind=$2 ORDER BY updated_at DESC',
      org,
      kind
    );
  }
  async function get(org, id, kind, client = db) {
    const [row] = await client.$queryRawUnsafe(
      'SELECT id,version,data FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind=$3',
      org,
      id,
      kind
    );
    if (!row) fail('Elemento non trovato.', 404);
    return row;
  }
  async function save(org, id, kind, data, version, client = db) {
    if (!id) {
      id = randomUUID();
      await client.$executeRawUnsafe(
        'INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)',
        org,
        id,
        kind,
        JSON.stringify(data)
      );
      return { id, version: 1, data };
    }
    if (!Number.isInteger(version))
      fail('Versione mancante. Ricarica la pagina.', 409);
    const count = await client.$executeRawUnsafe(
      'UPDATE brand_hub.documents SET data=$1::jsonb,version=version+1,updated_at=now() WHERE org_id=$2 AND id=$3 AND kind=$4 AND version=$5',
      JSON.stringify(data),
      org,
      id,
      kind,
      version
    );
    if (!count)
      fail(
        'Questo elemento è stato modificato. Ricarica prima di salvare.',
        409
      );
    return { id, version: version + 1, data };
  }
  // Insert under a known ID. Returns null when another request created it first.
  async function create(org, id, kind, data, client = db) {
    const count = await client.$executeRawUnsafe(
      'INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(org_id,id) DO NOTHING',
      org,
      id,
      kind,
      JSON.stringify(data)
    );
    return count ? { id, version: 1, data } : null;
  }
  // Replace a cached observation. User-edited documents use save and a version.
  function put(org, id, kind, data, client = db) {
    return client.$executeRawUnsafe(
      'INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(org_id,id) DO UPDATE SET data=EXCLUDED.data,version=brand_hub.documents.version+1,updated_at=now() WHERE brand_hub.documents.kind=EXCLUDED.kind',
      org,
      id,
      kind,
      JSON.stringify(data)
    );
  }
  async function channels(org) {
    const rows = await db.integration.findMany({
      where: { organizationId: org, deletedAt: null, inBetweenSteps: false },
      // Without it the order changes every time a login is refreshed.
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        customName: true,
        providerIdentifier: true,
        internalId: true,
        disabled: true,
        refreshNeeded: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return rows.map(({ createdAt, updatedAt, ...row }) => ({
      ...row,
      version: revision({ createdAt, updatedAt }),
    }));
  }
  function createBrand(org, input) {
    return locked(org, async (tx) => {
      await room(tx, org, { brands: 1 });
      return save(
        org,
        null,
        'brand',
        cleanBrand({ ...input, logoId: '', channelIds: [] }),
        undefined,
        tx
      );
    });
  }
  // Serialize with the credential assignment and discovery import routes.
  function locked(org, fn) {
    return db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        org
      );
      const brands = await tx.$queryRawUnsafe(
        "SELECT id,version,data FROM brand_hub.documents WHERE org_id=$1 AND kind='brand' FOR UPDATE",
        org
      );
      return fn(tx, brands);
    });
  }
  // Deletions take the same lock, so a private image stays while fn records its use.
  function useAssets(org, brandId, ids, fn) {
    return locked(org, async (tx) => {
      for (const id of new Set(ids))
        if ((await get(org, id, 'asset', tx)).data.brandId !== brandId)
          fail('Elemento non trovato.', 404);
      return fn(tx);
    });
  }
  function updateBrand(org, id, version, patch) {
    return locked(org, async (tx, brands) => {
      const current = brands.find((b) => b.id === id);
      if (!current) fail('Brand non trovato.', 404);
      const data = cleanBrand({ ...current.data, ...patch });
      if (data.logoId) {
        const [logo] = await tx.$queryRawUnsafe(
          "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND kind='asset' AND id=$2 AND data->>'brandId'=$3",
          org,
          data.logoId,
          id
        );
        if (!logo) fail('Il logo deve appartenere a questo brand.');
      }
      if (patch.channelIds) {
        const available = await tx.integration.findMany({
          where: {
            id: { in: data.channelIds },
            organizationId: org,
            deletedAt: null,
            inBetweenSteps: false,
          },
          select: { id: true },
        });
        if (available.length !== data.channelIds.length)
          fail('Un canale selezionato non è disponibile.');
        if (
          brands.some(
            (b) =>
              b.id !== id &&
              b.data.channelIds.some((c) => data.channelIds.includes(c))
          )
        )
          fail('Canale già assegnato.', 409);
      }
      return save(org, id, 'brand', data, version, tx);
    });
  }
  function assign(org, { channelId, previousBrandId, brandId }) {
    return locked(org, async (tx, brands) => {
      const channel = await tx.integration.findFirst({
        where: {
          id: channelId,
          organizationId: org,
          deletedAt: null,
          inBetweenSteps: false,
        },
        select: { id: true },
      });
      if (!channel) fail('Canale non disponibile.', 404);
      const owners = brands.filter((b) =>
        b.data.channelIds.includes(channelId)
      );
      const owner = owners[0],
        target = brands.find((b) => b.id === brandId);
      if (owners.length > 1 || (owner?.id ?? null) !== previousBrandId)
        fail('Associazione cambiata. Rileggi i canali.', 409);
      if (brandId && !target) fail('Brand non trovato.', 404);
      if (target !== owner) {
        if (target && target.data.channelIds.length >= 40)
          fail('Limite di 40 canali raggiunto.');
        if (owner)
          await save(
            org,
            owner.id,
            'brand',
            {
              ...owner.data,
              channelIds: owner.data.channelIds.filter((c) => c !== channelId),
            },
            owner.version,
            tx
          );
        if (target)
          await save(
            org,
            target.id,
            'brand',
            {
              ...target.data,
              channelIds: [...target.data.channelIds, channelId],
            },
            target.version,
            tx
          );
      }
      return { channelId, previousBrandId, brandId };
    });
  }
  async function asset(org, id) {
    const row = await get(org, id, 'asset');
    return { ...row, file: path.join(uploadDir, row.id + '.png') };
  }
  async function artwork(org, brand, kind) {
    if (kind === 'avatar') {
      if (!brand.logoId)
        fail('Carica e scegli un logo prima di esportare l’avatar.');
      const logo = await asset(org, brand.logoId);
      return sharp(logo.file)
        .resize(800, 800, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer();
    }
    let image = sharp(Buffer.from(bannerSvg(brand)));
    if (brand.logoId) {
      const logo = await asset(org, brand.logoId);
      const buffer = await sharp(logo.file)
        .resize(280, 280, { fit: 'contain', background: '#ffffff00' })
        .png()
        .toBuffer();
      image = image.composite([{ input: buffer, left: 650, top: 580 }]);
    }
    return image.png().toBuffer();
  }
  async function uploadAsset(org, brandId, name, role, buffer) {
    await get(org, brandId, 'brand');
    if (!buffer.length || buffer.length > maxBytes)
      fail('Immagine vuota o superiore a 10 MB.');
    let result;
    try {
      const image = sharp(buffer, { limitInputPixels: 25000000 });
      if (!['png', 'jpeg', 'webp'].includes((await image.metadata()).format))
        throw Error();
      result = await image
        .rotate()
        .resize({
          width: 4096,
          height: 4096,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .png()
        .toBuffer({ resolveWithObject: true });
    } catch {
      fail('Immagine non valida. Usa PNG, JPEG o WebP fino a 25 megapixel.');
    }
    const id = randomUUID(),
      file = path.join(uploadDir, id + '.png');
    const data = {
      brandId,
      name: text(name, 150),
      role: roles.includes(role) ? role : 'photo',
      width: result.info.width,
      height: result.info.height,
    };
    await fs.writeFile(file, result.data, { flag: 'wx' });
    try {
      await db.$executeRawUnsafe(
        'INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)',
        org,
        id,
        'asset',
        JSON.stringify(data)
      );
    } catch (error) {
      await fs.unlink(file);
      throw error;
    }
    return { id, version: 1, data };
  }
  function saveContent(org, input) {
    // Serialize older clients' edits with conversions that archive their draft.
    return locked(org, (tx) => saveLegacyContent(org, input, tx));
  }
  async function saveLegacyContent(org, input, tx) {
    const { id, version, brandId } = input;
    await get(org, brandId, 'brand', tx);
    const previous = id ? await get(org, id, 'content', tx) : null;
    if (previous && previous.data.brandId !== brandId) fail('Brand non valido.');
    if (previous?.data.editorial)
      fail('Usa la scheda episodio per modificare l’idea.', 409);
    if (id && await store.plan.isSource(org, brandId, id, tx))
      fail('La proposta originale è archiviata.', 409);
    const seriesId = input.seriesId ?? previous?.data.seriesId;
    if (seriesId && (await get(org, seriesId, 'series', tx)).data.brandId !== brandId)
      fail('Rubrica di un altro brand.');
    const plannedFor = previous?.data.plannedFor;
    const title = text(input.title, 150);
    if (!title) fail('Inserisci un titolo.');
    const variants = {};
    for (const platform of platforms)
      if (input.variants?.[platform])
        variants[platform] = {
          title: text(input.variants[platform].title, 150),
          text: text(input.variants[platform].text, 5000),
        };
    return save(
      org,
      id,
      'content',
      { brandId, title, body: text(input.body, 5000), variants, ...(seriesId ? { seriesId } : {}), ...(plannedFor ? { plannedFor } : {}) },
      version,
      tx
    );
  }
  const store = {
    list,
    get,
    save,
    create,
    put,
    uploadDir,
    channels,
    createBrand,
    updateBrand,
    useAssets,
    assign,
    asset,
    artwork,
    uploadAsset,
    saveContent,
  };
  store.plan = require('./plan.cjs').createPlan(db, store);
  return store;
}
module.exports = { createStore, roles, maxBytes };
