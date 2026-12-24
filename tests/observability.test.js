const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/js/modules/observability.js'), 'utf8');

function createStorage(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); }
  };
}

function createScope(options = {}) {
  const listeners = new Map();
  let now = options.now ?? Date.parse('2026-12-24T12:00:00.000Z');
  const scope = {
    location: { pathname: '/index.html' },
    console: { info() {}, warn() {}, error() {} },
    crypto: { randomUUID: () => 'test-correlation-id' },
    navigator: options.navigator || {},
    localStorage: options.localStorage || createStorage(),
    Blob: class Blob { constructor(parts) { this.parts = parts; } },
    Date: class FakeDate extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    },
    addEventListener(name, handler) { listeners.set(name, handler); },
    dispatchEvent() {},
    CustomEvent: function CustomEvent(name, init) { this.type = name; this.detail = init && init.detail; }
  };
  if (options.monitoringEndpoint) scope.MUSIC_IDE_MONITORING_ENDPOINT = options.monitoringEndpoint;
  scope.window = scope;
  return { scope, listeners, advanceTime(ms) { now += ms; } };
}

function createWatchdogScope() {
  const { scope, listeners } = createScope();
  const ids = new Map();
  const rootClasses = new Set(['auth-pending']);
  let scheduled = null;
  let reloads = 0;
  let replacedWith = null;

  function makeNode(tagName) {
    const nodeListeners = new Map();
    const node = {
      tagName,
      id: '',
      type: '',
      textContent: '',
      style: { cssText: '' },
      children: [],
      setAttribute() {},
      addEventListener(name, handler) { nodeListeners.set(name, handler); },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); return child; },
      remove() { if (this.id) ids.delete(this.id); },
      trigger(name) { const handler = nodeListeners.get(name); if (handler) handler({ target: this }); }
    };
    return node;
  }

  const documentElement = makeNode('html');
  documentElement.classList = {
    contains(name) { return rootClasses.has(name); },
    add(name) { rootClasses.add(name); },
    remove(name) { rootClasses.delete(name); }
  };
  documentElement.appendChild = child => {
    documentElement.children.push(child);
    if (child.id) ids.set(child.id, child);
    return child;
  };

  scope.document = {
    documentElement,
    createElement: makeNode,
    getElementById(id) { return ids.get(id) || null; },
    querySelector() { return null; },
    head: { appendChild() {} }
  };
  scope.setTimeout = callback => { scheduled = callback; return 1; };
  scope.clearTimeout = () => { scheduled = null; };
  scope.location = {
    pathname: '/module.html',
    search: '?section=schedules',
    hash: '',
    reload() { reloads += 1; },
    replace(value) { replacedWith = value; }
  };
  scope.sessionStorage = {
    values: new Map(),
    setItem(key, value) { this.values.set(key, value); },
    getItem(key) { return this.values.get(key) || null; }
  };

  return {
    scope,
    listeners,
    runTimer() { if (scheduled) scheduled(); },
    removePending() { rootClasses.delete('auth-pending'); },
    getRecovery() { return ids.get('music-ide-auth-recovery') || null; },
    getReloads() { return reloads; },
    getReplacedWith() { return replacedWith; }
  };
}

function loadObservability(options = {}) {
  const { scope, listeners, advanceTime } = createScope(options);
  vm.runInNewContext(source, scope, { filename: 'observability.js' });
  return { api: scope.MusicIdeObservability, scope, listeners, advanceTime };
}

test('observability exposes structured logging and correlation IDs', () => {
  const { api } = loadObservability();
  assert.equal(api.createCorrelationId(), 'test-correlation-id');
  const record = api.info('test.event', 'ok', { feature: 'tests' });
  assert.equal(record.level, 'info');
  assert.equal(record.event, 'test.event');
  assert.equal(record.correlationId, 'test-correlation-id');
  assert.equal(record.context.feature, 'tests');
  assert.match(record.timestamp, /^\d{4}-\d{2}-\d{2}T/);
});

test('observability redacts sensitive fields recursively', () => {
  const { api } = loadObservability();
  const sanitized = api.sanitize({
    user: 'musician',
    password: 'secret-value',
    nested: { accessToken: 'abc', safe: 'visible' },
    authorization: 'Bearer abc'
  });
  assert.equal(sanitized.user, 'musician');
  assert.equal(sanitized.password, '[REDACTED]');
  assert.equal(sanitized.nested.accessToken, '[REDACTED]');
  assert.equal(sanitized.nested.safe, 'visible');
  assert.equal(sanitized.authorization, '[REDACTED]');
});

test('user-facing errors never reuse raw technical message by default', () => {
  const { api } = loadObservability();
  const result = api.userFacingError({ code: 'permission-denied', message: 'Firestore internal detail' });
  assert.equal(result.message, 'Não foi possível concluir a operação. Tente novamente.');
  assert.equal(result.code, 'permission-denied');
  assert.equal(result.correlationId, 'test-correlation-id');
});

test('global critical monitoring captures window and promise failures', () => {
  const { scope, listeners } = loadObservability();
  assert.equal(typeof listeners.get('error'), 'function');
  assert.equal(typeof listeners.get('unhandledrejection'), 'function');
  listeners.get('error')({ message: 'boom', filename: 'app.js', lineno: 12, colno: 3 });
  assert.equal(scope.__musicIdeCriticalErrors.length, 1);
  assert.equal(scope.__musicIdeCriticalErrors[0].event, 'window.error');
  assert.equal(scope.__musicIdeCriticalErrors[0].level, 'critical');
});

test('auth watchdog replaces an indefinitely hidden page with recovery actions', () => {
  const harness = createWatchdogScope();
  vm.runInNewContext(source, harness.scope, { filename: 'observability.js' });

  harness.runTimer();
  const recovery = harness.getRecovery();
  assert.ok(recovery, 'recovery overlay must be rendered after auth timeout');
  const card = recovery.children[0];
  const actions = card.children[2];
  const retry = actions.children[0];
  const login = actions.children[1];

  retry.trigger('click');
  assert.equal(harness.getReloads(), 1);

  login.trigger('click');
  assert.equal(harness.getReplacedWith(), 'login.html');
  assert.equal(harness.scope.sessionStorage.getItem('musicIdeReturnUrl'), 'module.html?section=schedules');
});

test('auth watchdog does not show recovery when auth-pending has already finished', () => {
  const harness = createWatchdogScope();
  vm.runInNewContext(source, harness.scope, { filename: 'observability.js' });
  harness.removePending();
  harness.runTimer();
  assert.equal(harness.getRecovery(), null);
});

test('app shell bootstraps the observability module', () => {
  const shell = fs.readFileSync(path.join(root, 'src/js/modules/app-shell.js'), 'utf8');
  assert.match(shell, /initializeObservability/);
  assert.match(shell, /observability\.js\?v=20261224-round2/);
  assert.match(shell, /data-ide-observability/);
});

test('AppError separates UI-safe and technical messages', () => {
  const appError = fs.readFileSync(path.join(root, 'src/core/app-error.js'), 'utf8');
  assert.match(appError, /userMessage/);
  assert.match(appError, /technicalMessage/);
  assert.match(appError, /correlationId/);
  assert.doesNotMatch(appError, /error\?\.message \|\| fallbackMessage/);
});

test('sanitize redige e-mail e UID longo em strings sem apagar diagnóstico útil', () => {
  const { api } = loadObservability();
  const uid = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4';
  const sanitized = api.sanitize({
    detail: `falha para maria.exemplo@igreja.org.br uid=${uid} token=abc123`,
    uid,
    userId: uid,
    stack: `Error: boom\n    at installGlobalErrorMonitoring (observability.js?v=20260923-notification-read-v6:10:5) usuario ${uid}`
  });
  assert.doesNotMatch(JSON.stringify(sanitized), /maria\.exemplo@igreja\.org\.br/);
  assert.doesNotMatch(JSON.stringify(sanitized), new RegExp(uid));
  assert.doesNotMatch(sanitized.detail, /abc123/);
  assert.equal(sanitized.uid, '[REDACTED]');
  assert.equal(sanitized.userId, '[REDACTED]');
  assert.match(sanitized.stack, /installGlobalErrorMonitoring/);
  assert.match(sanitized.stack, /20260923-notification-read-v6/);
});

test('erro crítico persiste sanitizado no localStorage com dedupe e contador', () => {
  const { api, scope } = loadObservability();
  const error = new Error('falha ao salvar para joao@exemplo.com');
  api.critical('songs.saveFailed', error, { page: '/nova-musica.html' });
  api.critical('songs.saveFailed', error, { page: '/nova-musica.html' });
  api.critical('songs.saveFailed', new Error('outra falha'), {});

  const local = api.getLocalCriticalErrors();
  assert.equal(local.length, 2);
  assert.equal(local[0].count, 2);
  assert.equal(local[0].event, 'songs.saveFailed');
  assert.doesNotMatch(JSON.stringify(local), /joao@exemplo\.com/);

  const persisted = JSON.parse(scope.localStorage.getItem('musicIdeCriticalErrors.v1'));
  assert.equal(persisted.length, 2);
  assert.equal(persisted[0].count, 2);

  // Cópia de leitura não muta o buffer interno.
  local[0].count = 999;
  assert.equal(api.getLocalCriticalErrors()[0].count, 2);

  assert.equal(api.clearLocalCriticalErrors(), true);
  assert.equal(api.getLocalCriticalErrors().length, 0);
  assert.equal(scope.localStorage.getItem('musicIdeCriticalErrors.v1'), null);
  assert.equal(scope.__musicIdeCriticalErrors.length, 0);
});

test('buffer local é relido após reload e re-sanitizado na leitura', () => {
  const storage = createStorage({
    'musicIdeCriticalErrors.v1': JSON.stringify([{
      timestamp: '2026-12-24T11:00:00.000Z',
      level: 'critical',
      event: 'window.error',
      message: 'Falha crítica capturada.',
      correlationId: 'abc',
      context: { email: 'ana@exemplo.com', uid: 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4' },
      error: { name: 'Error', code: 'UNKNOWN_ERROR', message: 'boom ana@exemplo.com', stack: null },
      count: 3,
      lastSeenAt: '2026-12-24T11:05:00.000Z'
    }])
  });
  const { api } = loadObservability({ localStorage: storage });
  const local = api.getLocalCriticalErrors();
  assert.equal(local.length, 1);
  assert.equal(local[0].count, 3);
  assert.doesNotMatch(JSON.stringify(local), /ana@exemplo\.com|a1B2c3D4e5F6g7H8i9J0k1L2m3N4/);
});

test('buffer local mantém só os últimos 25 erros críticos distintos', () => {
  const { api, scope, advanceTime } = loadObservability();
  for (let index = 0; index < 30; index += 1) {
    api.critical('window.error', new Error(`erro-${index}`), {});
    advanceTime(7000); // espaça para não bater no teto de escritas/minuto
  }
  const local = api.getLocalCriticalErrors();
  assert.equal(local.length, 25);
  assert.equal(local[0].error.message, 'erro-5');
  assert.equal(local[24].error.message, 'erro-29');
  assert.equal(JSON.parse(scope.localStorage.getItem('musicIdeCriticalErrors.v1')).length, 25);
});

test('teto por minuto limita escritas no localStorage e sincroniza depois', () => {
  const { api, scope, advanceTime } = loadObservability();
  for (let index = 0; index < 15; index += 1) {
    api.critical('window.error', new Error(`rajada-${index}`), {});
  }
  assert.equal(api.getLocalCriticalErrors().length, 15, 'memória continua registrando');
  assert.equal(JSON.parse(scope.localStorage.getItem('musicIdeCriticalErrors.v1')).length, 10,
    'no máximo 10 escritas persistidas no primeiro minuto');

  advanceTime(61000);
  api.critical('window.error', new Error('depois-da-janela'), {});
  assert.equal(JSON.parse(scope.localStorage.getItem('musicIdeCriticalErrors.v1')).length, 16,
    'escrita seguinte sincroniza o buffer inteiro, incluindo contadores');
});

test('localStorage indisponível não quebra o reporte crítico', () => {
  const brokenStorage = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('blocked'); }
  };
  const { api } = loadObservability({ localStorage: brokenStorage });
  const record = api.critical('window.error', new Error('boom'), {});
  assert.equal(record.event, 'window.error');
  assert.equal(api.getLocalCriticalErrors().length, 1);
  assert.equal(api.clearLocalCriticalErrors(), true);
  assert.equal(api.getLocalCriticalErrors().length, 0);
});

test('repetição deduplicada não é reenviada ao endpoint opcional existente', () => {
  let beacons = 0;
  const { api } = loadObservability({
    monitoringEndpoint: 'https://example.invalid/monitoring',
    navigator: { sendBeacon() { beacons += 1; return true; } }
  });
  const error = new Error('mesma falha');
  api.critical('window.error', error, {});
  api.critical('window.error', error, {});
  api.critical('window.error', new Error('falha nova'), {});
  assert.equal(beacons, 2);
});
