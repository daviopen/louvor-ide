/**
 * Confirmação e aviso compartilhados do IDE Music (design system).
 *
 * Mesma semântica do modal de Escalas (schedules-page.js), sem diálogo
 * nativo do navegador: window.confirm/alert são cancelados automaticamente
 * por navegadores automatizados e bloqueavam ações legítimas.
 *
 * confirmAction({ title, message, confirmLabel, cancelLabel, danger })
 * resolve true ao confirmar; cancelar, Escape ou clicar fora resolve false
 * sem alterar nada. Foco inicial em Cancelar, Tab preso entre os botões e
 * foco restaurado ao fechar. Título e mensagem entram via textContent.
 *
 * notify(message, type) mostra um toast acessível (role=status, ou
 * role=alert para type='error') para substituir window.alert onde o módulo
 * ainda não tem toast próprio.
 */
(function initConfirmDialog(scope) {
  if (!scope || !scope.document) return;
  if (scope.MusicIdeConfirm && typeof scope.MusicIdeConfirm.confirmAction === 'function') return;

  let sequence = 0;

  // Se um <dialog> nativo está aberto com showModal(), tudo fora dele fica
  // inerte (top layer). Nesse caso o overlay precisa morar dentro do dialog
  // aberto para continuar clicável e focável; position:fixed do .ide-overlay
  // mantém o posicionamento na viewport.
  function overlayHost(doc) {
    const openDialogs = typeof doc.querySelectorAll === 'function'
      ? doc.querySelectorAll('dialog[open]')
      : null;
    if (openDialogs && openDialogs.length) return openDialogs[openDialogs.length - 1];
    return doc.body;
  }

  function confirmAction({ title = 'Confirmar ação', message = '', confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = false } = {}) {
    return new Promise(resolve => {
      const doc = scope.document;
      const host = overlayHost(doc);
      if (!host) { resolve(false); return; }
      sequence += 1;
      const titleId = `ide-confirm-title-${sequence}`;
      const messageId = `ide-confirm-message-${sequence}`;
      const previouslyFocused = doc.activeElement;
      const backdrop = doc.createElement('div');
      backdrop.className = 'ide-overlay ide-confirm-overlay';
      const dialog = doc.createElement('section');
      dialog.className = 'ide-modal ide-confirm-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('aria-labelledby', titleId);
      dialog.setAttribute('aria-describedby', messageId);
      const heading = doc.createElement('h2');
      heading.className = 'ide-modal__title';
      heading.id = titleId;
      heading.textContent = title;
      const body = doc.createElement('div');
      body.className = 'ide-modal__body';
      body.id = messageId;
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
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(false);
          return;
        }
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
      host.appendChild(backdrop);
      cancelButton.focus();
    });
  }

  function notify(message, type = 'success') {
    const doc = scope.document;
    const host = overlayHost(doc);
    if (!host) return null;
    const tone = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
    const node = doc.createElement('div');
    node.className = `ide-toast ide-toast--${tone} ide-confirm-toast`;
    node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    node.setAttribute('aria-live', tone === 'error' ? 'assertive' : 'polite');
    node.dataset.type = tone;
    node.style.position = 'fixed';
    node.style.right = 'max(1rem, env(safe-area-inset-right))';
    node.style.bottom = 'calc(max(1rem, env(safe-area-inset-bottom)) + 64px)';
    node.style.zIndex = 'var(--ide-z-modal, 10000)';
    node.style.maxWidth = 'min(420px, calc(100vw - 2rem))';
    node.textContent = message;
    host.appendChild(node);
    const dismiss = () => node.remove();
    node.addEventListener('click', dismiss);
    scope.setTimeout(dismiss, tone === 'error' ? 8000 : 5000);
    return node;
  }

  scope.MusicIdeConfirm = Object.freeze({ confirmAction, notify, toast: notify });
})(typeof window !== 'undefined' ? window : null);
