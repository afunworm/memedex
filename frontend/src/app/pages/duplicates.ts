import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api, DuplicateGroup, errorMessage, Meme } from '../api';
import { Dialogs, Icon, Toasts } from '../../wormkit/angular';

interface Group extends DuplicateGroup {
	/** The one the user chose to keep (starts as the suggestion). */
	keep: number;
	busy: boolean;
}

/** Same picture at another size / format / compression: keep one, merge the rest into it. */
@Component({
	selector: 'md-duplicates',
	imports: [RouterLink, Icon],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<main class="page narrow wide">
			<a routerLink="/" class="back muted small"><wk-icon name="arrow-left" [size]="14" /> Library</a>
			<div class="page-head">
				<div class="grow">
					<h1>Duplicates</h1>
					<p class="sub">
						Images that are the same picture at another size, format or quality. The largest is picked to keep; click another to keep
						that one instead. Merging moves every description and tag onto the kept image, then deletes the others.
					</p>
				</div>
				@if (groups().length > 1) {
					<button type="button" (click)="mergeAll()" [disabled]="working()">Merge all {{ groups().length }} groups</button>
				}
			</div>

			@if (loading()) {
				<p class="empty"><span class="spinner"></span><br />Looking for look-alikes…</p>
			} @else if (!groups().length) {
				<div class="empty">
					<div class="big"><wk-icon name="sparkles" [size]="28" /></div>
					<h3>No duplicates</h3>
					<p>Every image in your library is one of a kind.</p>
					<a routerLink="/" class="btn">Back to your library</a>
				</div>
			} @else {
				<div class="col groups">
					@for (g of groups(); track g.keepId) {
						<section class="card" [class.busy]="g.busy">
							<div class="row wrap top items">
								@for (m of g.items; track m.id) {
									<button type="button" class="item" [class.keep]="m.id === g.keep" (click)="g.keep = m.id; refresh()" [disabled]="g.busy">
										<div class="pic">
											<img [src]="m.thumbUrl" [alt]="m.title ?? ''" loading="lazy" />
										</div>
										<span class="tag">{{ m.id === g.keep ? 'Keep' : 'Remove' }}</span>
										<div class="info small">
											<div class="dims">{{ m.width }}×{{ m.height }} · {{ format(m) }}</div>
											<div class="faint">{{ size(m.bytes) }} · {{ m.descriptions.length }} description{{ m.descriptions.length === 1 ? '' : 's' }}</div>
											@if (m.title) {
												<div class="muted ellipsis">{{ m.title }}</div>
											}
										</div>
									</button>
								}
							</div>
							<div class="row wrap actions">
								<button type="button" class="primary" (click)="merge(g)" [disabled]="g.busy || working()">
									Merge &amp; delete {{ g.items.length - 1 }}
								</button>
								<button type="button" class="ghost" (click)="ignore(g)" [disabled]="g.busy || working()">Not duplicates</button>
							</div>
						</section>
					}
				</div>
			}
		</main>
	`,
	styles: `
		.page.wide { max-width: 1040px; }
		.back { display: inline-flex; align-items: center; gap: 6px; margin-bottom: 12px; }
		.back:hover { color: var(--ink); text-decoration: none; }
		.page-head .sub { max-width: 640px; }
		.groups { gap: 20px; }
		.card + .card { margin-top: 0; }
		.card { padding: 16px; transition: opacity .14s; }
		.card.busy { opacity: .5; }
		.items { gap: 12px; }
		.item {
			position: relative; display: block; width: 192px; padding: 0; overflow: hidden; text-align: left; white-space: normal;
			background: var(--surface2); border: 2px solid var(--line); border-radius: var(--radius-sm);
		}
		.item:hover:not(:disabled) { border-color: var(--line2); }
		.item.keep, .item.keep:hover:not(:disabled) { border-color: var(--accent); }
		@media (max-width: 640px) { .item { width: 160px; } }
		.pic { display: grid; place-items: center; height: 144px; background: var(--sunken); }
		.pic img { max-height: 144px; max-width: 100%; object-fit: contain; }
		.tag {
			position: absolute; left: 8px; top: 8px; padding: 2px 6px; border-radius: 6px; font-size: 11px; font-weight: 650;
			background: var(--glass); color: var(--ink2); backdrop-filter: blur(6px);
		}
		.item.keep .tag { background: var(--accent); color: var(--accent-ink); }
		.info { padding: 8px 12px; display: flex; flex-direction: column; gap: 2px; }
		.dims { font-weight: 550; color: var(--ink); }
		.actions { margin-top: 16px; gap: 8px; }
	`,
})
export class DuplicatesPage implements OnInit {
	private readonly api = inject(Api);
	private readonly toasts = inject(Toasts);
	private readonly dialogs = inject(Dialogs);
	protected readonly groups = signal<Group[]>([]);
	protected readonly loading = signal(true);
	protected readonly working = signal(false);

	async ngOnInit() {
		try {
			const found = await this.api.duplicates();
			this.groups.set(found.map((g) => ({ ...g, keep: g.keepId, busy: false })));
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		} finally {
			this.loading.set(false);
		}
	}

	/** Groups are mutated in place (keep / busy); hand the signal a new array so the view updates. */
	refresh() {
		this.groups.update((l) => [...l]);
	}

	private drop(g: Group) {
		this.groups.update((l) => l.filter((x) => x !== g));
	}

	private async doMerge(g: Group) {
		g.busy = true;
		this.refresh();
		try {
			await this.api.mergeDuplicates(
				g.keep,
				g.items.map((m) => m.id).filter((id) => id !== g.keep),
			);
			this.drop(g);
			return true;
		} catch (e) {
			g.busy = false;
			this.refresh();
			this.toasts.bad(errorMessage(e));
			return false;
		}
	}

	async merge(g: Group) {
		if (await this.doMerge(g)) this.toasts.ok(`Merged; ${g.items.length - 1} removed`);
	}

	async mergeAll() {
		const all = this.groups();
		const removing = all.reduce((n, g) => n + g.items.length - 1, 0);
		const sure = await this.dialogs.confirm(
			`Merge all ${all.length} groups?`,
			`${removing} images will be deleted (their descriptions and tags are kept).`,
			{ danger: true, ok: 'Merge all' },
		);
		if (!sure) return;
		this.working.set(true);
		let ok = 0;
		for (const g of all) if (await this.doMerge(g)) ok++;
		this.working.set(false);
		this.toasts.ok(`Merged ${ok} group${ok === 1 ? '' : 's'}`);
	}

	async ignore(g: Group) {
		try {
			await this.api.ignoreDuplicates(g.items.map((m) => m.id));
			this.drop(g);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}

	format(m: Meme) {
		return m.mime.replace('image/', '').replace('jpeg', 'jpg').toUpperCase();
	}

	size(bytes: number) {
		return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}
}
