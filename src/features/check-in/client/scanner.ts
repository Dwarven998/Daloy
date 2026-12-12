// Check-in screen: camera scanning (html5-qrcode), manual entry over fetch,
// live counter polling and the undo action. Without JavaScript the manual
// form still posts to /staff/check-in and the server renders the result.

interface Html5QrcodeInstance {
  start(
    camera: { facingMode: string } | string,
    config: { fps: number; qrbox: (w: number, h: number) => { width: number; height: number }; aspectRatio?: number },
    onSuccess: (text: string) => void,
    onError: (message: string) => void,
  ): Promise<void>;
  stop(): Promise<void>;
  clear(): void;
  pause(shouldPauseVideo?: boolean): void;
  resume(): void;
  isScanning: boolean;
}
declare const Html5Qrcode: (new (elementId: string, config?: { verbose?: boolean }) => Html5QrcodeInstance) | undefined;

type Tone = 'success' | 'warning' | 'danger';
interface Counter { capacity: number; checked_in: number; registered: number; waitlisted: number }
interface CheckInResult {
  type: 'success' | 'already' | 'waitlisted' | 'cancelled' | 'invalid' | 'not_event_day';
  tone: Tone;
  title: string;
  reason?: 'unrecognised' | 'not_found' | 'other_event';
  message?: string;
  attendee?: { name: string; ticketCode: string };
  registrationId?: number;
  checkedInAtLabel?: string;
  checkedInBy?: string | null;
  counter?: Counter | null;
}
interface RecentItem { id: number; name: string; ticketCode: string; time: string; label: string; by: string | null }

const RESULT_MS = 2000;
const POLL_MS = 5000;
const SAME_CODE_COOLDOWN_MS = 3500;

const root = document.getElementById('checkin');
if (root) init(root);

function svg(paths: string, size = 30): string {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}
const ICONS: Record<CheckInResult['type'] | 'idle' | 'busy', string> = {
  success: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  already: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
  waitlisted: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9"/>',
  cancelled: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  invalid: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  not_event_day: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  idle: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10"/>',
  busy: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
};
const INVALID_TEXT: Record<string, string> = {
  unrecognised: 'This code is not a valid ticket.',
  not_found: 'No ticket with this code exists.',
  other_event: 'This ticket is for a different event.',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
}

function toast(type: 'success' | 'info' | 'warning' | 'danger', message: string): void {
  const fn = (window as unknown as { showToast?: (t: string, m: string) => void }).showToast;
  if (fn) fn(type, message);
}

function init(root: HTMLElement): void {
  const eventId = Number(root.dataset.eventId);
  const csrf = root.dataset.csrf || '';
  const region = root.querySelector<HTMLElement>('[data-result-region]')!;
  const startBtn = root.querySelector<HTMLButtonElement>('[data-scan-start]')!;
  const stopBtn = root.querySelector<HTMLButtonElement>('[data-scan-stop]')!;
  const idle = root.querySelector<HTMLElement>('[data-scan-idle]')!;
  const idleMsg = root.querySelector<HTMLElement>('[data-scan-message]')!;
  const reader = root.querySelector<HTMLElement>('#qr-reader')!;
  const frame = root.querySelector<HTMLElement>('[data-scan-frame]')!;
  const status = root.querySelector<HTMLElement>('[data-scan-status]')!;
  const manualForm = root.querySelector<HTMLFormElement>('[data-manual-form]')!;
  const manualInput = manualForm.querySelector<HTMLInputElement>('input[name="code"]')!;
  const recentList = root.querySelector<HTMLElement>('[data-recent]')!;

  let scanner: Html5QrcodeInstance | null = null;
  let busy = false;
  let resetTimer = 0;
  let lastCode = '';
  let lastCodeAt = 0;

  // ------------------------------------------------------------ result panel
  function renderIdle(): void {
    region.innerHTML = '';
    const box = el('div', 'result result--idle');
    box.innerHTML = `<span class="result__icon">${svg(ICONS.idle, 26)}</span>`;
    const text = el('div');
    text.append(el('div', 'result__title', scanner ? 'Ready — scan the next ticket' : 'Ready to scan'), el('div', 'result__sub small', 'Results appear here in large text.'));
    box.append(text);
    region.append(box);
  }

  function renderBusy(): void {
    region.innerHTML = '';
    const box = el('div', 'result result--idle');
    box.innerHTML = `<span class="result__icon">${svg(ICONS.busy, 26)}</span>`;
    box.append(el('div', 'result__title', 'Checking ticket…'));
    region.append(box);
  }

  function renderResult(r: CheckInResult): void {
    window.clearTimeout(resetTimer);
    region.innerHTML = '';
    const box = el('div', `result result--${r.tone} is-new`);
    box.setAttribute('role', 'status');
    box.innerHTML = `<span class="result__icon">${svg(ICONS[r.type])}</span>`;
    const body = el('div', 'grow');
    body.append(el('div', 'result__title', r.title));
    if (r.attendee) body.append(el('div', 'result__sub', r.attendee.name), el('div', 'result__code', r.attendee.ticketCode));
    if (r.type === 'already' && r.checkedInAtLabel) {
      body.append(el('div', 'result__sub', `First checked in ${r.checkedInAtLabel}${r.checkedInBy ? ` by ${r.checkedInBy}` : ''}`));
    }
    if (r.type === 'invalid') body.append(el('div', 'result__sub', INVALID_TEXT[r.reason || ''] || 'This ticket cannot be used for this event.'));
    if (r.message) body.append(el('div', 'result__sub', r.message));
    const timer = el('div', 'result__timer');
    timer.append(el('span'));
    body.append(timer);
    box.append(body);
    region.append(box);

    if (navigator.vibrate) navigator.vibrate(r.tone === 'success' ? 80 : [60, 60, 60]);
    // Show the result for ~2 seconds, then get ready for the next person.
    resetTimer = window.setTimeout(() => {
      renderIdle();
      busy = false;
      if (scanner?.isScanning) {
        try { scanner.resume(); } catch { /* already running */ }
      }
    }, RESULT_MS);
  }

  function renderError(message: string): void {
    renderResult({ type: 'invalid', tone: 'danger', title: 'Could not check in', message });
  }

  // ------------------------------------------------------------ counter + recent list
  function renderCounter(c: Counter | null | undefined): void {
    if (!c) return;
    const set = (sel: string, v: number) => {
      const node = root.querySelector(sel);
      if (node) node.textContent = String(v);
    };
    set('[data-counter-in]', c.checked_in);
    set('[data-counter-registered]', c.registered);
    set('[data-counter-capacity]', c.capacity);
    set('[data-counter-waitlisted]', c.waitlisted);
    const meter = root.querySelector<HTMLElement>('[data-counter-meter]');
    if (meter) meter.style.width = `${c.registered ? Math.round((c.checked_in / c.registered) * 100) : 0}%`;
    const updated = root.querySelector('[data-counter-updated]');
    if (updated) updated.textContent = `Updated ${new Date().toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true })}`;
  }

  function renderRecent(items: RecentItem[]): void {
    recentList.innerHTML = '';
    if (!items.length) {
      recentList.append(el('li', 'small muted', 'No one has checked in yet.'));
      return;
    }
    for (const r of items) {
      const li = el('li');
      li.append(el('span', 'avatar avatar--teal', initials(r.name)));
      const info = el('div', 'grow');
      info.style.minWidth = '0';
      const name = el('div', 'truncate', r.name);
      name.style.fontWeight = '600';
      info.append(name, el('div', 'small muted', `${r.time}${r.by ? ` · ${r.by}` : ''}`));
      li.append(info);
      const form = el('form');
      form.method = 'post';
      form.action = `/staff/check-ins/${r.id}/undo`;
      form.dataset.confirm = `${r.name}’s ticket will be valid again. The undo is recorded in the audit log.`;
      form.dataset.confirmTitle = 'Undo this check-in?';
      form.dataset.confirmOk = 'Undo check-in';
      form.dataset.confirmTone = 'info';
      form.dataset.undoId = String(r.id);
      form.dataset.undoName = r.name;
      const token = el('input');
      token.type = 'hidden';
      token.name = '_csrf';
      token.value = csrf;
      const back = el('input');
      back.type = 'hidden';
      back.name = 'return_to';
      back.value = `/staff/check-in?event=${eventId}`;
      const btn = el('button', 'btn btn--sm btn--ghost', 'Undo');
      btn.type = 'submit';
      form.append(token, back, btn);
      li.append(form);
      recentList.append(li);
    }
  }

  let polling = false;
  async function refreshStatus(): Promise<void> {
    if (polling || document.hidden) return;
    polling = true;
    try {
      const res = await fetch(`/staff/api/events/${eventId}/check-in-status`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      if (res.status === 401 || res.redirected) {
        location.assign('/staff/login');
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as { counter: Counter; recent: RecentItem[] };
      renderCounter(data.counter);
      renderRecent(data.recent);
    } catch {
      /* offline for a moment: next poll retries */
    } finally {
      polling = false;
    }
  }

  // ------------------------------------------------------------ check-in request
  async function submitCode(rawCode: string): Promise<void> {
    const code = rawCode.trim();
    if (!code || busy) return;
    busy = true;
    renderBusy();
    try {
      const res = await fetch('/staff/api/check-in', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ eventId, code }),
      });
      const data = (await res.json().catch(() => ({}))) as CheckInResult & { error?: string };
      if (res.status === 401) {
        location.assign('/staff/login');
        return;
      }
      if (res.status === 429) return renderError(data.error || 'Too many scans in a short time. Wait a few seconds and try again.');
      if (!res.ok) return renderError(data.error || 'Something went wrong. Try again.');
      renderResult(data);
      renderCounter(data.counter);
      if (data.type === 'success') void refreshStatus();
    } catch {
      renderError('No connection to the server. Check the network and try again.');
    }
  }

  manualForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const code = manualInput.value;
    if (!code.trim()) {
      manualInput.focus();
      return;
    }
    void submitCode(code).then(() => {
      manualInput.value = '';
      manualInput.focus();
    });
  });

  // Undo from the recent list over fetch (the confirm dialog runs first; the
  // form still works as a normal POST if this script fails).
  recentList.addEventListener('submit', async (ev) => {
    const form = ev.target as HTMLFormElement;
    if (!form.dataset.undoId || form.dataset.confirmed !== '1') return;
    ev.preventDefault();
    try {
      const res = await fetch(`/staff/api/registrations/${form.dataset.undoId}/undo-check-in`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'X-CSRF-Token': csrf },
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; counter?: Counter };
      if (!res.ok) {
        toast('danger', data.error || 'Could not undo the check-in.');
        return;
      }
      toast('success', `Check-in undone for ${form.dataset.undoName}. The ticket is valid again.`);
      renderCounter(data.counter);
      void refreshStatus();
    } catch {
      toast('danger', 'No connection to the server. Try again.');
    }
  });
  // Server-rendered recent items: tag them so the fetch path handles them too.
  recentList.querySelectorAll<HTMLFormElement>('form[action^="/staff/check-ins/"]').forEach((form) => {
    const match = /\/staff\/check-ins\/(\d+)\/undo/.exec(form.getAttribute('action') || '');
    if (match) {
      form.dataset.undoId = match[1];
      form.dataset.undoName = form.closest('li')?.querySelector('.truncate')?.textContent || 'this attendee';
    }
  });

  // ------------------------------------------------------------ camera
  function cameraMessage(err: unknown): string {
    const name = (err as { name?: string })?.name || '';
    const text = String((err as { message?: string })?.message || err || '');
    if (!window.isSecureContext) return 'The camera only works over HTTPS (or on localhost). Use manual entry below.';
    if (name === 'NotAllowedError' || /permission|denied|notallowed/i.test(text)) {
      return 'Camera permission was denied. Allow camera access for this site in your browser settings, then try again — or use manual entry below.';
    }
    if (name === 'NotFoundError' || /notfound|no camera|requested device not found/i.test(text)) return 'No camera was found on this device. Use manual entry below.';
    if (name === 'NotReadableError' || /notreadable|in use|could not start/i.test(text)) return 'The camera is being used by another app. Close it and try again.';
    return 'The camera could not start. Use manual entry below.';
  }

  function setScanningUI(on: boolean): void {
    reader.hidden = !on;
    frame.hidden = !on;
    status.hidden = !on;
    idle.hidden = on;
    stopBtn.hidden = !on;
  }

  async function startCamera(): Promise<void> {
    if (typeof Html5Qrcode === 'undefined') {
      idleMsg.textContent = 'The scanner library did not load. Use manual entry below.';
      return;
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      idleMsg.textContent = cameraMessage(new Error('insecure'));
      return;
    }
    startBtn.disabled = true;
    idleMsg.textContent = 'Starting camera…';
    setScanningUI(true);
    try {
      scanner = scanner ?? new Html5Qrcode('qr-reader', { verbose: false });
      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (w, h) => {
            const size = Math.floor(Math.min(w, h) * 0.7);
            return { width: size, height: size };
          },
        },
        onDecoded,
        () => { /* no QR in this frame — normal */ },
      );
      renderIdle();
    } catch (err) {
      setScanningUI(false);
      try { scanner?.clear(); } catch { /* nothing to clear */ }
      scanner = null;
      idleMsg.textContent = cameraMessage(err);
      toast('warning', idleMsg.textContent);
    } finally {
      startBtn.disabled = false;
    }
  }

  async function stopCamera(): Promise<void> {
    window.clearTimeout(resetTimer);
    const s = scanner;
    scanner = null;
    if (s) {
      try { if (s.isScanning) await s.stop(); } catch { /* already stopped */ }
      try { s.clear(); } catch { /* ignore */ }
    }
    busy = false;
    setScanningUI(false);
    idleMsg.textContent = 'Camera stopped. Start it again to keep scanning.';
  }

  function onDecoded(text: string): void {
    const now = Date.now();
    // The same QR stays in view for several frames: ignore repeats briefly.
    if (busy || (text === lastCode && now - lastCodeAt < SAME_CODE_COOLDOWN_MS)) return;
    lastCode = text;
    lastCodeAt = now;
    try { scanner?.pause(true); } catch { /* not running */ }
    void submitCode(text);
  }

  startBtn.addEventListener('click', () => void startCamera());
  stopBtn.addEventListener('click', () => void stopCamera());

  // Release the camera when leaving the page or switching tabs.
  window.addEventListener('pagehide', () => void stopCamera());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && scanner) void stopCamera();
    if (!document.hidden) void refreshStatus();
  });

  window.setInterval(() => void refreshStatus(), POLL_MS);
}
