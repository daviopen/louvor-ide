const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const source = read('src/js/modules/confirm-dialog.js');

// DOM mínimo para exercitar o comportamento (foco, Escape, Tab, clique fora)
// sem depender de navegador.
function createHarness({ openDialog = null } = {}) {
  const timers = [];
  const doc = {
    activeElement: null,
    listeners: new Map(),
    createElement(tagName) { return createElement(tagName); },
    addEventListener(type, handler) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); },
    querySelectorAll(selector) {
      assert.equal(selector, 'dialog[open]');
      return openDialog ? [openDialog] : [];
    },
    dispatchKeydown(event) {
      [...(this.listeners.get('keydown') || [])].forEach(handler => handler(event));
    }
  };

  function createElement(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      children: [],
      dataset: {},
      style: {},
      className: '',
      id: '',
      type: '',
      textContent: '',
      parentNode: null,
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      append(...children) { children.forEach(child => this.appendChild(child)); },
      setAttribute(name, value) { attrs.set(name, String(value)); },
      getAttribute(name) { return attrs.get(name) ?? null; },
      addEventListener(type, handler) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(handler);
      },
      dispatch(type, event = {}) {
        [...(listeners.get(type) || [])].forEach(handler => handler({ target: this, ...event }));
      },
      remove() {
        if (this.parentNode) {
          this.parentNode.children = this.parentNode.children.filter(child => child !== this);
          this.parentNode = null;
        }
      },
      focus() { doc.activeElement = this; }
    };
    return el;
  }

  doc.body = createElement('body');
  const scope = {
    document: doc,
    setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; }
  };
  vm.runInNewContext(source, { window: scope });
  return { scope, doc, timers, createElement };
}

function openConfirm(harness, options = {}) {
  const promise = harness.scope.MusicIdeConfirm.confirmAction({
    title: 'Excluir evento',
    message: 'Excluir “Culto <b>jovem</b>”? Esta ação não pode ser desfeita.',
    confirmLabel: 'Excluir evento',
    danger: true,
    ...options
  });
  const host = harness.doc.body.children.length ? harness.doc.body : null;
  const backdrop = (host || harness.openDialogHost).children.at(-1);
  const dialog = backdrop.children[0];
  const [heading, body, actions] = dialog.children;
  const [cancelButton, confirmButton] = actions.children;
  return { promise, backdrop, dialog, heading, body, cancelButton, confirmButton };
}

test('confirmAction é modal acessível, foca Cancelar e confirma com true', async () => {
  const harness = createHarness();
  const trigger = harness.createElement('button');
  trigger.focus();
  const { promise, backdrop, dialog, heading, body, cancelButton, confirmButton } = openConfirm(harness);

  assert.equal(backdrop.className, 'ide-overlay ide-confirm-overlay');
  assert.equal(dialog.className, 'ide-modal ide-confirm-dialog');
  assert.equal(dialog.getAttribute('role'), 'alertdialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-labelledby'), heading.id);
  assert.equal(dialog.getAttribute('aria-describedby'), body.id);
  assert.equal(heading.textContent, 'Excluir evento');
  // Texto via textContent: marcação da mensagem não vira HTML.
  assert.equal(body.textContent, 'Excluir “Culto <b>jovem</b>”? Esta ação não pode ser desfeita.');
  assert.equal(body.children.length, 0);
  assert.equal(cancelButton.textContent, 'Cancelar');
  assert.equal(confirmButton.textContent, 'Excluir evento');
  assert.match(confirmButton.className, /ide-button--danger/);
  assert.equal(harness.doc.activeElement, cancelButton, 'foco inicial em Cancelar');

  confirmButton.dispatch('click');
  assert.equal(await promise, true);
  assert.equal(harness.doc.body.children.length, 0, 'overlay removido');
  assert.equal(harness.doc.activeElement, trigger, 'foco restaurado');
});

test('cancelar, Escape e clique fora resolvem false sem confirmar', async () => {
  for (const dismiss of ['cancel', 'escape', 'outside']) {
    const harness = createHarness();
    const { promise, backdrop, cancelButton } = openConfirm(harness);
    let prevented = false;
    if (dismiss === 'cancel') cancelButton.dispatch('click');
    if (dismiss === 'escape') {
      harness.doc.dispatchKeydown({ key: 'Escape', preventDefault: () => { prevented = true; }, stopPropagation() {} });
      assert.equal(prevented, true);
    }
    if (dismiss === 'outside') backdrop.dispatch('click', { target: backdrop });
    assert.equal(await promise, false, dismiss);
    assert.equal(harness.doc.body.children.length, 0, dismiss);
  }
});

test('clique dentro do modal não fecha e Tab fica preso entre os botões', async () => {
  const harness = createHarness();
  const { promise, backdrop, dialog, cancelButton, confirmButton } = openConfirm(harness);

  backdrop.dispatch('click', { target: dialog });
  assert.equal(harness.doc.body.children.length, 1, 'modal continua aberto');

  const tab = shiftKey => harness.doc.dispatchKeydown({ key: 'Tab', shiftKey, preventDefault() {}, stopPropagation() {} });
  assert.equal(harness.doc.activeElement, cancelButton);
  tab(false);
  assert.equal(harness.doc.activeElement, confirmButton);
  tab(false);
  assert.equal(harness.doc.activeElement, cancelButton, 'Tab circula de volta');
  tab(true);
  assert.equal(harness.doc.activeElement, confirmButton, 'Shift+Tab circula para trás');

  cancelButton.dispatch('click');
  assert.equal(await promise, false);
});

test('com <dialog> nativo aberto, overlay entra no dialog (top layer)', async () => {
  const harness = createHarness();
  const nativeDialog = harness.createElement('dialog');
  // Recria o harness enxergando o dialog aberto.
  const withDialog = createHarness({ openDialog: nativeDialog });
  withDialog.openDialogHost = nativeDialog;
  const { promise, backdrop, confirmButton } = openConfirm(withDialog);
  assert.equal(backdrop.parentNode, nativeDialog);
  assert.equal(withDialog.doc.body.children.length, 0);
  confirmButton.dispatch('click');
  assert.equal(await promise, true);
  assert.equal(nativeDialog.children.length, 0);
  assert.ok(harness.scope.MusicIdeConfirm, 'módulo exposto em window.MusicIdeConfirm');
});

test('notify substitui alert com role status/alert e dispensa sozinho', () => {
  const harness = createHarness();
  const ok = harness.scope.MusicIdeConfirm.notify('Música excluída com sucesso.');
  assert.equal(ok.getAttribute('role'), 'status');
  assert.equal(ok.getAttribute('aria-live'), 'polite');
  assert.match(ok.className, /ide-toast--success/);
  assert.equal(ok.textContent, 'Música excluída com sucesso.');

  const failure = harness.scope.MusicIdeConfirm.notify('Não foi possível excluir.', 'error');
  assert.equal(failure.getAttribute('role'), 'alert');
  assert.equal(failure.getAttribute('aria-live'), 'assertive');
  assert.match(failure.className, /ide-toast--error/);

  assert.equal(harness.doc.body.children.length, 2);
  harness.timers.forEach(timer => timer.callback());
  assert.equal(harness.doc.body.children.length, 0, 'toasts removidos após o prazo');
});

// Regressão 24/12/2026: confirm/alert nativos são cancelados por navegadores
// automatizados. Os fluxos vivos abaixo usam o modal compartilhado.
const consumers = [
  'src/js/modules/events-page.js',
  'src/js/modules/users-page.js',
  'src/js/modules/unavailability-page.js',
  'src/js/modules/settings-page.js',
  'src/js/modules/song-maintenance-enhancement.js',
  'src/js/modules/function-display-order.js'
];

test('fluxos vivos migrados não usam confirm/alert nativos', () => {
  for (const file of [...consumers, 'src/js/modules/confirm-dialog.js']) {
    assert.doesNotMatch(read(file), /\b(scope|window)\.(confirm|alert)\s*\(/, file);
  }
  for (const file of consumers) {
    assert.match(read(file), /MusicIdeConfirm/, file);
  }
});

test('sem o módulo de confirmação, ação destrutiva não é executada (fallback seguro)', () => {
  for (const file of consumers.slice(0, 5)) {
    const content = read(file);
    assert.match(content, /confirm-dialog\.js\) não carregado/, file);
    assert.match(content, /return false;/, file);
  }
});

test('exclusões confirmam com danger e rótulo explícito', () => {
  assert.match(read('src/js/modules/events-page.js'), /title: 'Excluir evento'[\s\S]{0,320}?danger: true/);
  assert.match(read('src/js/modules/unavailability-page.js'), /title: 'Excluir indisponibilidade'[\s\S]{0,200}?danger: true/);
  assert.match(read('src/js/modules/song-maintenance-enhancement.js'), /title: 'Excluir música'[\s\S]{0,200}?danger: true/);
});

test('confirm-dialog carrega antes dos consumidores em cada página', () => {
  const expectations = [
    ['src/pages/module.html', ['app-shell.js', 'unavailability-page.js', 'events-page.js', 'function-display-order.js']],
    ['src/pages/users.html', ['app-shell.js', 'users-page.js']],
    ['src/pages/consultar.html', ['app-shell.js']],
    ['src/pages/nova-musica.html', ['app-shell.js']]
  ];
  for (const [page, after] of expectations) {
    const html = read(page);
    const confirmIndex = html.indexOf('confirm-dialog.js?v=20261224-round2');
    assert.ok(confirmIndex >= 0, `${page} carrega confirm-dialog com cache-bust da rodada`);
    for (const script of after) {
      assert.ok(confirmIndex < html.indexOf(script), `${page}: confirm-dialog antes de ${script}`);
    }
  }
  // Consumidores dinâmicos: settings via app-shell, song-maintenance via
  // observability (carregada pelo app-shell, depois do confirm-dialog).
  assert.match(read('src/js/modules/app-shell.js'), /settings-page\.js\?v=20261224-round2/);
  assert.match(read('src/js/modules/app-shell.js'), /observability\.js\?v=20261224-round2/);
  assert.match(read('src/js/modules/observability.js'), /song-maintenance-enhancement\.js\?v=20261224-round2/);
});
