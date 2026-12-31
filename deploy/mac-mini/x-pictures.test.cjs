const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const sharp = require('sharp');
const { XProvider } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/integrations/social/x.provider');

const noise = (width, height, channels = 3) =>
  sharp(randomBytes(width * height * channels), { raw: { width, height, channels } });
const pixels = (file) => sharp(file).ensureAlpha().raw().toBuffer();

// What X receives when a file of the library is attached to a post or an article
async function sent(path, file, article) {
  const provider = new XProvider();
  provider.readOrFetch = async () => file;
  const uploads = [];
  const client = {
    v2: {
      uploadMedia: async (buffer, options) => {
        uploads.push({ buffer, type: options.media_type });
        return 'media';
      },
    },
  };
  const { media, processingIds } = await provider.uploadMediaEntries(
    client,
    [{ id: 'post', media: [{ path }] }],
    article,
  );
  assert.deepEqual([media, processingIds], [{ post: ['media'] }, []]);
  assert.equal(uploads.length, 1);
  const [{ buffer, type }] = uploads;
  const { format, width, height, pages } = await sharp(buffer, { animated: true }).metadata();
  assert.equal(type, 'image/' + format);
  return { buffer, format, width, height, pages };
}

test('X receives a phone photo upright, in full color and within its limits', async () => {
  const photo = await noise(3000, 2400).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const { buffer, ...picture } = await sent('photo.jpg', photo);
  assert.deepEqual(picture, { format: 'jpeg', width: 2048, height: 2560, pages: undefined });
  assert.ok(buffer.length < 5e6, String(buffer.length));
  const corner = await pixels(
    await sharp(buffer).extract({ left: 0, top: 0, width: 100, height: 100 }).png().toBuffer(),
  );
  const colors = new Set(Array.from({ length: 1e4 }, (_, i) => corner.readUInt32BE(i * 4)));
  assert.ok(colors.size > 256, String(colors.size));
});

test('X receives a small PNG untouched and a heavy one as JPEG', async () => {
  const logo = await noise(300, 200, 4).png().toBuffer();
  const small = await sent('logo.png?version=2', logo);
  assert.deepEqual([small.format, small.width, small.height], ['png', 300, 200]);
  assert.deepEqual(await pixels(small.buffer), await pixels(logo));

  const heavy = await sent('heavy.png', await noise(2048, 2048).png().toBuffer());
  assert.equal(heavy.format, 'jpeg');
  assert.ok(heavy.buffer.length < 5e6, String(heavy.buffer.length));
});

test('X receives an animated GIF as it moves, and articles only JPEG on white', async () => {
  const frame = (background, channels = 3) =>
    sharp({ create: { width: 30, height: 20, channels, background } }).png().toBuffer();
  const frames = await Promise.all(['#c00', '#0c0', '#00c'].map((color) => frame(color)));
  const gif = await sharp(frames, { join: { animated: true } }).gif().toBuffer();
  const moving = await sent('moving.gif', gif);
  assert.deepEqual([moving.format, moving.width, moving.pages], ['gif', 1000, 3]);

  assert.equal((await sent('moving.gif', gif, true)).format, 'jpeg');
  const article = await sent('empty.png', await frame('#00000000', 4), true);
  assert.equal(article.format, 'jpeg');
  assert.ok((await pixels(article.buffer)).every((value) => value > 250));
});
