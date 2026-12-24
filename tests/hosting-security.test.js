import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const firebase = JSON.parse(readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
const hosting = firebase.hosting;

test('hosting não publica código-fonte, docs, testes nem rules', () => {
  for (const pattern of ['docs/**', 'tests/**', 'src/**', 'ops/**', 'scripts/**',
    'Makefile', 'AGENTS.md', 'package.json', 'firestore.rules',
    'firestore.notifications.rules', '**/*.md']) {
    assert.ok(hosting.ignore.includes(pattern), `ignore deve conter ${pattern}`);
  }
});

test('hosting envia headers de segurança conservadores e CSP em report-only', () => {
  const global = hosting.headers.find(rule => rule.source === '**');
  assert.ok(global, 'regra global de headers existe');
  const byKey = Object.fromEntries(global.headers.map(h => [h.key, h.value]));
  assert.equal(byKey['X-Content-Type-Options'], 'nosniff');
  assert.equal(byKey['Referrer-Policy'], 'strict-origin-when-cross-origin');
  assert.equal(byKey['X-Frame-Options'], 'SAMEORIGIN');
  assert.match(byKey['Permissions-Policy'], /camera=\(\)/);
  assert.match(byKey['Content-Security-Policy-Report-Only'], /default-src 'self'/);
  assert.equal(byKey['Content-Security-Policy'], undefined, 'CSP ainda não é enforced');
});


test('build prepara Node >= 22 para o firebase-tools no GitHub Actions', () => {
  const makefile = readFileSync(new URL('../Makefile', import.meta.url), 'utf8');
  assert.match(makefile, /GITHUB_PATH/);
  assert.match(makefile, /nodejs\.org\/dist\/v\$\$NV\/node-v\$\$NV-linux-\$\$NARCH\.tar\.xz/);
  assert.match(makefile, /sha256sum -c/);
});
