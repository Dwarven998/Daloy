// Progressive enhancement for every page. Everything here is optional: each
// form and link works without JavaScript; these behaviours only make it nicer.

const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] => Array.from(root.querySelectorAll<T>(sel));

// ---------------------------------------------------------------- toasts
const TOAST_ICON_PATHS: Record<string, string> = {
  success: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  warning: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
  danger: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
};

function dismissToast(toast: HTMLElement): void {
  if (toast.classList.contains('is-leaving')) return;
  toast.classList.add('is-leaving');
  window.setTimeout(() => toast.remove(), 220);
}

function armToast(toast: HTMLElement): void {
  toast.querySelector('[data-dismiss]')?.addEventListener('click', () => dismissToast(toast));
  if (toast.hasAttribute('data-autodismiss')) {
    // Errors stay longer so they can be read.
    const ms = toast.classList.contains('toast--danger') ? 9000 : 5000;
    let timer = window.setTimeout(() => dismissToast(toast), ms);
    toast.addEventListener('mouseenter', () => window.clearTimeout(timer));
    toast.addEventListener('mouseleave', () => (timer = window.setTimeout(() => dismissToast(toast), 2500)));
  }
}

export function showToast(type: 'success' | 'info' | 'warning' | 'danger', message: string): void {
  const region = document.getElementById('toasts');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.setAttribute('role', type === 'danger' ? 'alert' : 'status');
  toast.setAttribute('data-autodismiss', '');
  toast.innerHTML = `<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOAST_ICON_PATHS[type]}</svg><div class="toast__msg"></div><button type="button" class="toast__close" data-dismiss aria-label="Dismiss"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>`;
  (toast.querySelector('.toast__msg') as HTMLElement).textContent = message;
  region.appendChild(toast);
  armToast(toast);
}
(window as unknown as { showToast: typeof showToast }).showToast = showToast;

// ---------------------------------------------------------------- confirm dialog
// <form data-confirm="Body text" data-confirm-title="…" data-confirm-ok="…" data-confirm-tone="info|danger">
function setupConfirm(): void {
  const dialog = document.getElementById('confirm-dialog') as HTMLDialogElement | null;
  if (!dialog || typeof dialog.showModal !== 'function') return; // falls back to plain submit
  const title = dialog.querySelector<HTMLElement>('[data-confirm-title]')!;
  const bodyEl = dialog.querySelector<HTMLElement>('[data-confirm-body]')!;
  const ok = dialog.querySelector<HTMLButtonElement>('[data-confirm-ok]')!;
  const iconWrap = dialog.querySelector<HTMLElement>('[data-confirm-icon]')!;
  let pending: HTMLFormElement | null = null;

  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target as HTMLFormElement;
      if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-confirm')) return;
      if (form.dataset.confirmed === '1') return;
      ev.preventDefault();
      pending = form;
      title.textContent = form.dataset.confirmTitle || 'Are you sure?';
      bodyEl.textContent = form.dataset.confirm || '';
      ok.textContent = form.dataset.confirmOk || 'Confirm';
      const tone = form.dataset.confirmTone === 'info' ? 'info' : 'danger';
      ok.className = tone === 'info' ? 'btn btn--primary' : 'btn btn--danger';
      iconWrap.className = tone === 'info' ? 'dialog__icon dialog__icon--info' : 'dialog__icon';
      dialog.returnValue = '';
      dialog.showModal();
    },
    true,
  );

  dialog.addEventListener('close', () => {
    const form = pending;
    pending = null;
    if (!form || dialog.returnValue !== 'confirm') return;
    form.dataset.confirmed = '1';
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.submit();
    form.dataset.confirmed = '';
  });
}

// ---------------------------------------------------------------- loading state / double-submit guard
function setupLoadingForms(): void {
  document.addEventListener('submit', (ev) => {
    const form = ev.target as HTMLFormElement;
    if (!(form instanceof HTMLFormElement) || ev.defaultPrevented) return;
    if (form.method.toLowerCase() !== 'post') return;
    if (form.dataset.submitting === '1') {
      ev.preventDefault(); // second click while the first is in flight
      return;
    }
    form.dataset.submitting = '1';
    const btn = (ev as SubmitEvent).submitter as HTMLButtonElement | null;
    if (btn && form.hasAttribute('data-loading-form')) {
      btn.classList.add('is-loading');
      if (!btn.querySelector('.spinner')) btn.insertAdjacentHTML('afterbegin', '<span class="spinner" aria-hidden="true"></span>');
    }
    // Allow a retry if the page is restored from bfcache.
    window.addEventListener('pageshow', () => {
      form.dataset.submitting = '';
      btn?.classList.remove('is-loading');
    }, { once: true });
  });
}

// ---------------------------------------------------------------- auto-submitting filters
function setupAutosubmit(): void {
  $$<HTMLFormElement>('form[data-autosubmit]').forEach((form) => {
    let timer = 0;
    form.addEventListener('change', (ev) => {
      if ((ev.target as HTMLElement).matches('select')) form.requestSubmit();
    });
    form.addEventListener('input', (ev) => {
      if (!(ev.target as HTMLElement).matches('input[type="search"]')) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => form.requestSubmit(), 450);
    });
  });
  // Keep the caret at the end of a search box after the page reloads with results.
  const q = document.querySelector<HTMLInputElement>('form[data-autosubmit] input[type="search"]');
  if (q && q.value && new URLSearchParams(location.search).has('q')) {
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
  }
}

// ---------------------------------------------------------------- navigation + menus
function setupNav(): void {
  const toggle = document.querySelector<HTMLButtonElement>('[data-nav-toggle]');
  const setOpen = (open: boolean) => {
    document.body.classList.toggle('nav-open', open);
    toggle?.setAttribute('aria-expanded', String(open));
  };
  toggle?.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
  $$('[data-nav-close]').forEach((el) => el.addEventListener('click', () => setOpen(false)));

  // Close <details class="menu"> when clicking elsewhere or pressing Escape.
  document.addEventListener('click', (ev) => {
    $$<HTMLDetailsElement>('details.menu[open]').forEach((d) => {
      if (!d.contains(ev.target as Node)) d.open = false;
    });
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    setOpen(false);
    $$<HTMLDetailsElement>('details.menu[open]').forEach((d) => {
      d.open = false;
      d.querySelector('summary')?.focus();
    });
  });

  const topbar = document.getElementById('topbar');
  if (topbar) {
    const onScroll = () => topbar.classList.toggle('is-scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
}

// ---------------------------------------------------------------- copy / print
function setupCopyPrint(): void {
  $$<HTMLButtonElement>('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy || '');
        showToast('success', 'Ticket code copied.');
      } catch {
        showToast('warning', 'Could not copy automatically. Select the code and copy it.');
      }
    });
  });
  $$('[data-print]').forEach((btn) => btn.addEventListener('click', () => window.print()));
}

// ---------------------------------------------------------------- chart tooltips
function setupTooltips(): void {
  $$('[data-chart], .segbar').forEach((chart) => {
    const host = chart.closest<HTMLElement>('.card__body, .card') ?? chart;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    const tip = document.createElement('div');
    tip.className = 'chart-tooltip';
    tip.hidden = true;
    tip.setAttribute('role', 'tooltip');
    host.appendChild(tip);

    const show = (target: HTMLElement) => {
      const text = target.dataset.tip;
      if (!text) return;
      tip.textContent = text;
      tip.hidden = false;
      const hostBox = host.getBoundingClientRect();
      const box = target.getBoundingClientRect();
      tip.style.left = `${box.left - hostBox.left + box.width / 2}px`;
      tip.style.top = `${box.top - hostBox.top - 6}px`;
    };
    const hide = () => (tip.hidden = true);
    chart.addEventListener('pointerover', (ev) => {
      const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-tip]');
      if (target && chart.contains(target)) show(target);
    });
    chart.addEventListener('pointerleave', hide);
    chart.addEventListener('focusin', (ev) => {
      const target = (ev.target as HTMLElement).closest<HTMLElement>('[data-tip]');
      if (target) show(target);
    });
    chart.addEventListener('focusout', hide);
  });
}

// ---------------------------------------------------------------- Cebu clock
function setupClock(): void {
  const el = document.querySelector<HTMLElement>('[data-clock-text]');
  if (!el) return;
  const fmt = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true });
  const tick = () => (el.textContent = fmt.format(new Date()).replace(/\s?(am|pm)$/i, (m) => ' ' + m.trim().toUpperCase()));
  tick();
  window.setInterval(tick, 15_000);
}

function init(): void {
  $$('.toast').forEach(armToast);
  setupConfirm();
  setupLoadingForms();
  setupAutosubmit();
  setupNav();
  setupCopyPrint();
  setupTooltips();
  setupClock();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
