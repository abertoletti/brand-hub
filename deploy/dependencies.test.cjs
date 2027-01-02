const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const test = require('node:test');

test('bounded Zod collections reject oversized input before parsing entries', async () => {
  const fromTransloadit = createRequire(require.resolve('transloadit'));
  const fromCopilot = createRequire(require.resolve('@copilotkit/shared'));
  for (const { z } of [
    require('zod'),
    fromTransloadit('zod'),
    fromCopilot('zod/v3'),
    await import('zod/v3'),
  ]) {
    let visits = 0;
    const item = z.string().refine(() => {
      visits++;
      return true;
    });
    for (const [schema, input] of [
      [z.array(item).max(1), ['a', 'b']],
      [z.array(item).length(1), ['a', 'b']],
      [z.set(item).max(1), new Set(['a', 'b'])],
    ]) {
      const result = await schema.safeParseAsync(input);
      assert.equal(result.success, false);
      assert.equal(result.error.issues[0].code, 'too_big');
      assert.equal(visits, 0);
    }
    assert.deepEqual(z.array(item).max(1).parse(['a']), ['a']);
    assert.equal(visits, 1);
  }
});

test('legacy SDKs can load their schemas and convert action parameters', async () => {
  const { isKnownRobot } = await import('transloadit');
  assert.ok(isKnownRobot('/image/resize'));
  const { BskyAgent } = require('@atproto/api');
  const agent = new BskyAgent({ service: 'https://example.test' });
  assert.equal(agent.service.host, 'example.test');

  const { getZodParameters } = require('@copilotkit/shared');
  const { zodToJsonSchema } = createRequire(require.resolve('@copilotkit/shared'))('zod-to-json-schema');
  const schema = getZodParameters([{ name: 'title', type: 'string', required: true }]);
  assert.equal(schema.safeParse({}).success, false);
  assert.equal(zodToJsonSchema(schema).properties.title.type, 'string');
});

test('Nest and CopilotKit can use their overridden dependencies', () => {
  const cli = createRequire(require.resolve('@nestjs/cli/package.json'));
  const copilot = createRequire(require.resolve('@copilotkit/react-core'));
  assert.ok(cli('minimatch').minimatch('src/main.ts', 'src/**/*.ts'));
  assert.match(copilot('katex').renderToString('x^2'), /katex-mathml/);
});

test('PM2 can read an ecosystem file and check the Node version', () => {
  const pm2 = createRequire(require.resolve('pm2/package.json'));
  const config = pm2('./lib/Common.js').parseConfig(
    'apps:\n  - name: example\n    script: ./app.js\n',
    'ecosystem.config.yaml',
  );
  assert.deepEqual(config.apps, [{ name: 'example', script: './app.js' }]);
  assert.ok(pm2('semver').satisfies(process.versions.node, '>=18'));
});

test('Sentry respects file patterns and exclusions when collecting build artifacts', async () => {
  const { globFiles } = require('@sentry/bundler-plugins/core');
  const files = await globFiles(['*.test.cjs'], {
    cwd: __dirname,
    absolute: false,
    ignore: ['lint.test.cjs'],
  });
  assert.ok(files.includes('dependencies.test.cjs'));
  assert.ok(!files.includes('lint.test.cjs'));
});
