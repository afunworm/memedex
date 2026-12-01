import { Injectable, InjectionToken, computed, effect, inject, signal } from '@angular/core';

export type ToastKind = 'ok' | 'bad' | 'warn' | 'info';
/** A button on a toast, e.g. Undo. Pressing it runs `run` and closes the toast. */
export interface ToastAction { label: string; run: () => void }
export interface Toast {
  id: number; text: string; kind: ToastKind; action?: ToastAction;
  /** 0–100, or null while the amount is unknown; absent on a plain toast. */
  progress?: number | null;
  /** Stays until closed in code (progress toasts, ms = 0); a click doesn't close it. */
  sticky?: boolean;
}
/** Handle for a toast with a progress bar, from Toasts.progress(). */
export interface ProgressToast {
  /** Move the bar (0–100, or null while unknown), optionally with new text. */
  set(progress: number | null, text?: string): void;
  /** Turn it into a success toast that fades as usual. */
  done(text?: string): void;
  /** Turn it into an error toast (string or Error). */
  fail(e?: unknown): void;
  /** Remove it at once. */
  close(): void;
}

const MAX_TOASTS = 4;
const message = (e: unknown): string => typeof e === 'string' ? e : (e as any)?.message ?? 'Something went wrong';
const clamp = (p: number | null) => p === null ? null : Math.max(0, Math.min(100, p));
/** Keep at most MAX_TOASTS, dropping the oldest ones that would fade anyway (never a running progress toast, never the new one). */
function trim(l: Toast[]): Toast[] {
  const out = [...l];
  while (out.length > MAX_TOASTS) {
    const i = out.findIndex(t => !t.sticky);
    if (i < 0 || i === out.length - 1) break;
    out.splice(i, 1);
  }
  return out;
}

/** Short messages at the bottom of the screen, drawn by <wk-host />.
 *  ok() / info() / warn() / bad(e); show(text, kind, ms, { action }) for an Undo button; progress(text) for a long task. */
@Injectable({ providedIn: 'root' })
export class Toasts {
  readonly items = signal<Toast[]>([]);
  private n = 0;
  private timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** ms = 0 keeps the toast until dismiss(id). Returns the id. */
  show(text: string, kind: ToastKind = 'info', ms = 3500, o: { action?: ToastAction } = {}): number {
    const id = ++this.n;
    this.items.update(l => trim([...l, { id, text, kind, action: o.action, sticky: ms <= 0 }]));
    this.later(id, ms);
    return id;
  }
  dismiss(id: number) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.items.update(l => l.filter(t => t.id !== id));
  }
  ok(t: string, o: { action?: ToastAction } = {}) { return this.show(t, 'ok', o.action ? 6000 : 3500, o); }
  info(t: string) { return this.show(t, 'info'); }
  warn(t: string) { return this.show(t, 'warn', 5000); }
  bad(t: unknown) { return this.show(message(t), 'bad', 7000); }
  /** A toast with a progress bar that stays until done() or fail():
   *  const p = toasts.progress('Uploading…'); p.set(40); … p.done('Uploaded'); */
  progress(text: string, progress: number | null = null): ProgressToast {
    const id = ++this.n;
    this.items.update(l => trim([...l, { id, text, kind: 'info', progress: clamp(progress), sticky: true }]));
    const patch = (p: Partial<Toast>) => this.items.update(l => l.map(t => (t.id === id ? { ...t, ...p } : t)));
    return {
      set: (p, t) => patch(t === undefined ? { progress: clamp(p) } : { progress: clamp(p), text: t }),
      done: t => { patch({ kind: 'ok', progress: undefined, sticky: false, ...(t ? { text: t } : {}) }); this.later(id, 3500); },
      fail: e => { patch({ kind: 'bad', progress: undefined, sticky: false, text: message(e) }); this.later(id, 7000); },
      close: () => this.dismiss(id),
    };
  }
  private later(id: number, ms: number) {
    clearTimeout(this.timers.get(id));
    if (ms > 0) this.timers.set(id, setTimeout(() => this.dismiss(id), ms));
  }
}

export type ThemePref = 'system' | 'light' | 'dark';
/** localStorage key for the theme choice. Each app provides its own so a saved choice survives the move to the kit:
 *  providers: [{ provide: THEME_KEY, useValue: 'np-theme' }] */
export const THEME_KEY = new InjectionToken<string>('wormkit theme key', { providedIn: 'root', factory: () => 'wk-theme' });

/** System / dark / light, saved in the browser; sets data-theme on <html>. */
@Injectable({ providedIn: 'root' })
export class Theme {
  private key = inject(THEME_KEY);
  readonly pref = signal<ThemePref>((() => { try { return (localStorage.getItem(this.key) as ThemePref) || 'system'; } catch { return 'system'; } })());
  private systemDark = signal(typeof matchMedia === 'function' ? !matchMedia('(prefers-color-scheme: light)').matches : true);
  /** What is on screen now (the system setting resolved). */
  readonly isDark = computed(() => this.pref() === 'system' ? this.systemDark() : this.pref() === 'dark');
  constructor() {
    effect(() => {
      const p = this.pref(), root = document.documentElement;
      if (p === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', p);
      try { localStorage.setItem(this.key, p); } catch { /* private mode */ }
    });
    if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: light)').addEventListener('change', e => this.systemDark.set(!e.matches));
  }
  /** System → dark → light → system. */
  cycle() { this.pref.update(p => (p === 'system' ? 'dark' : p === 'dark' ? 'light' : 'system')); }
  /** Dark ↔ light (for a single sun/moon button). */
  toggle() { this.pref.set(this.isDark() ? 'light' : 'dark'); }
}

export interface Ask {
  title: string; text?: string; ok?: string; cancel?: string; danger?: boolean;
  /** Only an OK button (Dialogs.alert). */
  alert?: boolean;
  input?: { label: string; value?: string; placeholder?: string; type?: string; multiline?: boolean };
  resolve: (v: string | boolean | null) => void;
}

/** alert() / confirm() / prompt() that look like the rest of the app, drawn by <wk-host />.
 *  One shows at a time; asking again while one is open waits for it to be answered. Esc or the backdrop counts as Cancel. */
@Injectable({ providedIn: 'root' })
export class Dialogs {
  readonly current = signal<Ask | null>(null);
  private queue: Ask[] = [];
  /** A message with an OK button; resolves when it is closed. */
  alert(title: string, text = '', o: { ok?: string } = {}): Promise<void> {
    return this.open({ title, text, ok: o.ok, alert: true }, () => undefined);
  }
  confirm(title: string, text = '', o: { ok?: string; cancel?: string; danger?: boolean } = {}): Promise<boolean> {
    return this.open({ title, text, ...o }, v => !!v);
  }
  /** Resolves to the text, or null on Cancel. multiline asks with a textarea (Ctrl/⌘+Enter submits). */
  prompt(title: string, label: string, value = '', o: { ok?: string; cancel?: string; placeholder?: string; text?: string; type?: string; multiline?: boolean } = {}): Promise<string | null> {
    return this.open({ title, text: o.text, ok: o.ok, cancel: o.cancel, input: { label, value, placeholder: o.placeholder, type: o.type, multiline: o.multiline } }, v => (typeof v === 'string' ? v : null));
  }
  private open<T>(a: Omit<Ask, 'resolve'>, map: (v: string | boolean | null) => T): Promise<T> {
    return new Promise<T>(r => {
      let answered = false;
      const ask: Ask = { ...a, resolve: v => { if (answered) return; answered = true; this.current.set(this.queue.shift() ?? null); r(map(v)); } };
      if (this.current()) this.queue.push(ask); else this.current.set(ask);
    });
  }
}

/** Copy text to the clipboard, with a toast when one is given. */
export async function copy(text: string, toasts?: Toasts, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toasts?.ok(what); }
  catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); toasts?.ok(what); } catch { toasts?.bad('Copy failed'); } finally { t.remove(); }
  }
}
