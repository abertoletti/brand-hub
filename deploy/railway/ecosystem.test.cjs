const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { apps } = require('./ecosystem.config.cjs');

test('the image can start all three services directly through PM2', () => {
  assert.deepEqual(apps.map((app) => app.name), ['backend', 'orchestrator', 'frontend']);
  for (const app of apps) {
    const target = path.resolve(app.cwd, app.script);
    assert.ok(fs.existsSync(target), `Missing application entry point: ${target}`);
    assert.ok(app.node_args.includes('dotenv/config'));
    assert.equal(app.env.DOTENV_CONFIG_PATH, '/app/.env');
    assert.equal(app.instances, 1);
    assert.equal(app.autorestart, true);
  }
  assert.ok(require.resolve('/app/node_modules/dotenv/config'));
});
