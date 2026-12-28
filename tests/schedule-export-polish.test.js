const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/js/modules/schedule-export-polish.js'), 'utf8');
const moduleHtml = fs.readFileSync(path.join(root, 'src/pages/module.html'), 'utf8');
const appShell = fs.readFileSync(path.join(root, 'src/js/modules/app-shell.js'), 'utf8');

function loadPolishApi() {
  const window = {
    location: { search: '?section=schedules&view=export' },
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById() { return null; }
    },
    addEventListener() {}
  };
  vm.runInNewContext(source, { window, URLSearchParams, Date, Intl, console });
  return window.MusicIdeScheduleExportPolish;
}

test('monthly export loads the dedicated polish layer', () => {
  assert.match(moduleHtml, /schedule-export-polish\.js\?v=20261228-pdf-uniformity/);
});

test('schedule PDF hides event time and weekly range while forcing readable event names', () => {
  assert.match(source, /weekly-export-event-title>span\{display:none!important\}/);
  assert.match(source, /weekly-export-sheet:not\(\.weekly-export-absence-sheet\) \.weekly-export-week-label\{display:none!important\}/);
  assert.match(source, /weekly-export-event-title h2\{color:var\(--ide-color-neutral-950,#090b0c\)!important/);
  assert.match(source, /querySelectorAll\('\.weekly-export-event-title > span'\).*node\.remove\(\)/s);
  assert.match(source, /weekLabel\.remove\(\)/);
});

test('schedule PDF footer is neutral, transparent and detached from generic footer styling', () => {
  assert.match(source, /background-color:transparent!important/);
  assert.match(source, /footer\.tagName !== 'FOOTER'/);
  assert.match(source, /scope\.document\.createElement\('div'\)/);
  assert.match(source, /PÁG\. ' counter\(ide-export-page\) ' • COMUNIDADE IDE/);
});

test('PDF footer Music uses the official IDE Music secondary violet', () => {
  assert.match(source, /violet:\s*\[132,\s*120,\s*255\]/);
  assert.match(source, /var\(--ide-color-violet-500,#8478ff\)/);
});

test('unavailability export groups repeated records by person with denser pagination and spacing', () => {
  assert.match(source, /const ABSENCE_PEOPLE_PER_PAGE = 10/);
  assert.match(source, /const groups = new Map\(\)/);
  assert.match(source, /if \(!groups\.has\(name\)\) groups\.set\(name, \[\]\)/);
  assert.match(source, /weekly-export-absence-person/);
  assert.match(source, /height:38mm!important/);
  assert.match(source, /gap:2\.5mm 3mm!important/);
  assert.match(source, /ABSENCE_PAGE_MAX_COST/);
  assert.match(source, /pages\.forEach\(\(groupsForPage, index\)/);
});

test('unavailability periods are clipped to the selected export month', () => {
  const api = loadPolishApi();
  assert.ok(api);
  assert.equal(
    api.normalizeAbsencePeriod('Toda sexta-feira · 27/08/2026 a 30/09/2026', '2026-09'),
    'Toda sexta-feira · 01/09/2026 a 30/09/2026'
  );
  assert.equal(
    api.normalizeAbsencePeriod('Todo sábado · 27/08/2026 a 31/12/2026', '2026-09'),
    'Todo sábado · 01/09/2026 a 30/09/2026'
  );
  assert.equal(
    api.normalizeAbsencePeriod('27/08/2026 a 06/09/2026', '2026-09'),
    '01/09/2026 a 06/09/2026'
  );
  assert.equal(api.normalizeAbsencePeriod('19/09/2026', '2026-09'), '19/09/2026');
});

test('Exportar permanece sob Escalas e Participações é restrito a administrador', () => {
  assert.match(appShell, /id: 'schedules-export'.*label: 'Exportar escalas'.*view=export.*permission: 'schedules'/s);
  assert.match(appShell, /id: 'schedules-participation'.*label: 'Participações'.*view=participation.*adminOnly: true/s);
  assert.match(appShell, /scheduleView === 'export'\) return 'schedules-export'/);
  assert.match(appShell, /scheduleView === 'participation'\) return 'schedules-participation'/);
});

// Doc falso com métrica simples: 1 caractere = fontSize * 0.18 mm.
function fakeDoc() {
  let size = 10;
  return {
    setFont() {},
    setFontSize(value) { size = value; },
    getTextWidth(text) { return String(text).length * size * 0.18; },
    splitTextToSize(text, maxWidth) {
      const perLine = Math.max(1, Math.floor(maxWidth / (size * 0.18)));
      const words = String(text).split(' ');
      const lines = [];
      let line = '';
      words.forEach(word => {
        const candidate = line ? `${line} ${word}` : word;
        if (candidate.length <= perLine || !line) line = candidate;
        else { lines.push(line); line = word; }
      });
      if (line) lines.push(line);
      return lines;
    }
  };
}

test('PDF layout never truncates title, location or assignments', () => {
  const api = loadPolishApi();
  const doc = fakeDoc();
  const event = {
    title: 'Culto de Celebração e Santa Ceia do Senhor com participação especial de toda a igreja reunida',
    location: 'Auditório principal da Comunidade IDE, entrada pela lateral do estacionamento coberto',
    assignments: [
      'Ministro 1: Maria Clara de Souza e Silva, João Pedro Almeida Santos e Ana Beatriz Ferreira Lima',
      'Back Vocal 1: Fernanda Oliveira Costa, Rafael Henrique Martins, Juliana Castro Ribeiro, Lucas Gabriel Pereira'
    ]
  };
  const layout = api.layoutEvent(doc, event, false);
  assert.ok(layout.titleLines.join(' ').includes('REUNIDA'));
  assert.ok(layout.locationLines.join(' ').includes('coberto'));
  const drawn = layout.rows.flatMap(row => row.lines).join(' ');
  assert.ok(drawn.includes('Ana Beatriz Ferreira Lima'));
  assert.ok(drawn.includes('Lucas Gabriel Pereira'));
});

test('PDF paginates a full week instead of overflowing the page', () => {
  const api = loadPolishApi();
  const doc = fakeDoc();
  const assignments = Array.from({ length: 10 }, (_, i) => `Função ${i + 1}: Pessoa Número ${i + 1} da Silva`);
  const events = Array.from({ length: 6 }, (_, i) => ({
    weekday: 'SÁB', date: `0${i + 1}/01`, title: `Evento ${i + 1}`, location: 'Comunidade IDE', assignments
  }));
  const pages = api.paginateEvents(doc, events);
  assert.ok(pages.length > 1, 'semana cheia deve gerar continuação');
  pages.forEach(page => {
    const used = page.layouts.reduce((sum, l) => sum + l.height, 0) + 4 * Math.max(0, page.layouts.length - 1);
    assert.ok(used <= 278 - 56 + 0.001, `página estoura: ${used}`);
  });
  assert.equal(pages.flatMap(p => p.layouts).length, 6);
});

test('PDF paginates unavailability by real card height, keeping reading order', () => {
  const api = loadPolishApi();
  const doc = fakeDoc();
  const people = Array.from({ length: 14 }, (_, i) => ({
    name: `Pessoa ${String(i + 1).padStart(2, '0')}`,
    entries: Array.from({ length: 3 }, () => ({ period: '01/01/2027 a 31/01/2027', note: 'Viagem em família' }))
  }));
  const pages = api.paginateAbsence(doc, people);
  assert.ok(pages.length > 1);
  pages.forEach(rows => {
    const used = rows.reduce((sum, row) => sum + Math.max(...row.map(c => c.height)), 0) + 3 * Math.max(0, rows.length - 1);
    assert.ok(used <= 278 - 56 + 0.001, `página estoura: ${used}`);
  });
  const names = pages.flatMap(rows => rows.flatMap(row => row.map(c => c.person.name)));
  assert.equal(names.join('|'), people.map(p => p.name).join('|'));
});

test('preview unavailability chunking respects volume, not only headcount', () => {
  const api = loadPolishApi();
  const heavy = Array.from({ length: 10 }, (_, i) => ({
    name: `Pessoa ${i}`,
    entries: Array.from({ length: 6 }, () => ({ period: 'Toda sexta-feira · 01/01/2027 a 31/01/2027', note: 'Obs' }))
  }));
  assert.ok(api.groupChunks(heavy).length > 1);
});
