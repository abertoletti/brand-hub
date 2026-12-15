const { test } = require('node:test');
const assert = require('node:assert/strict');
const { editorialCopy, paragraphs } = require('./composer.cjs');

test('An editorial draft stays plain text, including pasted markup and blank lines', () => {
  assert.equal(
    paragraphs('<b>Nota</b> & caffè\r\n\n🌲'),
    '<p>&lt;b&gt;Nota&lt;/b&gt; &amp; caffè</p><p></p><p>🌲</p>'
  );
  assert.equal(paragraphs(''), '');
});

test('Platform variants include aliases, keep the common body and use explicit YouTube titles only', () => {
  const keys = [
    'instagram',
    'instagram-standalone',
    'linkedin-page',
    'tiktok-business',
    'youtube',
    'x',
    'facebook',
  ];
  const row = {
    id: 'a',
    version: 2,
    data: {
      title: 'Private title',
      body: 'Shared',
      variants: {
        instagram: { text: 'Instagram', title: 'Hidden' },
        youtube: { title: 'Public title' },
        linkedin: { text: 'LinkedIn' },
        tiktok: { text: 'TikTok' },
        x: { text: '' },
      },
    },
  };
  const result = editorialCopy(
    row,
    keys.map((key) => ({ id: key, providerIdentifier: key }))
  );
  assert.equal(result.content, '<p>Shared</p>');
  assert.equal(result.overrides.instagram.content, '<p>Instagram</p>');
  assert.deepEqual(
    result.overrides['instagram-standalone'],
    result.overrides.instagram
  );
  assert.equal(result.overrides['linkedin-page'].content, '<p>LinkedIn</p>');
  assert.equal(result.overrides['tiktok-business'].content, '<p>TikTok</p>');
  assert.equal(result.overrides.youtube.youtubeTitle, 'Public title');
  assert.equal(result.overrides.youtube.content, '');
  assert.equal(result.overrides.x, undefined);
  assert.equal(result.overrides.facebook, undefined);
  assert.doesNotMatch(JSON.stringify(result.overrides), /Hidden|Private title/);
});
