const fs = require('node:fs');
const assert = require('node:assert/strict');

module.exports = function installMcp(file) {
  const source = fs.readFileSync(file, 'utf8');
  const marker = '        ...agentTools,';
  assert.equal(source.split(marker).length, 2, 'Unexpected MCP tool registry');
  assert.ok(
    source.includes('const async_storage_1 = require("./async.storage");')
  );
  fs.writeFileSync(
    file,
    source.replace(
      marker,
      marker +
        '\n        ...require("/opt/postiz-railway/hub/server.cjs").mcpTools(app, async_storage_1.getAuth),'
    )
  );
};
