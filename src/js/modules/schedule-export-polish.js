(function initScheduleExportPolish(scope) {
  if (!scope || !scope.document) return;

  const params = new URLSearchParams(scope.location && scope.location.search || '');
  const section = params.get('section');
  const view = params.get('view') || '';
  const exportRoute = section === 'schedules-export' || (section === 'schedules' && view === 'export');
  if (!exportRoute) return;

  const ABSENCE_PEOPLE_PER_PAGE = 10;
  const STYLE_ID = 'schedule-export-polish-style';
  const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js';
  const COLORS = Object.freeze({
    lime: [216, 255, 69],
    violet: [132, 120, 255],
    ink: [9, 11, 12],
    text: [21, 23, 23],
    muted: [82, 89, 87],
    border: [207, 210, 207],
    decoration: [220, 222, 218],
    paper: [247, 248, 244],
    white: [255, 255, 255]
  });

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>'\"]/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '\"': '&quot;'
    }[char]));
  }

  function ensureStyles() {
    let style = scope.document.getElementById(STYLE_ID);
    if (!style) {
      style = scope.document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        .weekly-export-sheet:not(.weekly-export-absence-sheet) .weekly-export-week-label{display:none!important}
        .weekly-export-event-title>span{display:none!important}
        .weekly-export-event-title h2{color:var(--ide-color-neutral-950,#090b0c)!important;text-shadow:none!important}
        .weekly-export-sheet .weekly-export-footer{
          left:clamp(16px,4vw,42px)!important;right:clamp(16px,4vw,42px)!important;bottom:18px!important;
          min-height:0!important;height:auto!important;display:flex!important;align-items:center!important;justify-content:flex-start!important;
          gap:4px!important;padding:10px 0 0!important;color:var(--ide-color-neutral-700,#3f4645)!important;
          border:0!important;border-top:1px solid rgba(16,18,19,.15)!important;background:none!important;background-color:transparent!important;
          box-shadow:none!important;font-size:11px!important;font-weight:850!important;line-height:1!important;letter-spacing:.01em!important;
        }
        .weekly-export-sheet .weekly-export-footer span,.weekly-export-sheet .weekly-export-footer strong{font-size:inherit!important;font-weight:850!important;line-height:1!important}
        .weekly-export-sheet .weekly-export-footer span{display:inline-flex!important;align-items:center!important;gap:6px!important;color:var(--ide-color-neutral-800,#252a29)!important;letter-spacing:.04em!important}
        .weekly-export-sheet .weekly-export-footer span::before{content:''!important;width:7px!important;height:7px!important;border-radius:999px!important;background:var(--ide-primary,#d8ff45)!important}
        .weekly-export-sheet .weekly-export-footer strong{color:var(--ide-color-violet-500,#8478ff)!important}
        #monthly-export-preview .weekly-export-sheet .weekly-export-footer::after,#schedule-print-report .weekly-export-sheet .weekly-export-footer::after{
          content:'PÁG. ' counter(ide-export-page) ' • COMUNIDADE IDE'!important;position:absolute!important;right:0!important;
          color:var(--ide-color-neutral-500,#707775)!important;font-size:8px!important;font-weight:750!important;letter-spacing:.07em!important;text-transform:uppercase!important;
        }
        .weekly-export-absence-sheet .weekly-export-sheet-header{min-height:96px!important;align-items:flex-end!important;padding-bottom:12px!important}
        .weekly-export-absence-sheet .weekly-export-heading--absence span{font-size:clamp(24px,4.2vw,40px)!important}
        .weekly-export-absence-sheet .weekly-export-heading--absence strong{font-size:clamp(36px,6vw,60px)!important}
        .weekly-export-absence-sheet .weekly-export-week-label{max-width:none!important;padding-bottom:3px!important;font-size:10px!important;line-height:1.2!important;white-space:nowrap}
        .weekly-export-absence-content{flex:1!important;display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;align-content:start!important;gap:10px 12px!important;min-height:0!important;padding:10px 2px 58px!important;overflow:visible!important}
        .weekly-export-absence-person{break-inside:avoid;min-width:0;padding:10px 12px 11px;border:1px solid rgba(16,18,19,.16);border-radius:15px;background:rgba(255,255,255,.72);box-shadow:0 4px 12px rgba(9,11,12,.03)}
        .weekly-export-absence-person h3{position:relative;margin:0 0 6px;padding-left:10px;color:var(--ide-color-neutral-950,#090b0c)!important;font-size:12.5px;font-weight:950;line-height:1.1;letter-spacing:-.02em}
        .weekly-export-absence-person h3::before{content:'';position:absolute;left:0;top:1px;bottom:1px;width:4px;border-radius:999px;background:var(--ide-primary,#d8ff45)}
        .weekly-export-absence-person ul{display:grid;gap:5px;margin:0;padding:0;list-style:none}
        .weekly-export-absence-person li{display:grid;gap:2px;padding-top:5px;border-top:1px solid rgba(16,18,19,.09)}
        .weekly-export-absence-person li:first-child{padding-top:0;border-top:0}
        .weekly-export-absence-period{color:var(--ide-color-neutral-900,#151717)!important;font-size:10px;font-weight:720;line-height:1.24}
        .weekly-export-absence-note{color:var(--ide-color-neutral-650,#555d5b)!important;font-size:9px;font-weight:650;line-height:1.2}
        .weekly-export-absence-note::before{content:'Obs.: ';font-weight:850}
        .weekly-export-event-title h2,.weekly-export-location,.weekly-export-team p span,.weekly-export-absence-person h3,.weekly-export-absence-period,.weekly-export-absence-note{overflow-wrap:anywhere;min-width:0}
        .weekly-export-team p{min-width:0}
        .weekly-export-absence-empty{grid-column:1/-1;padding:24px;border:1px dashed rgba(16,18,19,.22);border-radius:16px;text-align:center;color:var(--ide-color-neutral-650,#555d5b)}
        @media(max-width:720px){.weekly-export-absence-sheet .weekly-export-sheet-header{min-height:82px!important;padding-bottom:8px!important}.weekly-export-absence-content{grid-template-columns:1fr!important;padding-bottom:54px!important}.weekly-export-absence-sheet .weekly-export-week-label{white-space:normal}}
        @media print{
          #schedule-print-report .weekly-export-event-title h2{color:#090b0c!important}
          #schedule-print-report .weekly-export-footer{left:12mm!important;right:12mm!important;bottom:6mm!important;padding-top:2.2mm!important;border-top-width:.25mm!important;background:transparent!important;font-size:2.8mm!important}
          #schedule-print-report .weekly-export-footer span::before{width:1.7mm!important;height:1.7mm!important}
          #schedule-print-report .weekly-export-footer::after{font-size:2.05mm!important}
          #schedule-print-report .weekly-export-absence-sheet .weekly-export-sheet-header{height:38mm!important;min-height:38mm!important;padding:0 1mm 2.5mm!important}
          #schedule-print-report .weekly-export-absence-sheet .weekly-export-heading--absence span{font-size:6.5mm!important}
          #schedule-print-report .weekly-export-absence-sheet .weekly-export-heading--absence strong{font-size:11.5mm!important}
          #schedule-print-report .weekly-export-absence-sheet .weekly-export-week-label{font-size:2.5mm!important;padding-bottom:1mm!important}
          #schedule-print-report .weekly-export-absence-content{grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:2.5mm 3mm!important;padding:2.2mm .5mm 15mm!important}
          #schedule-print-report .weekly-export-absence-person{padding:2.4mm 3mm 2.6mm!important;border-width:.25mm!important;border-radius:3.6mm!important;box-shadow:none!important}
          #schedule-print-report .weekly-export-absence-person h3{margin-bottom:1.45mm!important;padding-left:2.5mm!important;font-size:3.1mm!important}
          #schedule-print-report .weekly-export-absence-person h3::before{width:.9mm!important}
          #schedule-print-report .weekly-export-absence-person ul{gap:1.15mm!important}
          #schedule-print-report .weekly-export-absence-person li{gap:.45mm!important;padding-top:1.15mm!important}
          #schedule-print-report .weekly-export-absence-period{font-size:2.4mm!important;line-height:1.2!important}
          #schedule-print-report .weekly-export-absence-note{font-size:2.15mm!important;line-height:1.18!important}
        }
      `;
      scope.document.head.appendChild(style);
    }
    const monthlyStyle = scope.document.getElementById('monthly-print-style');
    if (monthlyStyle && monthlyStyle.nextElementSibling !== style) monthlyStyle.insertAdjacentElement('afterend', style);
  }

  function replaceFooter(sheet) {
    const footer = sheet.querySelector('.weekly-export-footer');
    if (!footer || footer.tagName !== 'FOOTER') return;
    const replacement = scope.document.createElement('div');
    replacement.className = footer.className;
    replacement.innerHTML = footer.innerHTML;
    replacement.setAttribute('aria-label', 'IDE Music');
    footer.replaceWith(replacement);
  }

  function polishScheduleSheet(sheet) {
    if (!sheet || sheet.dataset.exportPolished === 'true') return;
    sheet.querySelectorAll('.weekly-export-event-title > span').forEach(node => node.remove());
    const weekLabel = sheet.querySelector('.weekly-export-week-label');
    if (weekLabel) weekLabel.remove();
    replaceFooter(sheet);
    sheet.dataset.exportPolished = 'true';
  }

  function monthBounds(month) {
    if (!/^\d{4}-\d{2}$/.test(String(month || ''))) return null;
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();
    return { from: `${year}-${String(monthNumber).padStart(2, '0')}-01`, to: `${year}-${String(monthNumber).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
  }

  function brDateToKey(value) {
    const match = String(value || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
  }

  function keyToBrDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
  }

  function selectedExportMonth() {
    return scope.document.getElementById('monthly-export-month')?.value || '';
  }

  function clampKey(value, from, to) {
    if (!value) return '';
    if (value < from) return from;
    if (value > to) return to;
    return value;
  }

  function normalizeAbsencePeriod(period, month) {
    const text = String(period || '').trim();
    const bounds = monthBounds(month);
    if (!text || !bounds) return text;
    const dateMatches = Array.from(text.matchAll(/\b\d{2}\/\d{2}\/\d{4}\b/g)).map(match => match[0]);
    const dateKeys = dateMatches.map(brDateToKey).filter(Boolean);
    const recurrenceMatch = text.match(/^(Recorrente semanal|Tod[oa]\b.*?|Toda semana:.*?)(?:\s*·|\s+a partir de\b)/i);
    const isRecurring = Boolean(recurrenceMatch) || /^Tod[oa]\b|^Toda semana:|^Recorrente semanal/i.test(text);
    if (isRecurring) {
      const prefix = recurrenceMatch?.[1]?.trim() || text.split('·')[0].trim();
      const originalStart = dateKeys[0] || bounds.from;
      const originalEnd = dateKeys.length > 1 ? dateKeys[dateKeys.length - 1] : bounds.to;
      const start = clampKey(originalStart, bounds.from, bounds.to);
      const end = clampKey(originalEnd, bounds.from, bounds.to);
      return `${prefix} · ${keyToBrDate(start)} a ${keyToBrDate(end)}`;
    }
    if (dateKeys.length >= 2) {
      const start = clampKey(dateKeys[0], bounds.from, bounds.to);
      const end = clampKey(dateKeys[dateKeys.length - 1], bounds.from, bounds.to);
      return `${keyToBrDate(start)} a ${keyToBrDate(end)}`;
    }
    return text;
  }

  function collectAbsenceGroups(sheet) {
    const groups = new Map();
    const month = selectedExportMonth();
    sheet.querySelectorAll('.weekly-export-absence-content tbody tr').forEach(row => {
      const cells = row.querySelectorAll('td');
      if (cells.length < 2) return;
      const name = cells[0].textContent.trim();
      if (!name || /^nenhuma indisponibilidade/i.test(name)) return;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({
        period: normalizeAbsencePeriod(cells[1].textContent.trim() || 'Período não informado', month),
        note: cells[2] ? cells[2].textContent.trim() : ''
      });
    });
    return Array.from(groups, ([name, entries]) => ({ name, entries }));
  }

  // Prévia/impressão: pagina por volume estimado (não só nº de pessoas),
  // para cartões com muitos períodos não estourarem a folha A4.
  const ABSENCE_PAGE_MAX_COST = 34;
  function absenceGroupCost(group) {
    return 2 + (group.entries || []).reduce((sum, entry) => sum + 1 + (entry.note ? 1 : 0) + Math.floor(String(entry.period || '').length / 42), 0);
  }
  function groupChunks(groups) {
    const chunks = [];
    let page = [];
    let cost = 0;
    (groups || []).forEach(group => {
      const groupCost = absenceGroupCost(group);
      if (page.length && (page.length >= ABSENCE_PEOPLE_PER_PAGE || cost + groupCost > ABSENCE_PAGE_MAX_COST)) {
        chunks.push(page); page = []; cost = 0;
      }
      page.push(group); cost += groupCost;
    });
    if (page.length || !chunks.length) chunks.push(page);
    return chunks;
  }

  function absenceCards(groups) {
    if (!groups.length) return '<div class="weekly-export-absence-empty">Nenhuma indisponibilidade registrada no mês.</div>';
    return groups.map(group => {
      const items = group.entries.map(entry => {
        const hasNote = entry.note && entry.note !== '—' && entry.note !== '-';
        return `<li><span class="weekly-export-absence-period">${esc(entry.period)}</span>${hasNote ? `<span class="weekly-export-absence-note">${esc(entry.note)}</span>` : ''}</li>`;
      }).join('');
      return `<article class="weekly-export-absence-person"><h3>${esc(group.name)}</h3><ul>${items}</ul></article>`;
    }).join('');
  }

  function configureAbsencePage(page, groups, pageIndex, pageCount) {
    page.dataset.exportPolished = 'true';
    page.dataset.absencePage = `${pageIndex + 1}/${pageCount}`;
    const label = page.querySelector('.weekly-export-week-label');
    if (label) label.textContent = pageCount > 1 ? `Organizado por pessoa · ${pageIndex + 1} de ${pageCount}` : 'Organizado por pessoa';
    const content = page.querySelector('.weekly-export-absence-content');
    if (content) content.innerHTML = absenceCards(groups);
    replaceFooter(page);
    return page;
  }

  function polishAbsenceSheet(sheet) {
    if (!sheet || sheet.dataset.exportPolished === 'true') return;
    const groups = collectAbsenceGroups(sheet);
    const pages = groupChunks(groups);
    const parent = sheet.parentNode;
    if (!parent) return;
    const marker = sheet.nextSibling;
    pages.forEach((groupsForPage, index) => {
      const page = sheet.cloneNode(true);
      configureAbsencePage(page, groupsForPage, index, pages.length);
      parent.insertBefore(page, marker);
    });
    sheet.remove();
  }

  function polishRoot(root) {
    if (!root) return;
    ensureStyles();
    Array.from(root.querySelectorAll('.weekly-export-absence-sheet')).forEach(polishAbsenceSheet);
    Array.from(root.querySelectorAll('.weekly-export-sheet:not(.weekly-export-absence-sheet)')).forEach(polishScheduleSheet);
  }

  let previewQueued = false;
  function polishPreview() {
    previewQueued = false;
    polishRoot(scope.document.getElementById('monthly-export-preview'));
  }

  function queuePreviewPolish() {
    if (previewQueued) return;
    previewQueued = true;
    const schedule = typeof scope.requestAnimationFrame === 'function' ? scope.requestAnimationFrame.bind(scope) : callback => scope.setTimeout(callback, 0);
    schedule(polishPreview);
  }

  function cleanText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function titleMonth(value) {
    const text = cleanText(value);
    if (!text) return '';
    return text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1).toLocaleLowerCase('pt-BR');
  }

  function loadJsPdf() {
    if (scope.jspdf?.jsPDF) return Promise.resolve(scope.jspdf.jsPDF);
    if (scope.__musicIdeJsPdfPromise) return scope.__musicIdeJsPdfPromise;
    scope.__musicIdeJsPdfPromise = new Promise((resolve, reject) => {
      const script = scope.document.createElement('script');
      script.src = JSPDF_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.dataset.idePdfEngine = 'jspdf';
      script.addEventListener('load', () => scope.jspdf?.jsPDF ? resolve(scope.jspdf.jsPDF) : reject(new Error('Motor de PDF indisponível.')), { once: true });
      script.addEventListener('error', () => reject(new Error('Não foi possível carregar o motor de PDF.')), { once: true });
      scope.document.head.appendChild(script);
    });
    return scope.__musicIdeJsPdfPromise;
  }

  function textLines(doc, text, maxWidth) {
    const value = cleanText(text);
    if (!value) return [];
    const result = doc.splitTextToSize(value, maxWidth);
    return Array.isArray(result) ? result : [String(result)];
  }

  function extractEvent(eventNode) {
    const badge = eventNode.querySelector('.weekly-export-date-badge');
    return {
      weekday: cleanText(badge?.querySelector('strong')?.textContent),
      date: cleanText(badge?.querySelector('span')?.textContent),
      title: cleanText(eventNode.querySelector('.weekly-export-event-title h2')?.textContent) || 'Evento',
      location: cleanText(eventNode.querySelector('.weekly-export-location')?.textContent),
      assignments: Array.from(eventNode.querySelectorAll('.weekly-export-team p')).map(node => cleanText(node.textContent)).filter(Boolean)
    };
  }

  function extractSheetModel(sheet) {
    const month = titleMonth(sheet.querySelector('.weekly-export-heading strong')?.textContent);
    if (sheet.classList.contains('weekly-export-absence-sheet')) {
      return {
        type: 'absence',
        month,
        label: cleanText(sheet.querySelector('.weekly-export-week-label')?.textContent),
        people: Array.from(sheet.querySelectorAll('.weekly-export-absence-person')).map(card => ({
          name: cleanText(card.querySelector('h3')?.textContent),
          entries: Array.from(card.querySelectorAll('li')).map(item => ({
            period: cleanText(item.querySelector('.weekly-export-absence-period')?.textContent),
            note: cleanText(item.querySelector('.weekly-export-absence-note')?.textContent)
          }))
        }))
      };
    }
    return { type: 'schedule', month, events: Array.from(sheet.querySelectorAll('.weekly-export-event')).map(extractEvent) };
  }

  function setRgb(doc, method, color) {
    doc[method](color[0], color[1], color[2]);
  }

  function drawDecorations(doc) {
    setRgb(doc, 'setDrawColor', COLORS.decoration);
    doc.setLineWidth(0.45);
    doc.line(-12, 162, 82, -10);
    doc.circle(184, 220, 67, 'S');
    doc.setLineWidth(0.18);
    doc.circle(184, 220, 70, 'S');
  }

  function drawPageBase(doc) {
    setRgb(doc, 'setFillColor', COLORS.paper);
    doc.rect(0, 0, 210, 297, 'F');
    drawDecorations(doc);
    setRgb(doc, 'setFillColor', COLORS.lime);
    doc.rect(12, 12, 186, 1.65, 'F');
  }

  // Layout único do PDF: medir e desenhar usam exatamente as mesmas linhas,
  // para nenhum texto ser truncado ou cortado silenciosamente.
  const PAGE = Object.freeze({ top: 56, bottom: 278, gap: 4 });
  const pageHeight = () => PAGE.bottom - PAGE.top;

  function drawHeader(doc, kind, month, label) {
    setRgb(doc, 'setTextColor', COLORS.ink);
    doc.setFont('helvetica', 'bolditalic');
    doc.setFontSize(17);
    doc.text(kind, 14, 22.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(32);
    const monthLines = textLines(doc, month, label ? 118 : 182);
    doc.text(monthLines, 14, 36.5, { lineHeightFactor: 0.87 });
    if (label) {
      setRgb(doc, 'setTextColor', COLORS.muted);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.text(textLines(doc, label, 60), 196, 39, { align: 'right', lineHeightFactor: 1.05 });
    }
  }

  function drawFooter(doc, page) {
    setRgb(doc, 'setDrawColor', COLORS.border);
    doc.setLineWidth(0.2);
    doc.line(12, 285, 198, 285);
    setRgb(doc, 'setFillColor', COLORS.lime);
    doc.circle(13.5, 290, 0.9, 'F');
    setRgb(doc, 'setTextColor', COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text('IDE', 16, 291.1);
    const musicX = 16 + doc.getTextWidth('IDE') + 1.4;
    setRgb(doc, 'setTextColor', COLORS.violet);
    doc.setFontSize(6.7);
    doc.text('Music', musicX, 291.1);
    setRgb(doc, 'setTextColor', COLORS.muted);
    doc.setFontSize(5.8);
    doc.text(`PÁG. ${page} • COMUNIDADE IDE`, 197, 291.1, { align: 'right' });
  }

  function wrapWords(doc, value, firstWidth, restWidth) {
    const words = cleanText(value).split(' ').filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let width = firstWidth;
    let line = '';
    words.forEach(word => {
      const candidate = line ? `${line} ${word}` : word;
      if (doc.getTextWidth(candidate) <= width || !line) {
        if (doc.getTextWidth(candidate) > width && !line) {
          const parts = textLines(doc, word, width);
          parts.slice(0, -1).forEach(part => { lines.push(part); width = restWidth; });
          line = parts[parts.length - 1] || '';
        } else line = candidate;
      } else {
        lines.push(line); width = restWidth; line = word;
        if (doc.getTextWidth(line) > width) {
          const parts = textLines(doc, word, width);
          parts.slice(0, -1).forEach(part => lines.push(part));
          line = parts[parts.length - 1] || '';
        }
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function layoutEvent(doc, event, compact) {
    const cardW = 137;
    const innerW = cardW - 12;
    const titleLH = compact ? 4.3 : 5;
    const rowLH = compact ? 3.35 : 3.7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 10.5 : 12.5);
    const titleLines = textLines(doc, (event.title || 'Evento').toLocaleUpperCase('pt-BR'), innerW);
    doc.setFontSize(compact ? 6.8 : 7.3);
    const locationLines = event.location ? textLines(doc, event.location, innerW) : [];
    doc.setFontSize(compact ? 7.15 : 8);
    const rows = (event.assignments || []).map(item => {
      const colon = item.indexOf(':');
      const label = colon > -1 ? `${item.slice(0, colon + 1)} ` : '';
      const value = colon > -1 ? item.slice(colon + 1).trim() : item;
      doc.setFont('helvetica', 'bold');
      const labelW = label ? doc.getTextWidth(label) : 0;
      doc.setFont('helvetica', 'normal');
      const lines = wrapWords(doc, value, Math.max(24, innerW - labelW), innerW);
      return { label, labelW, lines: lines.length ? lines : [''] };
    });
    const rowLines = rows.reduce((sum, row) => sum + row.lines.length, 0);
    const height = Math.max(compact ? 31 : 37,
      6 + titleLines.length * titleLH + (locationLines.length ? locationLines.length * 3.6 + 1 : 0) + rowLines * rowLH + 5);
    return { event, compact, titleLines, locationLines, rows, titleLH, rowLH, height };
  }

  function measureEventHeight(doc, event, compact) {
    return layoutEvent(doc, event, compact).height;
  }

  // Evento maior que a página: divide as funções em cartões de continuação.
  function splitEvent(doc, event, compact) {
    const layout = layoutEvent(doc, event, compact);
    if (layout.height <= pageHeight()) return [layout];
    const chunks = [];
    let assignments = [];
    (event.assignments || []).forEach(item => {
      const trial = layoutEvent(doc, { ...event, assignments: [...assignments, item] }, compact);
      if (assignments.length && trial.height > pageHeight()) {
        chunks.push(assignments); assignments = [item];
      } else assignments.push(item);
    });
    if (assignments.length || !chunks.length) chunks.push(assignments);
    return chunks.map((chunk, index) => layoutEvent(doc, {
      ...event,
      title: index ? `${event.title} (continuação)` : event.title,
      location: index ? '' : event.location,
      assignments: chunk
    }, compact));
  }

  function paginateEvents(doc, events) {
    if (!events.length) return [{ layouts: [], compact: false }];
    let compact = events.length >= 4;
    let layouts = events.flatMap(event => splitEvent(doc, event, compact));
    const total = layouts.reduce((sum, l) => sum + l.height, 0) + PAGE.gap * Math.max(0, layouts.length - 1);
    if (!compact && total > pageHeight()) {
      compact = true;
      layouts = events.flatMap(event => splitEvent(doc, event, compact));
    }
    const pages = [];
    let page = [];
    let used = 0;
    layouts.forEach(layout => {
      const needed = (page.length ? PAGE.gap : 0) + layout.height;
      if (page.length && used + needed > pageHeight()) { pages.push(page); page = []; used = 0; }
      used += (page.length ? PAGE.gap : 0) + layout.height;
      page.push(layout);
    });
    if (page.length) pages.push(page);
    return pages.map(layoutsForPage => ({ layouts: layoutsForPage, compact }));
  }

  function drawEventCard(doc, layout, y) {
    const { event, compact, height } = layout;
    const badgeX = 14;
    const badgeW = 39;
    const cardX = 59;
    const cardW = 137;
    setRgb(doc, 'setFillColor', COLORS.lime);
    doc.roundedRect(badgeX, y, badgeW, height, Math.min(19.5, height / 2), Math.min(19.5, height / 2), 'F');
    setRgb(doc, 'setTextColor', COLORS.ink);
    doc.setFont('helvetica', 'bold');
    let weekdaySize = compact ? 17.5 : 21;
    const weekday = (event.weekday || 'DATA').toLocaleUpperCase('pt-BR');
    doc.setFontSize(weekdaySize);
    while (weekdaySize > 10 && doc.getTextWidth(weekday) > badgeW - 6) {
      weekdaySize -= 1; doc.setFontSize(weekdaySize);
    }
    doc.text(weekday, badgeX + badgeW / 2, y + height / 2 - 1.4, { align: 'center' });
    doc.setFontSize(compact ? 8.3 : 9.4);
    doc.text(event.date || '—', badgeX + badgeW / 2, y + height / 2 + 5, { align: 'center' });

    setRgb(doc, 'setFillColor', COLORS.white);
    setRgb(doc, 'setDrawColor', COLORS.ink);
    doc.setLineWidth(0.65);
    doc.roundedRect(cardX, y, cardW, height, 9.5, 9.5, 'FD');
    let cy = y + 6 + layout.titleLH - 1.2;
    setRgb(doc, 'setTextColor', COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 10.5 : 12.5);
    doc.text(layout.titleLines, cardX + 6, cy, { lineHeightFactor: layout.titleLH / (compact ? 10.5 : 12.5) * 2.835 });
    cy += layout.titleLines.length * layout.titleLH + 0.6;

    if (layout.locationLines.length) {
      setRgb(doc, 'setTextColor', COLORS.muted);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 6.8 : 7.3);
      doc.text(layout.locationLines, cardX + 6, cy, { lineHeightFactor: 1.15 });
      cy += layout.locationLines.length * 3.6 + 0.4;
    }

    setRgb(doc, 'setTextColor', COLORS.text);
    doc.setFontSize(compact ? 7.15 : 8);
    layout.rows.forEach(row => {
      row.lines.forEach((line, index) => {
        if (index === 0 && row.label) {
          doc.setFont('helvetica', 'bold');
          doc.text(row.label, cardX + 6, cy);
        }
        doc.setFont('helvetica', 'normal');
        doc.text(line, cardX + 6 + (index === 0 ? row.labelW : 0), cy);
        cy += layout.rowLH;
      });
    });
  }

  function drawSchedulePage(doc, model, page, label) {
    drawPageBase(doc);
    drawHeader(doc, 'escala', model.month, label || '');
    const layouts = page.layouts || [];
    if (!layouts.length) {
      setRgb(doc, 'setTextColor', COLORS.muted);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('Nenhuma escala encontrada neste mês.', 105, 120, { align: 'center' });
      return;
    }
    const sum = layouts.reduce((acc, l) => acc + l.height, 0);
    let gap = PAGE.gap;
    let y = PAGE.top;
    if (layouts.length === 1) y = PAGE.top + Math.max(0, (pageHeight() - sum) / 2);
    else if (layouts.length === 2 && sum < pageHeight() - 22) {
      gap = Math.max(13, (pageHeight() - sum) / 3);
      y = PAGE.top + gap;
    } else if (sum + PAGE.gap * (layouts.length - 1) < pageHeight()) {
      gap = Math.min(14, (pageHeight() - sum) / (layouts.length - 1));
    }
    layouts.forEach(layout => {
      drawEventCard(doc, layout, y);
      y += layout.height + gap;
    });
  }

  function absenceCardLines(doc, person, width) {
    const lines = [];
    (person.entries || []).forEach((entry, entryIndex) => {
      textLines(doc, entry.period, width).forEach(text => lines.push({ text, note: false, entryIndex }));
      if (entry.note) textLines(doc, `Obs.: ${entry.note}`, width).forEach(text => lines.push({ text, note: true, entryIndex }));
    });
    return lines;
  }

  function layoutAbsenceCard(doc, person, width) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    const nameLines = textLines(doc, person.name || 'Pessoa', width - 12);
    doc.setFontSize(6.8);
    const lines = absenceCardLines(doc, person, width - 8);
    const height = Math.max(20, 9 + nameLines.length * 4 + lines.length * 4.05 + 4);
    return { person, nameLines, lines, height };
  }

  function measureAbsenceCard(doc, person, width) {
    return layoutAbsenceCard(doc, person, width).height;
  }

  function splitAbsencePerson(doc, person, width) {
    if (layoutAbsenceCard(doc, person, width).height <= pageHeight()) return [person];
    const chunks = [];
    let entries = [];
    (person.entries || []).forEach(entry => {
      const trial = layoutAbsenceCard(doc, { ...person, entries: [...entries, entry] }, width);
      if (entries.length && trial.height > pageHeight()) { chunks.push(entries); entries = [entry]; }
      else entries.push(entry);
    });
    if (entries.length || !chunks.length) chunks.push(entries);
    return chunks.map((chunk, index) => ({
      name: index ? `${person.name} (continuação)` : person.name,
      entries: chunk
    }));
  }

  // Linhas de 2 colunas na ordem de leitura, paginadas pela altura real.
  function paginateAbsence(doc, people) {
    const width = 90;
    const expanded = (people || []).flatMap(person => splitAbsencePerson(doc, person, width));
    if (!expanded.length) return [[]];
    const pages = [];
    let page = [];
    let used = 0;
    for (let i = 0; i < expanded.length; i += 2) {
      const row = expanded.slice(i, i + 2).map(person => layoutAbsenceCard(doc, person, width));
      const rowHeight = Math.max(...row.map(card => card.height));
      const needed = (page.length ? 3 : 0) + rowHeight;
      if (page.length && used + needed > pageHeight()) { pages.push(page); page = []; used = 0; }
      used += (page.length ? 3 : 0) + rowHeight;
      page.push(row);
    }
    if (page.length) pages.push(page);
    return pages;
  }

  function drawAbsenceCard(doc, card, x, y, width) {
    setRgb(doc, 'setFillColor', COLORS.white);
    setRgb(doc, 'setDrawColor', COLORS.border);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, width, card.height, 4.5, 4.5, 'FD');
    setRgb(doc, 'setFillColor', COLORS.lime);
    doc.roundedRect(x + 3.5, y + 3.6, 1.35, 5.2, 0.7, 0.7, 'F');
    setRgb(doc, 'setTextColor', COLORS.ink);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.text(card.nameLines, x + 7, y + 7.7, { lineHeightFactor: 1.15 });
    let cy = y + 9 + card.nameLines.length * 4;
    doc.setFontSize(6.8);
    let lastEntry = -1;
    card.lines.forEach(line => {
      if (line.entryIndex !== lastEntry && lastEntry !== -1) {
        setRgb(doc, 'setDrawColor', COLORS.border);
        doc.setLineWidth(0.12);
        doc.line(x + 4, cy - 2.35, x + width - 4, cy - 2.35);
      }
      lastEntry = line.entryIndex;
      setRgb(doc, 'setTextColor', line.note ? COLORS.muted : COLORS.text);
      doc.setFont('helvetica', line.note ? 'normal' : 'bold');
      doc.text(line.text, x + 4, cy);
      cy += 4.05;
    });
  }

  function drawAbsencePage(doc, model, rows, label) {
    drawPageBase(doc);
    drawHeader(doc, 'indisponibilidades', model.month, label || model.label);
    if (!rows || !rows.length) {
      setRgb(doc, 'setTextColor', COLORS.muted);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('Nenhuma indisponibilidade registrada no mês.', 105, 120, { align: 'center' });
      return;
    }
    const x = [13, 107];
    const width = 90;
    let y = PAGE.top;
    rows.forEach(row => {
      const rowHeight = Math.max(...row.map(card => card.height));
      row.forEach((card, col) => drawAbsenceCard(doc, card, x[col], y, width));
      y += rowHeight + 3;
    });
  }

  async function generateStaticPdf() {
    polishPreview();
    const preview = scope.document.getElementById('monthly-export-preview');
    const sheets = Array.from(preview?.querySelectorAll('.weekly-export-sheet') || []);
    if (!sheets.length) throw new Error('A prévia ainda não está pronta.');
    const jsPDF = await loadJsPdf();
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true, precision: 2 });
    const month = selectedExportMonth();
    doc.setProperties({
      title: `IDE Music — Escalas ${month || ''}`.trim(),
      subject: 'Escalas mensais do IDE Music',
      author: 'IDE Music · Comunidade IDE',
      creator: 'IDE Music',
      keywords: 'IDE Music, escalas, louvor, Comunidade IDE'
    });
    if (typeof doc.setCreationDate === 'function') doc.setCreationDate(new Date());
    const models = sheets.map(extractSheetModel);
    // Expande em páginas reais: semana cheia ou muitas indisponibilidades
    // geram páginas de continuação em vez de estourar/cortar conteúdo.
    const pages = [];
    let absencePeople = null;
    let absenceMonth = '';
    models.forEach(model => {
      if (model.type === 'absence') {
        absenceMonth = model.month;
        absencePeople = (absencePeople || []).concat(model.people || []);
        return;
      }
      const eventPages = paginateEvents(doc, model.events || []);
      eventPages.forEach((page, index) => pages.push({
        draw: () => drawSchedulePage(doc, model, page,
          eventPages.length > 1 ? `Continuação · ${index + 1} de ${eventPages.length}` : '')
      }));
    });
    if (absencePeople) {
      const absencePages = paginateAbsence(doc, absencePeople);
      absencePages.forEach((rows, index) => pages.push({
        draw: () => drawAbsencePage(doc, { month: absenceMonth }, rows,
          absencePages.length > 1 ? `Organizado por pessoa · ${index + 1} de ${absencePages.length}` : 'Organizado por pessoa')
      }));
    }
    pages.forEach((page, index) => {
      if (index > 0) doc.addPage('a4', 'portrait');
      page.draw();
      drawFooter(doc, index + 1);
    });
    doc.save(`IDE-Music-Escalas-${month || 'mensal'}.pdf`);
  }

  let generating = false;
  async function interceptExport(event) {
    const button = event.target?.closest?.('#monthly-export-button');
    if (!button) return;
    const preview = scope.document.getElementById('monthly-export-preview');
    if (!preview?.querySelector('.weekly-export-sheet')) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    if (generating) return;
    generating = true;
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<i class="fa-solid fa-file-pdf" aria-hidden="true"></i> Gerando PDF…';
    try {
      await generateStaticPdf();
    } catch (error) {
      console.error('Falha ao gerar PDF estático.', error);
      let errorNode = scope.document.getElementById('monthly-export-error');
      if (!errorNode) {
        errorNode = scope.document.createElement('p');
        errorNode.id = 'monthly-export-error';
        errorNode.setAttribute('role', 'alert');
        preview?.prepend(errorNode);
      }
      errorNode.textContent = 'Não foi possível gerar o PDF agora. Verifique sua conexão e tente novamente.';
    } finally {
      button.disabled = false;
      button.innerHTML = original;
      generating = false;
    }
  }

  function bootstrap() {
    ensureStyles();
    queuePreviewPolish();
    if (typeof scope.MutationObserver === 'function' && scope.document.body) {
      const observer = new scope.MutationObserver(queuePreviewPolish);
      observer.observe(scope.document.body, { childList: true, subtree: true });
      scope.__musicIdeScheduleExportPolishObserver = observer;
    }
    scope.document.addEventListener('click', interceptExport, true);
    loadJsPdf().catch(() => {});
    scope.addEventListener('beforeprint', () => polishRoot(scope.document.getElementById('schedule-print-report')));
  }

  scope.MusicIdeScheduleExportPolish = {
    ABSENCE_PEOPLE_PER_PAGE,
    normalizeAbsencePeriod,
    collectAbsenceGroups,
    groupChunks,
    polishRoot,
    extractSheetModel,
    layoutEvent,
    paginateEvents,
    paginateAbsence,
    generateStaticPdf
  };

  if (scope.document.readyState === 'loading') scope.document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  else bootstrap();
})(typeof window !== 'undefined' ? window : null);