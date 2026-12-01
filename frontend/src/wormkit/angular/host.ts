import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, viewChild } from '@angular/core';
import { Icon } from './icon';
import { Modal } from './modal';
import { Dialogs, Theme, Toast, ToastAction, ToastKind, Toasts } from './ui';

/** Put once in the root component, after the router outlet: draws toasts and the alert / confirm / prompt dialog, and applies the
 *  saved theme.  template: `<router-outlet /><wk-host />` */
@Component({
  selector: 'wk-host',
  imports: [Icon, Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wk-toasts" aria-live="polite">
      @for (t of toasts.items(); track t.id) {
        <div class="wk-toast" [class]="t.kind" [class.sticky]="t.sticky" role="status" (click)="tap(t)">
          @if (t.progress !== undefined) { <span class="spinner"></span> } @else { <wk-icon [name]="icons[t.kind]" [size]="16" /> }
          <span class="text">{{ t.text }}</span>
          @if (t.action; as a) { <button class="sm" (click)="act($event, t, a)">{{ a.label }}</button> }
          @if (t.progress !== undefined) {
            <div class="progress sm" [class.indeterminate]="t.progress === null" role="progressbar" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="t.progress"><i [style.width.%]="t.progress"></i></div>
          }
        </div>
      }
    </div>
    @for (d of open(); track d) {
      <wk-modal [title]="d.title" [width]="420" (close)="d.resolve(null)">
        @if (d.text) { <p class="muted" style="white-space:pre-line" [style.margin-bottom.px]="d.input ? 12 : 0">{{ d.text }}</p> }
        @if (d.input; as f) {
          <div class="field"><label>{{ f.label }}</label>
            @if (f.multiline) {
              <textarea #inp [value]="f.value || ''" [placeholder]="f.placeholder || ''" (keydown.control.enter)="d.resolve(inp.value)" (keydown.meta.enter)="d.resolve(inp.value)"></textarea>
            } @else {
              <input #inp [type]="f.type || 'text'" [value]="f.value || ''" [placeholder]="f.placeholder || ''" (keydown.enter)="d.resolve(inp.value)" />
            }
          </div>
        }
        <div foot>
          @if (!d.alert) { <button class="ghost" (click)="d.resolve(null)">{{ d.cancel || 'Cancel' }}</button> }
          <button #ok [class.primary]="!d.danger" [class.danger]="d.danger" (click)="d.resolve(d.input ? (inp()?.nativeElement?.value ?? '') : true)">{{ d.ok || 'OK' }}</button>
        </div>
      </wk-modal>
    }`,
})
export class Host {
  readonly toasts = inject(Toasts);
  readonly dialogs = inject(Dialogs);
  readonly inp = viewChild<ElementRef<HTMLInputElement | HTMLTextAreaElement>>('inp');
  readonly okBtn = viewChild<ElementRef<HTMLButtonElement>>('ok');
  /** The open dialog as a list of one, so each new dialog gets fresh fields instead of reusing the last one's. */
  readonly open = computed(() => { const d = this.dialogs.current(); return d ? [d] : []; });
  readonly icons: Record<ToastKind, string> = { ok: 'check', bad: 'x', warn: 'alert-triangle', info: 'info' };
  private theme = inject(Theme); // applies the saved theme

  constructor() {
    // Focus the field (text selected, like the browser's prompt) or the OK button, so Enter answers and Esc cancels.
    effect(() => {
      if (!this.dialogs.current()) return;
      setTimeout(() => {
        const i = this.inp()?.nativeElement;
        if (i) { i.focus(); i.select(); } else this.okBtn()?.nativeElement.focus();
      });
    });
  }

  /** A click closes a toast, except one that is still working. */
  tap(t: Toast) { if (!t.sticky) this.toasts.dismiss(t.id); }
  act(e: Event, t: Toast, a: ToastAction) { e.stopPropagation(); this.toasts.dismiss(t.id); a.run(); }
}
