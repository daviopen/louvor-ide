const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

test('display-order é rota do catálogo e não disputa root com settings-page', () => {
  const shell = read('src/js/modules/app-shell.js');
  assert.match(shell, /id: 'settings-display-order'.*tab=display-order.*adminOnly: true/s);
  assert.match(shell, /tab'\) === 'display-order'\) return 'settings-display-order'/);
  assert.match(shell, /tab'\) === 'display-order'\) return; \/\/ tela própria/);
  assert.match(read('src/js/modules/function-display-order.js'), /menu vem do ROUTE_CATALOG/);
});

test('busca de escalas preserva painel de filtros aberto e caret', () => {
  const src = read('src/js/modules/schedules-page.js');
  assert.match(src, /filtersWereOpen/);
  assert.match(src, /setSelectionRange\(end,end\)/);
  assert.match(src, /data-modal-action="close" aria-label="Fechar seleção"/);
});

test('setlist-view: cabeçalho com fonte única, data local e atalhos com modificador ignorados', () => {
  const meta = read('src/js/modules/setlist-view-metadata.js');
  assert.doesNotMatch(meta, /updateHeaderMeta\(setlist\);/);
  const view = read('src/js/modules/setlist-performance-view.js');
  assert.match(view, /eventDate \|\| state\.setlist\?\.data/);
  assert.match(view, /T12:00:00/);
  assert.match(view, /event\.ctrlKey \|\| event\.metaKey \|\| event\.altKey/);
});

test('ver.html escapa a cifra antes de destacar acordes', () => {
  const html = read('src/pages/ver.html');
  const fn = html.slice(html.indexOf('function highlightChords'), html.indexOf('function highlightChords') + 700);
  assert.match(fn, /replace\(\/&\/g, '&amp;'\)/);
  assert.match(fn, /escaped\.replace\(chordRegex/);
});

test('setlists: filtro antes da carga não quebra e exportação tem estado de erro', () => {
  assert.match(read('src/js/pages/setlists-simple.js'), /items:\{upcoming:\[\],history:\[\]\}/);
  const monthly = read('src/js/modules/schedules-monthly-ui.js');
  assert.match(monthly, /Não foi possível carregar as escalas/);
  assert.match(monthly, /Não foi possível carregar as participações/);
  assert.match(monthly, /repeat\(auto-fit,minmax\(min\(160px,100%\),1fr\)\)/);
});

test('mobile: alvos 44px, sem zoom iOS, palco sem shell, tabela de usuários com scroll', () => {
  const ui = read('src/styles/ui-consistency.css');
  assert.match(ui, /\.ide-button--sm \{\s*min-height: 44px;/);
  assert.match(ui, /body\.stage-mode \.ide-mobile-navigation/);
  assert.match(ui, /\.music-ide-theme-select \{ font-size: 16px !important; \}/);
  assert.match(read('src/pages/login.html'), /font-size: 16px; \/\* evita zoom/);
  assert.match(read('src/pages/consentimento.html'), /\.actions button\{min-width:180px;min-height:44px/);
  assert.match(read('src/styles/users.css'), /\.users-table-wrap\{max-width:100%;overflow-x:auto;/);
  assert.doesNotMatch(read('src/pages/module.html'), /role="grid"/);
  assert.doesNotMatch(read('src/js/modules/unavailability-page.js'), /role="gridcell"/);
});
