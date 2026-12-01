import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** A progress bar for a task under way (an upload, an import), with the right ARIA.
 *  <wk-progress [value]="done" [max]="total" label="Uploading" />  ·  [value]="null" while the amount is unknown (a moving stripe).
 *  tone: '' (brand gradient), 'good', 'warn', 'bad'; size: 'sm', '' or 'lg'. Without a component: <div class="progress"><i style="width:40%"></i></div>.
 *  (Usage against a limit is a .meter, not a progress bar.) */
@Component({
  selector: 'wk-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (label()) { <div class="progress-label"><span class="ellipsis">{{ label() }}</span>@if (pct() !== null) {<span class="pct">{{ pct() }}%</span>}</div> }
    <div class="progress" [class]="cls()" role="progressbar" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct()" [attr.aria-label]="label() || null">
      <i [style.width.%]="pct()"></i>
    </div>`,
  styles: [`:host { display: block; }`],
})
export class Progress {
  readonly value = input<number | null>(null);
  readonly max = input(100);
  readonly label = input('');
  readonly tone = input<'' | 'good' | 'warn' | 'bad'>('');
  readonly size = input<'' | 'sm' | 'lg'>('');
  /** 0–100, rounded; null while unknown. */
  readonly pct = computed(() => {
    const v = this.value(), m = this.max();
    return v === null || !(m > 0) ? null : Math.round(Math.max(0, Math.min(100, (v / m) * 100)));
  });
  readonly cls = computed(() => [this.tone(), this.size(), this.pct() === null ? 'indeterminate' : ''].filter(Boolean).join(' '));
}
