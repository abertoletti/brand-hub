const access = require('./access.cjs');
const { transfers } = require('./permissions.cjs');
const { roles, maxBytes } = require('./store.cjs');
const { mediaKind } = require('./public/plan-model.js');

// Mastra 2 serializes tool outputs to JSON by default. Only these tools
// return native MCP image blocks with a separate metadata object.
const toolResult = {
  transform({ toolName, output, result }) {
    if (result.isError || !['brandAssetPreview', 'brandProfileImage'].includes(toolName)) return;
    return {
      ...result,
      content: output.content,
      structuredContent: output.structuredContent,
    };
  },
};

function install({ app, db, store, dep, base, agentTools, wrap, profiles }, tools) {
  const root = base + '/libraries/nestjs-libraries/src';
  const { runWithContext } = require(root + '/chat/async.storage.js');
  const { MCPServer } = dep('@mastra/mcp');
  const bearer = (req) =>
    req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] || '';
  // Restricted keys never enter the workspace server or its unrestricted tools.
  app.use(
    '/mcp',
    wrap(async (req, res, next) => {
      const token = bearer(req);
      if (!token.startsWith('bh_')) return next();
      if (req.path !== '/' || req.method !== 'POST') return res.sendStatus(405);
      const auth = await access.resolve(db, token);
      if (!auth) return res.sendStatus(401);
      const selected = Object.fromEntries(
        Object.entries(tools).filter(([id]) => access.available(auth, id))
      );
      if (agentTools.integrationSchema && access.available(auth, 'integrationSchema'))
        selected.integrationSchema = agentTools.integrationSchema;
      const server = new MCPServer({
        name: 'Brand Folio MCP',
        version: access.version,
        legacy: 'stateless',
        toolResult,
        tools: selected,
      });
      const accept = 'application/json, text/event-stream';
      req.headers.accept = accept;
      const index = req.rawHeaders.findIndex(
        (v, i) => i % 2 === 0 && v.toLowerCase() === 'accept'
      );
      if (index >= 0) req.rawHeaders[index + 1] = accept;
      else req.rawHeaders.push('Accept', accept);
      return runWithContext({ requestId: auth.agent, auth }, () =>
        server.startHTTP({
          url: new URL('/mcp', process.env.NEXT_PUBLIC_BACKEND_URL),
          httpPath: '/mcp',
          req,
          res,
        })
      );
    })
  );
  const router = dep('express').Router();
  const multer = dep('multer');
  const privateImage = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 1 },
  }).single('file');
  router.use(
    wrap(async (req, res, next) => {
      const key = bearer(req);
      if (!key) return res.sendStatus(401);
      const auth = key.startsWith('bh_')
        ? await access.resolve(db, key)
        : await db.organization.findFirst({
            where: { apiKey: key, deletedAt: null },
            select: { id: true },
          });
      if (!auth) return res.sendStatus(401);
      req.brandAuth = auth;
      next();
    })
  );
  const requireTransfer = (operation) =>
    wrap(async (req, res, next) => {
      const auth = req.brandAuth;
      if (!transfers(auth)[operation] ||
          (auth.agent && !access.allowed(auth, req.params.id)))
        return res.sendStatus(403);
      await store.get(auth.id, req.params.id, 'brand');
      next();
    });
  require('./bing-files.cjs').mountUpload(
    { router, dep, wrap },
    require('./web.cjs').createWeb({ db, store, dep }).bing.imports,
    false,
    requireTransfer
  );
  router.get(
    '/brands/:id/profile-files/:ref/:name',
    requireTransfer('profileFiles'),
    wrap(async (req, res) => {
      const { id, ref, name } = req.params;
      require('./agent-profiles.cjs').sendFile(res, await profiles.file(req.brandAuth.id, id, ref, name));
    })
  );
  router.post(
    '/brands/:id/assets',
    requireTransfer('assets'),
    privateImage,
    wrap(async (req, res) => {
      if (!req.file || !roles.includes(req.body.role))
        return res
          .status(400)
          .json({ error: 'Usa logo, photo o cover e allega un file.' });
      res.json(
        await store.uploadAsset(
          req.brandAuth.id,
          req.params.id,
          req.file.originalname,
          req.body.role,
          req.file.buffer
        )
      );
    })
  );
  router.post(
    '/brands/:id/media',
    requireTransfer('media'),
    (req, res, next) => {
      const { streamUploadOptions } = require(root +
        '/upload/multer.stream.engine.js');
      multer(streamUploadOptions()).single('file')(req, res, next);
    },
    wrap(async (req, res) => {
      if (!req.file) return res.sendStatus(400);
      const { MediaService } = require(root +
        '/database/prisma/media/media.service.js');
      const file = req.file,
        org = req.brandAuth.id;
      const media = await app
        .get(MediaService, { strict: false })
        .saveFile(org, file.filename, file.path, file.originalname);
      await store.save(org, null, 'media', {
        brandId: req.params.id,
        mediaId: media.id,
      });
      res.json({ ...media, kind: mediaKind(media) });
    })
  );
  router.use((err, req, res, next) =>
    res
      .status(err.code === 'LIMIT_FILE_SIZE' ? 413 : err.status || 400)
      .json({
        error: err.status === 400 ? err.message : 'Caricamento non riuscito.',
      })
  );
  app.use('/brand-api/v1', router);
}
module.exports = { install, toolResult };
