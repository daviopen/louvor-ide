const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(root, 'src/js/modules/schedules-page.js'), 'utf8');
const exportPolish = fs.readFileSync(path.join(root, 'src/js/modules/schedule-export-polish.js'), 'utf8');

// Regressão 24/12/2026: diálogos nativos (window.confirm) são cancelados
// automaticamente por navegadores automatizados, bloqueando dupla função e
// remoção de posição ao salvar a escala. Confirmações de Escalas devem ser
// modais dentro da própria tela.
test('fluxo de escalas não usa confirm/alert nativos', () => {
  assert.doesNotMatch(page, /\b(scope|window)\.(confirm|alert)\s*\(/);
  assert.doesNotMatch(exportPolish, /\b(scope|window)\.alert\s*\(/);
});

test('confirmação de escalas é modal acessível do design system', () => {
  assert.match(page, /function confirmAction\(/);
  assert.match(page, /ide-overlay schedule-confirm-overlay/);
  assert.match(page, /role', 'alertdialog'/);
  assert.match(page, /aria-modal', 'true'/);
  assert.match(page, /event\.key === 'Escape'/);
  assert.match(page, /cancelButton\.focus\(\)/);
});

test('dupla função, trocas e remoção de função confirmam pelo modal', () => {
  assert.match(page, /await confirmAction\(\{title:'Pessoa já escalada neste evento'/);
  assert.match(page, /await confirmAction\(\{title:'Pessoa indisponível nesta data'/);
  assert.match(page, /await confirmAction\(\{title:'Você está indisponível nesta data'/);
  assert.match(page, /await confirmAction\(\{title:'Remover função da escala'[^}]*danger:true\}\)/);
});
