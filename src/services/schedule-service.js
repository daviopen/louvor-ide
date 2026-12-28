/**
 * Regras de negócio de Escalas.
 */
(function initScheduleService(globalScope, factory) {
  const completenessApi = typeof module !== 'undefined' && module.exports
    ? require('./schedule-completeness.js')
    : globalScope?.MusicIdeScheduleCompleteness;
  const api = factory(completenessApi);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (globalScope) globalScope.MusicIdeScheduleService = api;
})(typeof window !== 'undefined' ? window : null, function createModule(completenessApi) {
  const scheduleCompleteness = completenessApi?.scheduleCompleteness;
  if (typeof scheduleCompleteness !== 'function') throw new Error('Regra de completude de escalas indisponível.');
  function toDate(value) {
    if (!value) return null;
    if (value && typeof value.toDate === 'function') return toDate(value.toDate());
    if (value instanceof Date) return new Date(value.getTime());
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [year, month, day] = value.split('-').map(Number);
      return new Date(year, month - 1, day, 12, 0, 0, 0);
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function dateKey(value) {
    const date = toDate(value);
    if (!date) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  /** Filters the list without changing stored schedules or loading extra data. */
  function matchesListPeriodAndStatus(schedule, filters = {}, now = new Date()) {
    const key = dateKey(schedule.event?.date || schedule.eventDate);
    const today = dateKey(now);
    const from = filters.from || '';
    const to = filters.to || '';
    const includesHistory = (from && from < today) || (to && to < today);
    if (!key || (!includesHistory && key < today)) return false;
    if ((from && key < from) || (to && key > to)) return false;
    const status = schedule.completeness?.complete ? 'COMPLETE' : 'DRAFT';
    return !filters.status || filters.status === 'ALL' || filters.status === status;
  }

  function periodForTime(time) {
    if (!time) return null;
    const hour = Number(String(time).split(':')[0]);
    if (!Number.isFinite(hour)) return null;
    if (hour < 12) return 'MORNING';
    if (hour < 18) return 'AFTERNOON';
    return 'EVENING';
  }

  function dateMatchesUnavailability(record, eventDate) {
    const target = toDate(eventDate);
    const start = toDate(record?.date);
    const end = toDate(record?.endAt || record?.date);
    if (!(target && start && end)) return false;
    const targetKey = dateKey(target);
    const startKey = dateKey(start);
    const endKey = dateKey(end);
    if (targetKey < startKey || targetKey > endKey) return false;
    const recurrence = record?.recurrence;
    if (!recurrence || String(recurrence.frequency || '').toUpperCase() !== 'WEEKLY') return true;
    const weekdays = Array.isArray(recurrence.weekdays) ? recurrence.weekdays.map(Number) : [];
    return weekdays.includes(target.getDay());
  }

  function unavailabilityMatches(record, event) {
    if (!record || !event || !dateMatchesUnavailability(record, event.date)) return false;
    if (record.eventId && String(record.eventId) !== String(event.id)) return false;
    if (!record.period) return true;
    const eventPeriod = periodForTime(event.time);
    return !eventPeriod || String(record.period).toUpperCase() === eventPeriod;
  }

  function normalizeLevel(value) {
    const level = String(value || 'NONE').toUpperCase();
    return ['NONE', 'READ', 'EDIT'].includes(level) ? level : 'NONE';
  }

  function hasProfilePermission(profile, moduleName) {
    return Boolean(profile?.permissions && Object.prototype.hasOwnProperty.call(profile.permissions, moduleName));
  }

  function profilePermissionLevel(profile, moduleName) {
    const permission = profile?.permissions?.[moduleName];
    return normalizeLevel(permission && typeof permission === 'object' ? permission.level || permission.access : permission);
  }

  function strongestLevel(...levels) {
    const rank = { NONE: 0, READ: 1, EDIT: 2 };
    return levels.map(normalizeLevel).sort((left, right) => rank[right] - rank[left])[0] || 'NONE';
  }

  async function readDependency(label, operation) {
    try { return await operation(); }
    catch (error) {
      const contextual = new Error(`Não foi possível consultar ${label}: ${error?.message || 'acesso negado'}`);
      contextual.code = error?.code;
      contextual.cause = error;
      throw contextual;
    }
  }

  function sortSlotsByFunction(slots, functions) {
    const order = new Map((functions || []).map((item, index) => [String(item.id), index]));
    return [...(Array.isArray(slots) ? slots : [])]
      .map((slot, index) => ({ slot, index }))
      .sort((left, right) => {
        const leftOrder = order.has(String(left.slot.functionId)) ? order.get(String(left.slot.functionId)) : Number.MAX_SAFE_INTEGER;
        const rightOrder = order.has(String(right.slot.functionId)) ? order.get(String(right.slot.functionId)) : Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) return leftOrder - rightOrder;
        const byFunction = String(left.slot.functionId || '').localeCompare(String(right.slot.functionId || ''), 'pt-BR');
        return byFunction || left.index - right.index;
      })
      .map(item => item.slot);
  }

  class ScheduleService {
    constructor(repository) {
      if (!repository) throw new Error('ScheduleRepository é obrigatório.');
      this.repository = repository;
    }

    actorId(user) {
      const id = user && (user.uid || user.id);
      if (!id) throw new Error('Usuário autenticado não identificado.');
      return id;
    }

    async resolveAccess(user, profile = null) {
      const userId = this.actorId(user);
      const role = String(profile?.role || '').toUpperCase();
      const accessProfile = String(profile?.accessProfile || '').toUpperCase();
      if (role === 'SUPER_ADMIN' || profile?.isSuperAdmin === true) return { level: 'EDIT', canRead: true, canEdit: true };
      if (accessProfile === 'DM' || accessProfile === 'LEADER' || accessProfile === 'ADMINISTRATOR') return { level: 'EDIT', canRead: true, canEdit: true };

      // O auth-service já hidrata a matriz de permissões na sessão. Quando ela
      // está presente, não há motivo para reler permissions/{uid}__schedules em
      // toda troca de rota. Firestore Rules continuam sendo a autoridade final.
      const persistedLevel = hasProfilePermission(profile, 'schedules')
        ? 'NONE'
        : await this.repository.getPermissionLevel(userId, 'schedules');
      const requestedLevel = strongestLevel(profilePermissionLevel(profile, 'schedules'), persistedLevel);
      const level = requestedLevel === 'EDIT' ? 'READ' : requestedLevel;
      return { level, canRead: level === 'READ', canEdit: false };
    }

    async load(user, profile = null) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canRead) throw new Error('Você não possui permissão para consultar escalas.');
      const userId = this.actorId(user);

      const [schedules, users, functions] = await Promise.all([
        readDependency('escalas e eventos', () => this.repository.listSchedules({ limit: 120 })),
        readDependency('pessoas da escala', () => this.repository.listActiveUsers()),
        readDependency('funções ministeriais', () => this.repository.listActiveFunctions())
      ]);
      const scheduleIds = schedules.map(item => item.id).filter(Boolean);
      const userIds = users.map(item => item.id || item.uid).filter(Boolean);
      const [userFunctions, unavailability, members] = await Promise.all([
        readDependency('vínculos entre pessoas e funções', () => this.repository.listUserFunctionsForUsers(userIds)),
        readDependency('indisponibilidades', () => this.repository.listUnavailabilityForUsers(userIds)),
        readDependency('participantes das escalas', () => this.repository.listMembersForSchedules(scheduleIds))
      ]);

      const membersBySchedule = new Map();
      members.forEach(member => {
        if (!member.scheduleId) return;
        if (!membersBySchedule.has(member.scheduleId)) membersBySchedule.set(member.scheduleId, []);
        membersBySchedule.get(member.scheduleId).push(member);
      });
      const result = schedules.map(schedule => {
        const scheduleMembers = membersBySchedule.get(schedule.id) || [];
        return { ...schedule, members: scheduleMembers, completeness: scheduleCompleteness(schedule, scheduleMembers) };
      });
      const swapRequests = typeof this.repository.listSwapRequestsForUser === 'function' ? await readDependency('solicitações de troca', () => this.repository.listSwapRequestsForUser(userId)) : [];
      return { access, schedules: result, users, functions, userFunctions, unavailability, swapRequests };
    }

    async loadEditor(scheduleId, user, profile = null) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canRead) throw new Error('Você não possui permissão para consultar escalas.');
      const userId = this.actorId(user);
      const schedule = await this.repository.getSchedule(scheduleId);
      if (!schedule) return { access, schedules: [], users: [], functions: [], userFunctions: [], unavailability: [] };
      const [event, members, users, functions] = await Promise.all([
        this.repository.getEvent(schedule.eventId), this.repository.listMembers(scheduleId),
        this.repository.listActiveUsers(), this.repository.listActiveFunctions()
      ]);
      const userIds = users.map(item => item.id || item.uid).filter(Boolean);
      const [userFunctions, unavailability] = await Promise.all([
        this.repository.listUserFunctionsForUsers(userIds),
        this.repository.listUnavailabilityForUsers(userIds)
      ]);
      const activeMembers = members.filter(item => item.active !== false);
      const orderedSchedule = { ...schedule, slots: sortSlotsByFunction(schedule.slots, functions) };
      return {
        access,
        schedules: [{ ...orderedSchedule, event: event || null, members: activeMembers, completeness: scheduleCompleteness(orderedSchedule, activeMembers) }],
        users, functions, userFunctions, unavailability,
        swapRequests: typeof this.repository.listSwapRequestsForUser === 'function' ? await readDependency('solicitações de troca', () => this.repository.listSwapRequestsForUser(userId)) : []
      };
    }

    eligibleUsers(functionId, event, context) {
      return this.pickerCandidates(functionId, event, context).available;
    }

    /**
     * Candidatos do seletor do editor, separados por disponibilidade.
     * A seleção normal usa somente `available`; `unavailable` só aparece no
     * fluxo de exceção administrativa (confirmação + motivo + auditoria),
     * sem apagar nem substituir a indisponibilidade original.
     */
    pickerCandidates(functionId, event, context) {
      const functionUsers = new Set((context.userFunctions || []).filter(item => item.active !== false && item.functionId === functionId).map(item => item.userId));
      const available = [];
      const unavailable = [];
      (context.users || []).forEach(user => {
        if (user.active === false || !functionUsers.has(user.id || user.uid)) return;
        const id = user.id || user.uid;
        const conflict = (context.unavailability || []).some(item => item.userId === id && unavailabilityMatches(item, event));
        (conflict ? unavailable : available).push(user);
      });
      return { available, unavailable };
    }

    userConflict(userId, functionId, schedule, event, context) {
      const unavailable = (context.unavailability || []).find(item => item.userId === userId && unavailabilityMatches(item, event));
      const duplicateFunction = (schedule.members || []).find(item => item.active !== false && item.userId === userId && item.functionId === functionId);
      const otherRole = (schedule.members || []).find(item => item.active !== false && item.userId === userId && item.functionId !== functionId);
      return { unavailable: Boolean(unavailable), unavailability: unavailable || null, duplicateFunction: Boolean(duplicateFunction), otherRole: otherRole || null };
    }

    async addSlot(scheduleId, functionId, user, profile = null) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canEdit) throw new Error('Você não possui permissão para editar escalas.');
      const schedule = await this.repository.getSchedule(scheduleId);
      if (!schedule) throw new Error('Escala não encontrada.');
      const slots = Array.isArray(schedule.slots) ? [...schedule.slots] : [];
      const slot = { id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, functionId };
      slots.push(slot);
      await this.repository.updateSchedule(scheduleId, { slots, status: 'DRAFT' }, this.actorId(user));
      await this.repository.addAuditLog(this.actorId(user), 'SCHEDULE_SLOT_ADDED', scheduleId, { slotId: slot.id, functionId });
      return slot;
    }

    async removeSlot(scheduleId, slotId, user, profile = null) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canEdit) throw new Error('Você não possui permissão para editar escalas.');
      const schedule = await this.repository.getSchedule(scheduleId);
      if (!schedule) throw new Error('Escala não encontrada.');
      const members = await this.repository.listMembers(scheduleId);
      await Promise.all(members.filter(item => item.slotId === slotId).map(member => this.repository.removeMember(member.id, this.actorId(user))));
      const slots = (schedule.slots || []).filter(item => item.id !== slotId);
      await this.repository.updateSchedule(scheduleId, { slots, status: 'DRAFT' }, this.actorId(user));
      await this.repository.addAuditLog(this.actorId(user), 'SCHEDULE_SLOT_REMOVED', scheduleId, { slotId });
    }

    async loadAssignmentContext(scheduleId, userId) {
      const schedule = await this.repository.getSchedule(scheduleId);
      if (!schedule) throw new Error('Escala não encontrada.');
      const [members, event, selectedUser, userFunctions, unavailability] = await Promise.all([
        this.repository.listMembers(scheduleId), this.repository.getEvent(schedule.eventId), this.repository.getUser(userId),
        this.repository.listUserFunctionsForUser(userId), this.repository.listUnavailabilityForUser(userId)
      ]);
      return { schedule, members, event, selectedUser, userFunctions, unavailability };
    }

    async assign(scheduleId, slotId, userId, user, profile = null, options = {}) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canEdit) throw new Error('Você não possui permissão para editar escalas.');
      const { schedule, members, event, selectedUser, userFunctions, unavailability } = await this.loadAssignmentContext(scheduleId, userId);
      const slot = (schedule.slots || []).find(item => item.id === slotId);
      if (!slot) throw new Error('Função/posição não encontrada na escala.');
      if (!selectedUser || selectedUser.active === false) throw new Error('Usuário inativo ou inexistente.');
      const hasFunction = userFunctions.some(item => item.active !== false && item.functionId === slot.functionId && item.userId === userId);
      if (!hasFunction) throw new Error('O usuário selecionado não possui esta função ministerial.');
      const existing = members.find(item => item.slotId === slotId && item.active !== false);
      if (existing?.userId === userId && existing.functionId === slot.functionId) {
        return { member: existing, conflict: { unavailable: false, unavailability: null, duplicateFunction: false, otherRole: null }, completeness: scheduleCompleteness(schedule, members), unchanged: true };
      }
      const comparableMembers = members.filter(item => item.active !== false && item.id !== existing?.id);
      const fullSchedule = { ...schedule, members: comparableMembers };
      const conflict = this.userConflict(userId, slot.functionId, fullSchedule, event, { unavailability });
      if (conflict.duplicateFunction) throw new Error('Este usuário já está escalado nesta mesma função.');
      if (conflict.unavailable && !options.override) throw new Error('Usuário indisponível para este evento. Confirme uma exceção administrativa para continuar.');
      if (conflict.unavailable && options.override && !String(options.reason || '').trim()) throw new Error('Informe o motivo da exceção administrativa.');
      if (existing) await this.repository.removeMember(existing.id, this.actorId(user));
      const member = await this.repository.createMember({
        scheduleId, slotId, userId, functionId: slot.functionId,
        exception: conflict.unavailable ? { override: true, reason: String(options.reason).trim() } : null
      }, this.actorId(user));
      const nextMembers = comparableMembers.concat(member);
      const completeness = scheduleCompleteness(schedule, nextMembers);
      await this.repository.updateSchedule(scheduleId, { status: completeness.complete ? 'COMPLETE' : 'DRAFT' }, this.actorId(user));
      await this.repository.addAuditLog(this.actorId(user), conflict.unavailable ? 'SCHEDULE_MEMBER_OVERRIDE_ASSIGNED' : 'SCHEDULE_MEMBER_ASSIGNED', scheduleId, {
        memberId: member.id, slotId, userId, functionId: slot.functionId, reason: options.reason || null
      });
      return { member, conflict, completeness };
    }

    swapCandidates(functionId, event, context) {
      const functionUsers = new Set((context.userFunctions || []).filter(item => item.active !== false && item.functionId === functionId).map(item => item.userId));
      return (context.users || []).filter(user => user.active !== false && functionUsers.has(user.id || user.uid)).map(user => {
        const id = user.id || user.uid;
        const unavailable = (context.unavailability || []).some(item => item.userId === id && unavailabilityMatches(item, event));
        return { user, unavailable };
      });
    }

    async requestSwap(scheduleId, slotId, targetUserId, user, profile = null) {
      const requesterUserId = this.actorId(user);
      const access = await this.resolveAccess(user, profile);
      if (!access.canRead) throw new Error('Você não possui permissão para consultar escalas.');
      if (targetUserId === requesterUserId) throw new Error('Selecione outra pessoa para a troca.');
      const { schedule, members, event, selectedUser, userFunctions, unavailability } = await this.loadAssignmentContext(scheduleId, targetUserId);
      const slot = (schedule.slots || []).find(item => item.id === slotId);
      const current = members.find(item => item.active !== false && item.slotId === slotId);
      if (!slot || !current || current.userId !== requesterUserId) throw new Error('Você só pode solicitar troca de uma posição em que está escalado.');
      if (!selectedUser || selectedUser.active === false) throw new Error('Pessoa selecionada está inativa ou não existe.');
      if (!userFunctions.some(item => item.active !== false && item.userId === targetUserId && item.functionId === slot.functionId)) throw new Error('A pessoa selecionada não possui esta função ministerial.');
      if (await this.repository.findPendingSwapForSlot(scheduleId, slotId)) throw new Error('Já existe uma solicitação de troca pendente para esta posição.');
      const unavailable = unavailability.some(item => item.userId === targetUserId && unavailabilityMatches(item, event));
      const request = await this.repository.createSwapRequest({
        scheduleId, eventId: schedule.eventId, slotId, functionId: slot.functionId,
        sourceMemberId: current.id, targetUserId, targetWasUnavailable: unavailable
      }, requesterUserId);
      await this.repository.addAuditLog(requesterUserId, 'SCHEDULE_SWAP_REQUESTED', scheduleId, { swapRequestId: request.id, slotId, functionId: slot.functionId, targetUserId, targetWasUnavailable: unavailable });
      return request;
    }

    async respondSwap(requestId, decision, user) {
      const actorUserId = this.actorId(user);
      const request = await this.repository.getSwapRequest(requestId);
      if (!request || request.status !== 'PENDING') throw new Error('Esta solicitação de troca não está mais pendente.');
      if (request.targetUserId !== actorUserId) throw new Error('Somente a pessoa convidada pode responder esta troca.');
      const normalized = String(decision || '').toUpperCase();
      if (!['ACCEPTED', 'REJECTED'].includes(normalized)) throw new Error('Resposta de troca inválida.');
      if (normalized === 'REJECTED') {
        const rejected = await this.repository.updateSwapRequest(requestId, { status: 'REJECTED', respondedAt: this.repository.clock(), respondedBy: actorUserId });
        await this.repository.addAuditLog(actorUserId, 'SCHEDULE_SWAP_REJECTED', request.scheduleId, { swapRequestId: request.id, requesterUserId: request.requesterUserId, targetUserId: actorUserId });
        return { request: rejected, accepted: false };
      }
      const schedule = await this.repository.getSchedule(request.scheduleId);
      const members = await this.repository.listMembers(request.scheduleId);
      const current = members.find(item => item.active !== false && item.slotId === request.slotId);
      if (!schedule || !current || current.id !== request.sourceMemberId || current.userId !== request.requesterUserId) {
        await this.repository.updateSwapRequest(requestId, { status: 'INVALIDATED', respondedAt: this.repository.clock(), respondedBy: actorUserId });
        throw new Error('A escala mudou desde a solicitação. A troca foi invalidada.');
      }
      await this.repository.removeMember(current.id, actorUserId);
      const member = await this.repository.createMember({
        scheduleId: request.scheduleId, slotId: request.slotId, userId: actorUserId, functionId: request.functionId,
        swapRequestId: request.id, exception: request.targetWasUnavailable ? { override: true, reason: 'Troca aceita pelo próprio integrante apesar de indisponibilidade cadastrada.' } : null
      }, actorUserId);
      const nextMembers = members.filter(item => item.active !== false && item.id !== current.id).concat(member);
      const completeness = scheduleCompleteness(schedule, nextMembers);
      await this.repository.updateSchedule(request.scheduleId, { status: completeness.complete ? 'COMPLETE' : 'DRAFT' }, actorUserId);
      const accepted = await this.repository.updateSwapRequest(requestId, { status: 'ACCEPTED', acceptedMemberId: member.id, respondedAt: this.repository.clock(), respondedBy: actorUserId });
      await this.repository.addAuditLog(actorUserId, 'SCHEDULE_SWAP_ACCEPTED', request.scheduleId, { swapRequestId: request.id, requesterUserId: request.requesterUserId, targetUserId: actorUserId, memberId: member.id });
      return { request: accepted, accepted: true, member, completeness };
    }

    async cancelSwap(requestId, user) {
      const actorUserId = this.actorId(user);
      const request = await this.repository.getSwapRequest(requestId);
      if (!request || request.status !== 'PENDING') throw new Error('Esta solicitação de troca não está mais pendente.');
      if (request.requesterUserId !== actorUserId) throw new Error('Somente quem solicitou pode cancelar a troca.');
      const cancelled = await this.repository.updateSwapRequest(requestId, { status: 'CANCELLED', respondedAt: this.repository.clock(), respondedBy: actorUserId });
      await this.repository.addAuditLog(actorUserId, 'SCHEDULE_SWAP_CANCELLED', request.scheduleId, { swapRequestId: request.id, targetUserId: request.targetUserId });
      return cancelled;
    }

    async removeMember(scheduleId, memberId, user, profile = null) {
      const access = await this.resolveAccess(user, profile);
      if (!access.canEdit) throw new Error('Você não possui permissão para editar escalas.');
      await this.repository.removeMember(memberId, this.actorId(user));
      const schedule = await this.repository.getSchedule(scheduleId);
      const members = await this.repository.listMembers(scheduleId);
      const completeness = scheduleCompleteness(schedule, members);
      await this.repository.updateSchedule(scheduleId, { status: completeness.complete ? 'COMPLETE' : 'DRAFT' }, this.actorId(user));
      await this.repository.addAuditLog(this.actorId(user), 'SCHEDULE_MEMBER_REMOVED', scheduleId, { memberId });
      return completeness;
    }
  }

  return Object.freeze({ ScheduleService, matchesListPeriodAndStatus, dateKey, periodForTime, dateMatchesUnavailability, unavailabilityMatches, scheduleCompleteness, sortSlotsByFunction, hasProfilePermission });
});
