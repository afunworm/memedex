import { ChangeDetectionStrategy, Component, HostListener, input, output } from '@angular/core';
import { Icon } from './icon';

/** A centred dialog over a dimmed page; Esc or the backdrop closes it.
 *  <wk-modal title="Rename" sub="optional line" [width]="420" (close)="…">body…<div foot><button>…</button></div></wk-modal> */
@Component({
  selector: 'wk-modal',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="back" (mousedown)="backdrop($event)">
      <div class="box" [style.max-width.px]="width()" role="dialog" aria-modal="true">
        <header>
          <div class="t"><h2>{{ title() }}</h2>@if (sub()) {<p class="muted small">{{ sub() }}</p>}</div>
          <button class="ghost icon sm" (click)="close.emit()" aria-label="Close"><wk-icon name="x" /></button>
        </header>
        <div class="body"><ng-content /></div>
        <ng-content select="[foot]" />
      </div>
    </div>`,
  styles: [`
    .back { position: fixed; inset: 0; z-index: 200; background: var(--backdrop); backdrop-filter: blur(6px); display: grid; place-items: center; padding: 20px; animation: wk-fade .15s; }
    .box { width: 100%; max-height: calc(100vh - 40px); display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--line2); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); animation: wk-pop .18s var(--ease); }
    header { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 6px; }
    .t { flex: 1; } .t p { margin-top: 3px; }
    .body { padding: 12px 20px 20px; overflow: auto; }
    :host ::ng-deep [foot] { display: flex; justify-content: flex-end; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--line); }
  `],
})
export class Modal {
  readonly title = input('');
  readonly sub = input('');
  readonly width = input(520);
  readonly close = output<void>();
  /** Only a press on the dimmed area closes. (No `cond && emit()` in the template: Angular treats a `false` result as preventDefault,
   *  which stopped clicks from focusing the inputs inside.) */
  backdrop(e: MouseEvent) { if (e.target === e.currentTarget) this.close.emit(); }
  @HostListener('document:keydown.escape', ['$event']) esc(e: Event) { e.stopPropagation(); this.close.emit(); }
}
