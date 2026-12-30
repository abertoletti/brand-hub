const assert = require('node:assert/strict');
const test = require('node:test');
const { ESLint } = require('eslint');

test('Next runs the import, React and accessibility rules with ESLint 10', async () => {
  const [result] = await new ESLint().lintText(
    'export default [<img src="/icon.png" />];',
    { filePath: 'apps/frontend/src/components/fixture.tsx' }
  );
  const rules = result.messages.map((message) => message.ruleId);
  for (const rule of [
    'import/no-anonymous-default-export',
    'react/jsx-key',
    'jsx-a11y/alt-text',
  ]) {
    assert.ok(rules.includes(rule), `Expected ${rule} in ${rules.join(', ')}`);
  }
});
