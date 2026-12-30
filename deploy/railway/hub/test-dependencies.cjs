// The image installs packages in /app and runs Hub tests from /opt.
module.exports = require('node:fs').existsSync('/app/package.json')
  ? require('node:module').createRequire('/app/package.json')
  : require;
