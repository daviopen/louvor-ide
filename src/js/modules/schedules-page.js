(function initSchedulesPage(scope) {
  if (!scope || !scope.document) return;
  const params = new URLSearchParams(scope.location.search);
  const view = params.get('view') || '';
  if (params.get('section') !== 'schedules' || view) return;

  const DEFAULT_FILTERS = { term: '', person: 'ALL', functionId: 'ALL', from: '', to: '', status: 'ALL', sort: 'DATE_ASC' };
  const validSorts = new Set(['DATE_ASC', 'DATE_DESC', 'EVENT_ASC', 'EVENT_DESC']);
  const initialSort = validSorts.has(params.get('sort')) ? params.get('sort') : DEFAULT_FILTERS.sort;
  const state = {
    data: null,
    scheduleId: params.get('scheduleId') || null,
    filters: {
      term: params.get('q') || DEFAULT_FILTERS.term,
      person: params.get('person') || DEFAULT_FILTERS.person,
      functionId: params.get('function') || DEFAULT_FILTERS.functionId,
      from: params.get('from') || DEFAULT_FILTERS.from,
      to: params.get('to') || DEFAULT_FILTERS.to,
      status: ['COMPLETE', 'DRAFT'].includes(params.get('status')) ? params.get('status') : DEFAULT_FILTERS.status,
      sort: initialSort
    },
    picker: { scheduleId: null, slotId: null }
  };
  let repository;
  let service;
  const el = id => scope.document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>'\"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt',"'":'&#39;','\"':'&quot;' }[c]));
  const dateKey = value => scope.MusicIdeScheduleService.dateKey(value);
  const formatDate = value => { const key = dateKey(value); return key ? new Intl.DateTimeFormat('pt-BR').format(new Date(`${key}T12:00:00`)) : 'Data a definir'; };
  const userId = user => user.id || user.uid;
  const scheduleEvent = item => item.event || {};

  function syncListState() {
    if (state.scheduleId) return '';
    const navigation = scope.MusicIdeNavigationState;
    if (navigation) {
      const href = navigation.replaceQuery({
        q: state.filters.term,
        person: state.filters.person,
        function: state.filters.functionId,
        from: state.filters.from,
        to: state.filters.to,
        status: state.filters.status,
        sort: state.filters.sort
      }, { person: DEFAULT_FILTERS.person, function: DEFAULT_FILTERS.functionId, sort: DEFAULT_FILTERS.sort, status: DEFAULT_FILTERS.status });
      navigation.remember('schedules', href);
      return href;
    }
    return `module.html?section=schedules`;
  }

  function listUrl() {
    const navigation = scope.MusicIdeNavigationState;
    return navigation ? navigation.resolveReturnUrl('module.html?section=schedules', 'schedules') : 'module.html?section=schedules';
  }

  function editorUrl(scheduleId) {
    const target = `module.html?section=schedules&scheduleId=${encodeURIComponent(scheduleId)}`;
    const navigation = scope.MusicIdeNavigationState;
    return navigation ? navigation.withReturnTo(target) : target;
  }

  function injectShell() {
    const placeholder = el('module-placeholder');
    if (!placeholder) return false;
    placeholder.className = 'schedules-page';
    placeholder.innerHTML = `<div class="schedules-page__inner" id="schedules-root"></div>
      <div id="schedule-person-backdrop" hidden role="presentation" style="position:fixed;inset:0;z-index:var(--ide-z-modal,10000);background:rgba(0,0,0,.68);padding:max(1rem,env(safe-area-inset-top)) max(.625rem,env(safe-area-inset-right)) max(1rem,env(safe-area-inset-bottom)) max(.625rem,env(safe-area-inset-left));display:none;place-items:center;">
        <section id="schedule-person-dialog" class="schedule-person-options" role="dialog" aria-modal="true" aria-labelledby="schedule-person-dialog-title" style="position:relative;top:auto;left:auto;right:auto;bottom:auto;transform:none;width:min(480px,100%);max-height:min(76dvh,600px);box-shadow:var(--ide-shadow-overlay);overflow:auto;" tabindex="-1"></section>
      </div>
      <div id="schedules-toast" class="schedules-toast" role="status" aria-live="polite" hidden></div>`;
    const backdrop = el('schedule-person-backdrop');
    if (!backdrop) return false;
    backdrop.hidden = true;
    backdrop.style.display = 'none';
    backdrop.addEventListener('click', event => { if (event.target === backdrop) closePersonPicker(); });
    scope.document.addEventListener('keydown', event => { if (event.key === 'Escape' && !backdrop.hidden) closePersonPicker(); });
    return true;
  }

  function toast(message, type='success') {
    const node = el('schedules-toast'); if (!node) return;
    node.textContent=message; node.dataset.type=type; node.hidden=false;
    clearTimeout(toast.timer); toast.timer=setTimeout(()=>{node.hidden=true;},4500);
  }
  // Confirmação dentro da própria tela (design system), sem diálogo nativo do
  // navegador: window.confirm é cancelado automaticamente por navegadores
  // automatizados e bloqueava dupla função e remoção de posição.
  // Resolve true ao confirmar; cancelar, Escape ou clicar fora resolve false
  // sem alterar nada.
  function confirmAction({ title='Confirmar ação', message='', confirmLabel='Confirmar', cancelLabel='Cancelar', danger=false }={}) {
    return new Promise(resolve => {
      const doc = scope.document;
      const previouslyFocused = doc.activeElement;
      const backdrop = doc.createElement('div');
      backdrop.className = 'ide-overlay schedule-confirm-overlay';
      const dialog = doc.createElement('section');
      dialog.className = 'ide-modal schedule-confirm-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'schedule-confirm-title');
      dialog.setAttribute('aria-describedby', 'schedule-confirm-message');
      const heading = doc.createElement('h2');
      heading.className = 'ide-modal__title';
      heading.id = 'schedule-confirm-title';
      heading.textContent = title;
      const body = doc.createElement('div');
      body.className = 'ide-modal__body';
      body.id = 'schedule-confirm-message';
      body.textContent = message;
      const actions = doc.createElement('div');
      actions.className = 'ide-modal__actions';
      const cancelButton = doc.createElement('button');
      cancelButton.type = 'button';
      cancelButton.className = 'ide-button ide-button--ghost';
      cancelButton.textContent = cancelLabel;
      const confirmButton = doc.createElement('button');
      confirmButton.type = 'button';
      confirmButton.className = `ide-button ${danger ? 'ide-button--danger' : 'ide-button--primary'}`;
      confirmButton.textContent = confirmLabel;
      actions.append(cancelButton, confirmButton);
      dialog.append(heading, body, actions);
      backdrop.appendChild(dialog);
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        doc.removeEventListener('keydown', onKeydown, true);
        backdrop.remove();
        if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
        resolve(value);
      };
      const onKeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); finish(false); return; }
        if (event.key !== 'Tab') return;
        const focusables = [cancelButton, confirmButton];
        const index = focusables.indexOf(doc.activeElement);
        event.preventDefault();
        const next = event.shiftKey
          ? focusables[(index <= 0 ? focusables.length : index) - 1]
          : focusables[(index + 1) % focusables.length];
        next.focus();
      };
      cancelButton.addEventListener('click', () => finish(false));
      confirmButton.addEventListener('click', () => finish(true));
      backdrop.addEventListener('click', event => { if (event.target === backdrop) finish(false); });
      doc.addEventListener('keydown', onKeydown, true);
      doc.body.appendChild(backdrop);
      cancelButton.focus();
    });
  }
  function userName(id) { const user=state.data.users.find(item=>userId(item)===id); return user?.name||user?.email||'Usuário'; }
  function functionName(id) { return state.data.functions.find(item=>item.id===id)?.name||'Função'; }
  function currentSchedule() { return state.data?.schedules?.find(item=>item.id===state.scheduleId) || null; }
  function memberForSlot(schedule, slotId) { return schedule.members.find(item=>item.active!==false&&item.slotId===slotId); }
  function userPhoto(user) { return user && (user.photoURL || user.photoUrl || user.avatarUrl || user.avatarURL || user.profileImage || user.imageUrl || user.imageURL) || ''; }
  function userInitials(user) {
    const name=String(user?.name||user?.email||'?').trim();
    const parts=name.split(/\s+/).filter(Boolean);
    return esc(((parts[0]?.[0]||'?')+(parts.length>1?(parts.at(-1)?.[0]||''):'')).toUpperCase());
  }
  function renderAvatar(user, className='schedule-avatar') {
    const photo=userPhoto(user);
    if(photo) return `<span class="${className}"><img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
    return `<span class="${className}" aria-hidden="true">${userInitials(user)}</span>`;
  }
  function slotFunctionLabel(schedule, slot) {
    const slots=Array.isArray(schedule?.slots)?schedule.slots:[];
    const matches=slots.filter(item=>item.functionId===slot.functionId);
    const base=functionName(slot.functionId);
    if(matches.length<=1)return base;
    const position=matches.findIndex(item=>item.id===slot.id)+1;
    return `${base} ${position > 0 ? position : 1}`;
  }
  function functionColorIndex(functionId) {
    const index=state.data.functions.findIndex(item=>item.id===functionId);
    return ((index < 0 ? 0 : index) % 8) + 1;
  }
  function renderFunctionDot(functionId) {
    return `<span class="schedule-function-dot schedule-function-dot--${functionColorIndex(functionId)}" aria-hidden="true"></span>`;
  }
  function recomputeSchedule(schedule) {
    schedule.completeness = scope.MusicIdeScheduleService.scheduleCompleteness(schedule, schedule.members || []);
    schedule.status = schedule.completeness.complete ? 'COMPLETE' : 'DRAFT';
  }
  function orderScheduleSlots(schedule) {
    if (typeof scope.MusicIdeScheduleService.sortSlotsByFunction === 'function') {
      schedule.slots = scope.MusicIdeScheduleService.sortSlotsByFunction(schedule.slots || [], state.data.functions || []);
    }
  }

  function matchesFilters(schedule) {
    const event=scheduleEvent(schedule), f=state.filters, term=f.term.trim().toLocaleLowerCase('pt-BR');
    if (term && ![event.name,event.location,event.theme].filter(Boolean).join(' ').toLocaleLowerCase('pt-BR').includes(term)) return false;
    if (!scope.MusicIdeScheduleService.matchesListPeriodAndStatus(schedule, f)) return false;
    if (f.person!=='ALL'&&!schedule.members.some(item=>item.active!==false&&item.userId===f.person)) return false;
    if (f.functionId!=='ALL'&&!schedule.members.some(item=>item.active!==false&&item.functionId===f.functionId)) return false;
    return true;
  }
  function compareSchedules(a,b) {
    const eventA=scheduleEvent(a), eventB=scheduleEvent(b);
    const dateA=dateKey(eventA.date||a.eventDate), dateB=dateKey(eventB.date||b.eventDate);
    if(state.filters.sort==='DATE_DESC') return dateB.localeCompare(dateA);
    if(state.filters.sort==='EVENT_ASC') return String(eventA.name||'').localeCompare(String(eventB.name||''),'pt-BR',{sensitivity:'base'});
    if(state.filters.sort==='EVENT_DESC') return String(eventB.name||'').localeCompare(String(eventA.name||''),'pt-BR',{sensitivity:'base'});
    return dateA.localeCompare(dateB);
  }

  function renderSummaryCard(schedule) {
    const event=scheduleEvent(schedule), members=schedule.members.filter(item=>item.active!==false);
    const complete=schedule.completeness.complete;
    const people=members.length?members.slice(0,5).map(m=>`<span class="schedule-summary-person"><strong>${esc(userName(m.userId))}</strong> · ${esc(functionName(m.functionId))}</span>`).join(''):'<span class="schedule-summary-person schedule-summary-person--empty">Nenhuma pessoa escalada ainda</span>';
    const action=state.data.access.canEdit
      ? `<a class="ide-button ide-button--primary ide-button--sm" href="${editorUrl(schedule.id)}" aria-label="Editar escala de ${esc(event.name||'evento')}"><i class="fa-solid fa-pen-to-square" aria-hidden="true"></i> Editar escala</a>`
      : `<a class="ide-button ide-button--secondary ide-button--sm" href="${editorUrl(schedule.id)}" aria-label="Visualizar escala de ${esc(event.name||'evento')}"><i class="fa-solid fa-eye" aria-hidden="true"></i> Visualizar escala</a>`;
    return `<article class="schedule-summary-card"><div class="schedule-summary-card__main"><span class="schedule-card__date">${esc(formatDate(event.date||schedule.eventDate))}${event.time||schedule.eventTime?` · ${esc(event.time||schedule.eventTime)}`:''}</span><h2>${esc(event.name||'Evento')}</h2>${event.location?`<p>${esc(event.location)}</p>`:''}<div class="schedule-summary-people">${people}${members.length>5?`<span>+ ${members.length-5} integrante(s)</span>`:''}</div></div><div class="schedule-summary-card__aside"><span class="${complete?'ide-badge ide-badge--success':'ide-badge ide-badge--warning'}">${complete?'Completa':'Incompleta'}</span><small>${schedule.completeness.filled}/${schedule.completeness.total} posições preenchidas</small>${action}</div></article>`;
  }

  function renderListView() {
    const root = el('schedules-root');
    if (!root) return;
    const filtersWereOpen = el('schedules-filter-panel')?.open === true;
    syncListState();
    scope.document.title='IDE Music — Escalas';
    const items=state.data.schedules.filter(matchesFilters).sort(compareSchedules);
    const intro=state.data.access.canEdit?'Consulte as escalas por evento e abra uma por vez para edição.':'Consulte as escalas por evento e visualize integrantes e funções sem alterar dados.';
    root.innerHTML=`<header class="schedules-header"><div><div class="ide-module-kicker">Escalas · Operação</div><h1>Escalas</h1><p>${intro} Por padrão, são exibidas as escalas de hoje em diante. Para consultar anteriores, filtre o período.</p></div></header><details id="schedules-filter-panel" class="ide-filter-panel" data-filter-panel="schedules"><summary class="ide-filter-panel__summary"><span class="ide-filter-panel__summary-main"><i class="fa-solid fa-sliders" aria-hidden="true"></i> Filtros <span class="ide-filter-panel__badge">0</span></span><span class="ide-filter-panel__summary-meta"><span class="ide-filter-panel__state">Mostrar</span></span></summary><div class="ide-filter-panel__body"><section class="schedules-filters" aria-label="Filtros de escalas"><label><span>Buscar evento</span><input id="schedule-filter-term" class="ide-field__control ide-field__input" type="search" placeholder="Evento ou local" value="${esc(state.filters.term)}"></label><label><span>Pessoa</span><select id="schedule-filter-person" class="ide-field__control ide-select" data-filter-neutral="ALL"><option value="ALL">Todas</option>${state.data.users.map(u=>`<option value="${esc(userId(u))}" ${state.filters.person===userId(u)?'selected':''}>${esc(u.name||u.email)}</option>`).join('')}</select></label><label><span>Função</span><select id="schedule-filter-function" class="ide-field__control ide-select" data-filter-neutral="ALL"><option value="ALL">Todas</option>${state.data.functions.map(fn=>`<option value="${esc(fn.id)}" ${state.filters.functionId===fn.id?'selected':''}>${esc(fn.name)}</option>`).join('')}</select></label><label><span>Status</span><select id="schedule-filter-status" class="ide-field__control ide-select" data-filter-neutral="ALL"><option value="ALL">Todos</option><option value="COMPLETE" ${state.filters.status==='COMPLETE'?'selected':''}>Completa</option><option value="DRAFT" ${state.filters.status==='DRAFT'?'selected':''}>Incompleta</option></select></label><label><span>De</span><input id="schedule-filter-from" class="ide-field__control ide-field__input" type="date" value="${esc(state.filters.from)}"></label><label><span>Até</span><input id="schedule-filter-to" class="ide-field__control ide-field__input" type="date" value="${esc(state.filters.to)}"></label><label><span>Ordenar por</span><select id="schedule-sort" class="ide-field__control ide-select" data-filter-neutral="DATE_ASC"><option value="DATE_ASC" ${state.filters.sort==='DATE_ASC'?'selected':''}>Data · mais próxima primeiro</option><option value="DATE_DESC" ${state.filters.sort==='DATE_DESC'?'selected':''}>Data · mais distante primeiro</option><option value="EVENT_ASC" ${state.filters.sort==='EVENT_ASC'?'selected':''}>Evento · A–Z</option><option value="EVENT_DESC" ${state.filters.sort==='EVENT_DESC'?'selected':''}>Evento · Z–A</option></select></label><button id="schedule-clear-filters" class="ide-button ide-button--ghost" type="button"><i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i> Limpar filtros</button></section></div></details><div class="ide-empty-state" ${items.length?'hidden':''}><strong>Nenhuma escala encontrada</strong><span>Ajuste os filtros ou crie um evento primeiro.</span></div><section class="schedule-summary-list" aria-live="polite">${items.map(renderSummaryCard).join('')}</section>`;
    if (scope.MusicIdeFilterPanels) scope.MusicIdeFilterPanels.bootstrap();
    if (filtersWereOpen) { const panel = el('schedules-filter-panel'); if (panel) { panel.open = true; panel.dispatchEvent(new Event('toggle')); } }
    wireListFilters();
  }

  function normalizeSearch(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').trim();
  }
  function renderPersonOption(user, currentUserId, exception=false) {
    const name=user.name||user.email||'Usuário';
    const action=exception?'select-exception':'select-person';
    const hint=exception?'<small>⚠️ Indisponível nesta data · exige exceção administrativa com motivo</small>':'';
    return `<button class="schedule-person-option${exception?' schedule-person-option--exception':''}${currentUserId===userId(user)?' is-selected':''}" type="button" data-modal-action="${action}" data-user-id="${esc(userId(user))}" data-person-name="${esc(normalizeSearch(name))}">${renderAvatar(user,'schedule-person-option__avatar')}<span><strong>${esc(name)}</strong>${hint}</span>${currentUserId===userId(user)?'<i class="fa-solid fa-check" aria-hidden="true"></i>':''}</button>`;
  }

  // Exceção administrativa: confirmação dentro da tela com motivo obrigatório.
  // Resolve o motivo (texto) ao confirmar; cancelar/Escape resolve null e
  // nada é alterado. O motivo vai para exception.reason e para a auditoria.
  function exceptionReasonDialog(user, slotLabel) {
    return new Promise(resolve => {
      const doc = scope.document;
      const previouslyFocused = doc.activeElement;
      const backdrop = doc.createElement('div');
      backdrop.className = 'ide-overlay schedule-confirm-overlay';
      const dialog = doc.createElement('section');
      dialog.className = 'ide-modal schedule-confirm-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', 'schedule-exception-title');
      dialog.setAttribute('aria-describedby', 'schedule-exception-message');
      const heading = doc.createElement('h2');
      heading.className = 'ide-modal__title';
      heading.id = 'schedule-exception-title';
      heading.textContent = 'Exceção administrativa';
      const body = doc.createElement('div');
      body.className = 'ide-modal__body';
      body.id = 'schedule-exception-message';
      body.textContent = `${user.name || user.email || 'Esta pessoa'} está indisponível para este evento. Escalar em ${slotLabel} mesmo assim exige um motivo, que fica registrado na escala e na auditoria. A indisponibilidade original é preservada.`;
      const label = doc.createElement('label');
      label.className = 'ide-field';
      const labelText = doc.createElement('span');
      labelText.className = 'ide-field__label';
      labelText.textContent = 'Motivo da exceção (obrigatório)';
      const reason = doc.createElement('textarea');
      reason.className = 'ide-field__control schedule-exception-reason';
      reason.rows = 3;
      reason.maxLength = 240;
      reason.placeholder = 'Ex.: escala aprovada pelo líder; pessoa confirmou presença.';
      label.append(labelText, reason);
      const actions = doc.createElement('div');
      actions.className = 'ide-modal__actions';
      const cancelButton = doc.createElement('button');
      cancelButton.type = 'button';
      cancelButton.className = 'ide-button ide-button--ghost';
      cancelButton.textContent = 'Cancelar';
      const confirmButton = doc.createElement('button');
      confirmButton.type = 'button';
      confirmButton.className = 'ide-button ide-button--primary';
      confirmButton.textContent = 'Escalar com exceção';
      confirmButton.disabled = true;
      actions.append(cancelButton, confirmButton);
      dialog.append(heading, body, label, actions);
      backdrop.appendChild(dialog);
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        doc.removeEventListener('keydown', onKeydown, true);
        backdrop.remove();
        if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
        resolve(value);
      };
      const onKeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); finish(null); }
      };
      reason.addEventListener('input', () => { confirmButton.disabled = reason.value.trim().length < 3; });
      cancelButton.addEventListener('click', () => finish(null));
      confirmButton.addEventListener('click', () => finish(reason.value.trim()));
      backdrop.addEventListener('click', event => { if (event.target === backdrop) finish(null); });
      doc.addEventListener('keydown', onKeydown, true);
      doc.body.appendChild(backdrop);
      reason.focus();
    });
  }

  function currentUserId() { return scope.currentMusicIdeUser?.uid || scope.currentMusicIdeUser?.id || ''; }
  function pendingSwapForSlot(scheduleId, slotId) { return (state.data?.swapRequests || []).find(item => item.scheduleId===scheduleId && item.slotId===slotId && item.status==='PENDING') || null; }
  function userUnavailable(id,event) { return (state.data?.unavailability||[]).some(item=>item.userId===id&&scope.MusicIdeScheduleService.unavailabilityMatches(item,event)); }

  function renderSlot(schedule, slot) {
    const member=memberForSlot(schedule,slot.id);
    const current=member?state.data.users.find(user=>userId(user)===member.userId):null;
    const roleLabel=slotFunctionLabel(schedule,slot);
    const roleDot=renderFunctionDot(slot.functionId);
    const avatar=current?renderAvatar(current):'<span class="schedule-avatar schedule-avatar--empty" aria-hidden="true"><i class="fa-solid fa-user-plus"></i></span>';
    const pendingSwap=pendingSwapForSlot(schedule.id,slot.id);
    const mine=member?.userId===currentUserId();
    const swapActions=member&&mine
      ? pendingSwap
        ? `<div class="schedule-swap-status"><span class="ide-badge ide-badge--warning">Troca aguardando aceite</span><button class="ide-button ide-button--ghost ide-button--sm" data-action="cancel-swap" data-swap-id="${esc(pendingSwap.id)}" type="button">Cancelar pedido</button></div>`
        : `<button class="ide-button ide-button--secondary ide-button--sm" data-action="open-swap-picker" type="button"><i class="fa-solid fa-right-left" aria-hidden="true"></i> Solicitar troca</button>`
      : '';
    const incomingSwap=pendingSwap&&pendingSwap.targetUserId===currentUserId()
      ? `<div class="schedule-swap-response"><span>Solicitação de troca recebida</span><button class="ide-button ide-button--primary ide-button--sm" data-action="accept-swap" data-swap-id="${esc(pendingSwap.id)}" type="button">Aceitar</button><button class="ide-button ide-button--secondary ide-button--sm" data-action="reject-swap" data-swap-id="${esc(pendingSwap.id)}" type="button">Recusar</button></div>`
      : '';
    const personControl=state.data.access.canEdit?`<button class="schedule-person-trigger" type="button" data-action="open-person-picker" aria-haspopup="dialog"><span class="schedule-person-trigger__content">${current?renderAvatar(current,'schedule-person-trigger__avatar'):'<span class="schedule-person-trigger__avatar schedule-avatar--empty" aria-hidden="true"><i class="fa-solid fa-user-plus"></i></span>'}<span><small>${member?'Pessoa escalada':'Selecionar pessoa'}</small><strong>${current?esc(current.name||current.email):'Escolher integrante'}</strong></span></span><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button>`:`<div class="schedule-person-readonly">${current?renderAvatar(current,'schedule-person-trigger__avatar'):''}<strong>${current?esc(current.name||current.email):'Nenhuma pessoa definida'}</strong></div>`;
    return `<article class="schedule-slot" data-slot-id="${esc(slot.id)}"><div class="schedule-slot__identity">${avatar}<div><span class="schedule-slot__label">Função</span><strong class="schedule-function-name">${roleDot}${esc(roleLabel)}</strong><span>${member?'Posição preenchida':'Aguardando pessoa'}</span>${member?.exception?.override?`<span class="ide-badge ide-badge--warning schedule-exception-badge" title="${esc(member.exception.reason||'')}">Exceção administrativa</span>`:''}</div></div><div class="schedule-slot__controls">${personControl}<div class="schedule-slot__actions">${member&&state.data.access.canEdit?`<button class="ide-button ide-button--secondary ide-button--sm" data-action="remove-member" data-member-id="${esc(member.id)}" type="button"><i class="fa-solid fa-user-minus" aria-hidden="true"></i> Remover pessoa</button>`:''}${swapActions}${incomingSwap}${state.data.access.canEdit?'<button class="ide-button ide-button--ghost ide-button--sm schedule-remove-slot" data-action="remove-slot" type="button" aria-label="Remover função"><i class="fa-solid fa-trash-can" aria-hidden="true"></i><span>Remover função</span></button>':''}</div></div></article>`;
  }

  function renderEditorView() {
    const schedule=currentSchedule(), root=el('schedules-root');
    if (!root) return;
    if (!schedule) { root.innerHTML=`<div class="ide-empty-state"><strong>Escala não encontrada</strong><a class="ide-button ide-button--secondary" href="${listUrl()}">Voltar para Escalas</a></div>`; return; }
    orderScheduleSlots(schedule);
    const event=scheduleEvent(schedule), slots=Array.isArray(schedule.slots)?schedule.slots:[], complete=schedule.completeness.complete;
    const addOptions=state.data.functions.map(fn=>`<option value="${esc(fn.id)}">${esc(fn.name)}</option>`).join('');
    const editable=state.data.access.canEdit;
    const emptySlots=`<div class="ide-empty-state schedule-empty"><strong>Nenhuma função adicionada</strong><span>${editable?'Adicione as funções necessárias para este evento.':'Esta escala ainda não possui funções definidas.'}</span></div>`;
    scope.document.title=`IDE Music — ${event.name||(editable?'Editar escala':'Visualizar escala')}`;
    root.innerHTML=`<nav class="schedule-breadcrumb" aria-label="Breadcrumb"><a href="${listUrl()}">Escalas</a><span>/</span><span>${esc(event.name||'Evento')}</span></nav><header class="schedule-editor-header"><div><a class="schedule-back" href="${listUrl()}"><i class="fa-solid fa-arrow-left"></i> Voltar para escalas</a><span class="schedule-card__date">${esc(formatDate(event.date||schedule.eventDate))}${event.time||schedule.eventTime?` · ${esc(event.time||schedule.eventTime)}`:''}</span><h1>${esc(event.name||'Evento')}</h1>${event.location?`<p>${esc(event.location)}</p>`:''}</div><div class="schedule-card__status"><span class="${complete?'ide-badge ide-badge--success':'ide-badge ide-badge--warning'}">${complete?'Completa':'Incompleta'}</span><small>${schedule.completeness.filled}/${schedule.completeness.total} posições preenchidas</small></div></header><section class="schedule-editor-card" data-schedule-id="${esc(schedule.id)}"><div class="schedule-editor-card__heading"><div><span class="ide-module-kicker">Equipe do evento</span><h2>${editable?'Monte a escala':'Visualize a escala'}</h2><p>${editable?'Selecione pessoas disponíveis para cada função. Indisponíveis só entram por exceção administrativa com motivo.':'Confira as pessoas escaladas e suas respectivas funções.'}</p></div><strong>${slots.length} posições</strong></div><div class="schedule-slots">${slots.length?slots.map(slot=>renderSlot(schedule,slot)).join(''):emptySlots}</div>${editable?`<footer class="schedule-card__footer"><div><span>Precisa de outra posição?</span><small>Adicione apenas para este evento.</small></div><div class="schedule-card__footer-actions"><select class="ide-field__control ide-select" data-new-function aria-label="Função para adicionar à escala"><option value="">Adicionar função...</option>${addOptions}</select><button class="ide-button ide-button--primary ide-button--sm" data-action="add-slot" type="button"><i class="fa-solid fa-plus" aria-hidden="true"></i> Adicionar função</button></div></footer>`:''}</section>`;
    root.onclick=handleEditorClick;
  }

  function openSwapPicker(schedule, slot) {
    const candidates=service.swapCandidates(slot.functionId,scheduleEvent(schedule),state.data).filter(item=>userId(item.user)!==currentUserId());
    const dialog=el('schedule-person-dialog'); if(!dialog)return;
    state.picker={scheduleId:schedule.id,slotId:slot.id,mode:'swap'};
    dialog.innerHTML=`<div class="schedule-person-options__header"><div><strong id="schedule-person-dialog-title">Solicitar troca · ${esc(slotFunctionLabel(schedule,slot))}</strong><small>Escolha quem receberá o pedido. Indisponibilidades aparecem apenas como aviso.</small></div><button class="ide-button ide-button--ghost ide-button--sm" type="button" data-modal-action="close" aria-label="Fechar seleção"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>${candidates.length?candidates.map(item=>`<button class="schedule-person-option" type="button" data-modal-action="request-swap" data-user-id="${esc(userId(item.user))}">${renderAvatar(item.user,'schedule-person-option__avatar')}<span><strong>${esc(item.user.name||item.user.email||'Usuário')}</strong>${item.unavailable?'<small>⚠️ Possui indisponibilidade nesta data</small>':''}</span></button>`).join(''):'<div class="schedule-person-options__empty">Nenhuma outra pessoa possui esta função.</div>'}`;
    dialog.onclick=handleModalClick; const backdrop=el('schedule-person-backdrop'); backdrop.hidden=false; backdrop.style.display='grid'; scope.requestAnimationFrame(()=>dialog.focus());
  }

  function openPersonPicker(schedule, slot) {
    const event=scheduleEvent(schedule);
    const candidates=service.pickerCandidates(slot.functionId,event,state.data);
    const member=memberForSlot(schedule,slot.id);
    const current=member?state.data.users.find(user=>userId(user)===member.userId):null;
    const available=[...new Map(candidates.available.map(user=>[userId(user),user])).values()];
    const unavailable=candidates.unavailable.filter(user=>userId(user)!==member?.userId);
    const dialog=el('schedule-person-dialog');
    if (!dialog) return;
    state.picker={scheduleId:schedule.id,slotId:slot.id};
    const currentNote=current&&!available.some(user=>userId(user)===member.userId)
      ? `<div class="schedule-person-options__current">Atual: <strong>${esc(current.name||current.email||'Usuário')}</strong>${member?.exception?.override?' · exceção administrativa':''}</div>` : '';
    const exceptionSection=unavailable.length
      ? `<div class="schedule-person-options__section" data-person-section="exception"><h3>Exceção administrativa</h3><p>Pessoas com a função, mas indisponíveis nesta data. Escalar exige motivo e fica registrado na auditoria.</p>${unavailable.map(user=>renderPersonOption(user,member?.userId,true)).join('')}</div>` : '';
    dialog.innerHTML=`<div class="schedule-person-options__header"><div><strong id="schedule-person-dialog-title"><span class="schedule-function-name">${renderFunctionDot(slot.functionId)}${esc(slotFunctionLabel(schedule,slot))}</span></strong><small>${available.length} pessoa${available.length===1?'':'s'} disponível${available.length===1?'':'is'}${unavailable.length?` · ${unavailable.length} indisponível${unavailable.length===1?'':'is'}`:''}</small></div><button class="ide-button ide-button--ghost ide-button--sm" type="button" data-modal-action="close" aria-label="Fechar seleção"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div><div class="schedule-person-search"><label><span class="ide-field__label">Buscar pessoa</span><input type="search" class="ide-field__control ide-field__input" data-person-search placeholder="Digite o nome" autocomplete="off"></label></div>${currentNote}<div class="schedule-person-options__section" data-person-section="available"><h3>Disponíveis</h3>${available.length?available.map(user=>renderPersonOption(user,member?.userId)).join(''):'<div class="schedule-person-options__empty">Nenhuma pessoa disponível para esta função.</div>'}</div>${exceptionSection}<div class="schedule-person-options__empty" data-person-empty hidden>Nenhuma pessoa encontrada para essa busca.</div>`;
    dialog.onclick=handleModalClick;
    const search=dialog.querySelector('[data-person-search]');
    if(search)search.addEventListener('input',()=>{
      const term=normalizeSearch(search.value);
      let visible=0;
      dialog.querySelectorAll('.schedule-person-option').forEach(option=>{
        const show=!term||String(option.dataset.personName||'').includes(term);
        option.hidden=!show;
        if(show)visible+=1;
      });
      dialog.querySelectorAll('[data-person-section]').forEach(section=>{
        section.hidden=![...section.querySelectorAll('.schedule-person-option')].some(option=>!option.hidden);
      });
      const empty=dialog.querySelector('[data-person-empty]');
      if(empty)empty.hidden=visible>0;
    });
    const backdrop=el('schedule-person-backdrop');
    if (!backdrop) return;
    backdrop.hidden=false;
    backdrop.style.display='grid';
    scope.requestAnimationFrame(()=>{ if(search&&scope.matchMedia&&scope.matchMedia('(min-width: 641px)').matches)search.focus(); else dialog.focus(); });
  }
  function closePersonPicker() {
    const backdrop=el('schedule-person-backdrop');
    const dialog=el('schedule-person-dialog');
    if(backdrop){backdrop.hidden=true;backdrop.style.display='none';}
    if(dialog)dialog.innerHTML='';
    state.picker={scheduleId:null,slotId:null,mode:null};
  }

  async function reload() {
    try {
      state.data=state.scheduleId?await service.loadEditor(state.scheduleId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile):await service.load(scope.currentMusicIdeUser,scope.currentMusicIdeProfile);
      state.scheduleId?renderEditorView():renderListView();
    } catch(error){console.error(error);toast(error.message||'Não foi possível carregar escalas.','error');}
  }

  async function assignOptimistic(schedule,slot,selectedUserId,options={}) {
    if(!selectedUserId)return;
    const conflict=service.userConflict(selectedUserId,slot.functionId,schedule,scheduleEvent(schedule),state.data);
    if(conflict.unavailable&&!options.override)throw new Error('Esta pessoa está indisponível para este evento. Use a exceção administrativa com motivo.');
    if(conflict.otherRole&&!await confirmAction({title:'Pessoa já escalada neste evento',message:`${userName(selectedUserId)} já está em ${functionName(conflict.otherRole.functionId)}. Deseja manter a pessoa em múltiplas funções?`,confirmLabel:'Manter nas duas funções'}))return;
    const beforeMembers=[...(schedule.members||[])];
    const existing=memberForSlot(schedule,slot.id);
    const optimistic={id:`pending_${Date.now()}`,scheduleId:schedule.id,slotId:slot.id,userId:selectedUserId,functionId:slot.functionId,active:true,exception:options.override?{override:true,reason:options.reason}:null};
    schedule.members=beforeMembers.filter(item=>item.id!==existing?.id).concat(optimistic);
    recomputeSchedule(schedule);
    closePersonPicker();
    renderEditorView();
    try {
      const result=await service.assign(schedule.id,slot.id,selectedUserId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile,options);
      schedule.members=schedule.members.filter(item=>item.id!==optimistic.id).concat(result.member);
      schedule.completeness=result.completeness;
      schedule.status=result.completeness.complete?'COMPLETE':'DRAFT';
      renderEditorView();
      toast(options.override?'Escala atualizada com exceção administrativa registrada.':'Escala atualizada.');
    } catch(error) {
      schedule.members=beforeMembers;
      recomputeSchedule(schedule);
      renderEditorView();
      throw error;
    }
  }

  async function handleModalClick(event) {
    const button=event.target.closest('[data-modal-action]');
    if(!button)return;
    if(button.dataset.modalAction==='close'){closePersonPicker();return;}
    if(button.dataset.modalAction==='request-swap'){
      const schedule=currentSchedule(); const slot=schedule?.slots?.find(item=>item.id===state.picker.slotId); if(!schedule||!slot)return closePersonPicker();
      const targetId=button.dataset.userId; const unavailable=userUnavailable(targetId,scheduleEvent(schedule));
      if(unavailable&&!await confirmAction({title:'Pessoa indisponível nesta data',message:`${userName(targetId)} possui indisponibilidade cadastrada nesta data. Deseja enviar a solicitação mesmo assim?`,confirmLabel:'Enviar mesmo assim'}))return;
      button.disabled=true;
      try { await service.requestSwap(schedule.id,slot.id,targetId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile); closePersonPicker(); await reload(); toast('Solicitação de troca enviada.'); }
      catch(error){ button.disabled=false; throw error; }
      return;
    }
    if(button.dataset.modalAction==='select-person'||button.dataset.modalAction==='select-exception'){
      const schedule=currentSchedule();
      const slot=schedule?.slots?.find(item=>item.id===state.picker.slotId);
      if(!schedule||!slot)return closePersonPicker();
      let options={};
      if(button.dataset.modalAction==='select-exception'){
        const user=state.data.users.find(item=>userId(item)===button.dataset.userId);
        const reason=await exceptionReasonDialog(user||{},slotFunctionLabel(schedule,slot));
        if(!reason)return;
        options={override:true,reason};
      }
      button.disabled=true;
      try{await assignOptimistic(schedule,slot,button.dataset.userId,options);}catch(error){console.error(error);toast(error.message||'Não foi possível atualizar a escala.','error');closePersonPicker();}
    }
  }

  async function handleEditorClick(event) {
    const button=event.target.closest('button[data-action]');
    if(!button)return;
    const schedule=currentSchedule(); if(!schedule)return;
    const slotNode=button.closest('[data-slot-id]'), slot=schedule.slots?.find(item=>item.id===slotNode?.dataset.slotId);
    try{
      if(button.dataset.action==='open-person-picker'){if(slot)openPersonPicker(schedule,slot);return;}
      if(button.dataset.action==='open-swap-picker'){if(slot)openSwapPicker(schedule,slot);return;}
      if(button.dataset.action==='cancel-swap'){await service.cancelSwap(button.dataset.swapId,scope.currentMusicIdeUser);await reload();toast('Solicitação de troca cancelada.');return;}
      if(button.dataset.action==='accept-swap'){
        const req=(state.data.swapRequests||[]).find(item=>item.id===button.dataset.swapId);
        if(req?.targetWasUnavailable&&!await confirmAction({title:'Você está indisponível nesta data',message:'Você possui indisponibilidade cadastrada nesta data. Deseja assumir esta escala mesmo assim?',confirmLabel:'Assumir mesmo assim'}))return;
        await service.respondSwap(button.dataset.swapId,'ACCEPTED',scope.currentMusicIdeUser);await reload();toast('Troca aceita. A escala foi atualizada.');return;
      }
      if(button.dataset.action==='reject-swap'){await service.respondSwap(button.dataset.swapId,'REJECTED',scope.currentMusicIdeUser);await reload();toast('Troca recusada.');return;}
      if(button.dataset.action==='add-slot'){
        const root = el('schedules-root');
        const functionId=root?.querySelector('[data-new-function]')?.value || '';
        if(!functionId)return toast('Selecione uma função.','error');
        button.disabled=true;
        const optimistic={id:`pending_slot_${Date.now()}`,functionId};
        schedule.slots=[...(schedule.slots||[]),optimistic]; orderScheduleSlots(schedule); recomputeSchedule(schedule); renderEditorView();
        try{
          const created=await service.addSlot(schedule.id,functionId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile);
          schedule.slots=schedule.slots.map(item=>item.id===optimistic.id?created:item); orderScheduleSlots(schedule); recomputeSchedule(schedule); renderEditorView(); toast('Função adicionada.');
        }catch(error){schedule.slots=schedule.slots.filter(item=>item.id!==optimistic.id);recomputeSchedule(schedule);renderEditorView();throw error;}
        return;
      }
      if(button.dataset.action==='remove-slot'){
        if(!await confirmAction({title:'Remover função da escala',message:'Remover esta função da escala? A pessoa vinculada, se houver, será removida preservando o histórico.',confirmLabel:'Remover função',danger:true}))return;
        await service.removeSlot(schedule.id,slotNode.dataset.slotId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile);
        schedule.slots=schedule.slots.filter(item=>item.id!==slotNode.dataset.slotId);
        schedule.members=schedule.members.filter(item=>item.slotId!==slotNode.dataset.slotId);
        recomputeSchedule(schedule); renderEditorView(); toast('Função removida.'); return;
      }
      if(button.dataset.action==='remove-member'){
        await service.removeMember(schedule.id,button.dataset.memberId,scope.currentMusicIdeUser,scope.currentMusicIdeProfile);
        schedule.members=schedule.members.filter(item=>item.id!==button.dataset.memberId);
        recomputeSchedule(schedule); renderEditorView(); toast('Pessoa removida.'); return;
      }
    }catch(error){console.error(error);toast(error.message||'Não foi possível atualizar a escala.','error');if(button)button.disabled=false;}
  }

  function wireListFilters(){
    [['schedule-filter-term','term','input'],['schedule-filter-person','person','change'],['schedule-filter-function','functionId','change'],['schedule-filter-status','status','change'],['schedule-filter-from','from','change'],['schedule-filter-to','to','change'],['schedule-sort','sort','change']].forEach(([id,key,type])=>el(id)?.addEventListener(type,event=>{state.filters[key]=event.target.value;renderListView();if(key==='term'){const input=el('schedule-filter-term');if(input){input.focus();const end=input.value.length;try{input.setSelectionRange(end,end);}catch(_){}}}}));
    el('schedule-clear-filters')?.addEventListener('click',()=>{state.filters={...DEFAULT_FILTERS};renderListView();});
  }

  async function bootstrap(){
    if (!injectShell()) return;
    const authUser=await scope.musicIdeAuthReady;if(!authUser)return;
    if(!scope.firebase?.firestore||!scope.MusicIdeScheduleRepository||!scope.MusicIdeScheduleService)return toast('Módulo de escalas indisponível.','error');
    repository=new scope.MusicIdeScheduleRepository.ScheduleRepository(scope.firebase.firestore());
    service=new scope.MusicIdeScheduleService.ScheduleService(repository);
    await reload();
  }
  if(scope.document.readyState==='loading')scope.document.addEventListener('DOMContentLoaded',bootstrap,{once:true});else bootstrap();
})(window);
