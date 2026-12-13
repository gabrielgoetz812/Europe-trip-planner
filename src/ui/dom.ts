type Attrs = Record<string, any> | null;
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}
function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

let toastTimer: number | undefined;
export function toast(text: string, action?: { label: string; run: () => void }, error = false) {
  const box = document.getElementById('toast')!;
  box.replaceChildren(h('span', null, text));
  if (action) box.append(h('button', { class: 'link', onclick: () => { action.run(); box.hidden = true; } }, action.label));
  box.className = error ? 'error' : '';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (box.hidden = true), action ? 8000 : 4000);
}

/** Open a modal dialog with the given content; resolves with the button value or null if dismissed. */
export function modal(title: string, content: Node, buttons: { label: string; value: string; primary?: boolean; danger?: boolean }[]): Promise<string | null> {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'modal' });
    const form = h('form', { method: 'dialog' },
      h('h2', null, title), content,
      h('div', { class: 'modal-buttons' }, buttons.map((b) => h('button', { value: b.value, class: b.primary ? 'primary' : b.danger ? 'danger' : '' }, b.label))));
    dlg.append(form);
    document.body.append(dlg);
    dlg.addEventListener('close', () => { resolve(dlg.returnValue || null); dlg.remove(); });
    dlg.showModal();
  });
}

export const fmtDateTime = (iso: string | null, tz?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  try {
    return d.toLocaleString(undefined, { timeZone: tz ?? undefined, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(tz ? { timeZoneName: 'short' as const } : {}) });
  } catch { return d.toLocaleString(); }
};
export const fmtDate = (s: string | null) => (s ? new Date(s.length === 10 ? s + 'T12:00:00Z' : s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const fmtDuration = (a: string | null, b: string | null) => {
  if (!a || !b) return '';
  const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000);
  return m > 0 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : '';
};
export const who = (email: string | null) => (email ? email.split('@')[0] : 'unknown');
export const ago = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(iso);
};

/** Convert between an ISO timestamp and a datetime-local input value (in the browser's zone). */
export const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
