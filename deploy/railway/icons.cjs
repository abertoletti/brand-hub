const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const appRequire = createRequire('/app/package.json');
const brandLogo = '/brand-hub-logo.svg';
async function installPublicIcons(frontend, svgPath) {
  const publicRoot = path.join(frontend, 'public');
  const icon = fs.readFileSync(svgPath);
  fs.writeFileSync(path.join(publicRoot, brandLogo.slice(1)), icon);
  const png = await appRequire('sharp')(icon).resize(32, 32).png().toBuffer();
  fs.writeFileSync(path.join(publicRoot, 'favicon.png'), png);
  fs.writeFileSync(path.join(publicRoot, 'postiz-fav.png'), png);
  const icoHeader = Buffer.from([0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0]);
  icoHeader.writeUInt32LE(png.length, 14);
  fs.writeFileSync(path.join(publicRoot, 'favicon.ico'), Buffer.concat([icoHeader, png]));
}

installPublicIcons('/app/apps/frontend', '/app/deploy/railway/hub/public/logo.svg').catch(error=>{console.error(error);process.exit(1)});
