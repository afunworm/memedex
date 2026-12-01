import { ChangeDetectionStrategy, Component, computed, effect, HostListener, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, Candidate, errorMessage, ImproveMode, Meme, SimilarBy } from '../api';
import { copyImage, downloadImage, extensionFor } from '../clipboard';
import { Dialogs, Icon, Toasts } from '../../wormkit/angular';

/** The big view of one meme: copy it, and edit its descriptions and tags. */
@Component({
	selector: 'md-meme-detail',
	imports: [FormsModule, Icon],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<div class="scrim" (click)="close()"></div>
		<div class="sheet" role="dialog" aria-modal="true">
			<div class="stage">
				@if (candidates().length) {
					<div class="versions">
						<div class="seg">
							<button type="button" [class.on]="viewing() === null" (click)="viewing.set(null)">Current · {{ meme().width }}×{{ meme().height }}</button>
							@for (c of candidates(); track c.id) {
								<button type="button" [class.on]="viewing() === c.id" (click)="viewing.set(c.id)">
									New ({{ c.kind === 'web' ? 'online' : 'AI' }}) · {{ c.width }}×{{ c.height }}
								</button>
							}
						</div>
					</div>
				}
				<div class="view">
					@if (hasPrev()) {
						<button type="button" class="nav prev" (click)="go(-1)" aria-label="Previous image (Left arrow)" title="Previous (←)"><wk-icon name="chevron-left" [size]="22" /></button>
					}
					@if (hasNext()) {
						<button type="button" class="nav next" (click)="go(1)" aria-label="Next image (Right arrow)" title="Next (→)"><wk-icon name="chevron-right" [size]="22" /></button>
					}
					<img [src]="shownUrl()" [alt]="meme().title ?? ''" />
				</div>
				<div class="stage-foot row wrap">
					<button type="button" class="primary" (click)="copy()"><wk-icon name="copy" [size]="16" /> Copy image</button>
					<button type="button" (click)="download()"><wk-icon name="download" [size]="16" /> Download</button>
					@if (meme().animated) {
						<span class="small muted">Copy pastes a still frame; Download keeps the animation.</span>
					}
				</div>
			</div>

			<div class="side">
				<div class="side-head">
					<input class="title" placeholder="Untitled" [ngModel]="title()" (ngModelChange)="title.set($event); dirty.set(true)" />
					@if (position()) {
						<span class="small faint pos">{{ position() }}</span>
					}
					<button type="button" class="ghost icon sm" (click)="close()" aria-label="Close"><wk-icon name="x" /></button>
				</div>

				<div class="side-body">
					@if (candidates().length) {
						<section class="review">
							<h3>Better version ready to review</h3>
							<p class="small muted">Compare with the tabs above the image. Your current image stays until you choose to use a new one.</p>
							@for (c of candidates(); track c.id) {
								<div class="cand">
									<button type="button" class="cand-thumb" (click)="viewing.set(c.id)" aria-label="Show this version">
										<img [src]="c.url" alt="" />
									</button>
									<div class="grow small">
										<div class="strong">{{ c.kind === 'web' ? 'Found online' : 'AI enhanced' }} · {{ c.width }}×{{ c.height }} · {{ size(c.bytes) }}</div>
										@if (c.sourcePage || c.sourceUrl) {
											<a [href]="c.sourcePage || c.sourceUrl" target="_blank" rel="noopener noreferrer" class="ellipsis src">{{ host(c.sourcePage || c.sourceUrl) }}</a>
										} @else if (c.kind === 'enhance') {
											<div class="muted">Check any text on the image: AI can warp letters.</div>
										}
										<div class="row actions">
											<button type="button" class="primary sm" (click)="accept(c)" [disabled]="reviewing()">Use this version</button>
											<button type="button" class="ghost sm" (click)="discard(c)" [disabled]="reviewing()">Discard</button>
										</div>
									</div>
								</div>
							}
						</section>
					}

					<section>
						<div class="sec-head">
							<h3>More like this</h3>
							<div class="seg">
								@for (t of similarTabs; track t.by) {
									<button type="button" [class.on]="similarBy() === t.by" (click)="similarBy.set(t.by)" [title]="t.hint">{{ t.label }}</button>
								}
							</div>
						</div>
						@if (similarLoading()) {
							<p class="row small muted"><span class="spinner"></span> Looking…</p>
						} @else {
							@if (similar().length) {
								<div class="similar">
									@for (s of similar(); track s.id) {
										<div class="sim">
											<button
												type="button"
												class="sim-thumb"
												(click)="openOther.emit({ meme: s, list: similar() })"
												[title]="s.matched ? '“' + s.matched + '”' : (s.title ?? '')"
											>
												<img [src]="s.thumbUrl" [alt]="s.title ?? ''" loading="lazy" />
											</button>
											<button type="button" class="sim-copy" [class.done]="copiedId() === s.id" (click)="copyOther(s)">
												{{ copiedId() === s.id ? 'Copied' : 'Copy' }}
											</button>
										</div>
									}
								</div>
							}
							@if (similarNote()) {
								<p class="small muted">{{ similarNote() }}</p>
							}
						}
					</section>

					<section>
						<div class="sec-head">
							<h3>Image quality</h3>
							<span class="small" [class.warn]="meme().lowRes" [class.muted]="!meme().lowRes">
								{{ meme().width }}×{{ meme().height }}{{ meme().lowRes ? ' · low-res' : '' }}
							</span>
						</div>
						@if (improveBusy()) {
							<p class="row small muted">
								<span class="spinner"></span>
								{{ meme().improveStatus === 'queued' ? 'Waiting…' : 'Looking for a better version…' }}
							</p>
						} @else {
							<div class="row wrap">
								<button
									type="button"
									class="sm"
									(click)="improve('web')"
									[disabled]="!canSearch()"
									[title]="canSearch() ? 'Search the internet for a bigger copy of this exact image' : 'Set up reverse image search in Settings first'"
								>
									<wk-icon name="search" [size]="14" /> Find better copy online
								</button>
								<button
									type="button"
									class="sm"
									(click)="improve('enhance')"
									[disabled]="meme().animated"
									[title]="meme().animated ? 'Not available for animated GIFs' : 'Upscale 4x with AI, on this server'"
								>
									<wk-icon name="wand" [size]="14" /> AI enhance
								</button>
							</div>
							@if (meme().improveStatus === 'error' && meme().improveError) {
								<p class="small muted">Last try: {{ meme().improveError }}</p>
							}
						}
					</section>

					<section>
						<div class="sec-head">
							<h3>Descriptions</h3>
							<span class="small muted">{{ lineCount() }} lines</span>
						</div>
						<p class="small muted">One per line. What you'd mean or say by sending it, and when you'd use it.</p>
						<textarea
							class="descs"
							[ngModel]="descriptions()"
							(ngModelChange)="descriptions.set($event); dirty.set(true)"
							placeholder="really?&#10;what did you just say&#10;when someone replies-all to the whole company"
						></textarea>
					</section>

					<section>
						<h3>Tags</h3>
						@if (tags().length) {
							<div class="row wrap tags">
								@for (t of tags(); track t) {
									<span class="chip">
										{{ t }}
										<button type="button" (click)="removeTag(t)" [attr.aria-label]="'Remove ' + t"><wk-icon name="x" [size]="12" /></button>
									</span>
								}
							</div>
						}
						<input
							placeholder="Add tags (Enter or comma)"
							[ngModel]="tagDraft()"
							(ngModelChange)="tagDraft.set($event); $event.includes(',') && addTags()"
							(keydown.enter)="$event.preventDefault(); addTags()"
							(keydown.backspace)="tagDraft() === '' && removeTag(tags()[tags().length - 1])"
							(blur)="addTags()"
						/>
					</section>

					@if (meme().ocrText) {
						<section>
							<h3>Text on the image</h3>
							<p class="ocr muted">{{ meme().ocrText }}</p>
						</section>
					}

					@if (meme().aiStatus === 'error') {
						<div class="alert bad"><wk-icon name="alert-triangle" [size]="16" /> AI: {{ meme().aiError }}</div>
					}
				</div>

				<div class="side-foot row wrap">
					<button type="button" (click)="generate()" [disabled]="aiBusy()">
						@if (aiBusy()) {
							<span class="spinner"></span> Writing…
						} @else {
							<wk-icon name="sparkles" [size]="16" /> AI describe
						}
					</button>
					<button type="button" class="danger" (click)="remove()"><wk-icon name="trash" [size]="16" /> Delete</button>
					<span class="spacer"></span>
					<button type="button" class="primary" (click)="save()" [disabled]="!dirty() || saving()">
						{{ saving() ? 'Saving…' : dirty() ? 'Save' : 'Saved' }}
					</button>
				</div>
			</div>
		</div>
	`,
	styles: `
		.scrim { position: fixed; inset: 0; z-index: 40; background: var(--backdrop); backdrop-filter: blur(4px); animation: wk-fade .15s; }
		.sheet {
			position: fixed; z-index: 50; left: 0; right: 0; top: 24px; bottom: 0; margin: 0 auto; max-width: 1152px;
			display: flex; flex-direction: column; overflow: hidden; background: var(--bg); border: 1px solid var(--line2);
			border-radius: var(--radius-lg) var(--radius-lg) 0 0; box-shadow: var(--shadow-lg); animation: wk-pop .18s var(--ease);
		}
		@media (min-width: 640px) { .sheet { left: 16px; right: 16px; top: 40px; bottom: 40px; border-radius: var(--radius-lg); } }
		@media (min-width: 1024px) { .sheet { flex-direction: row; } }

		.stage {
			position: relative; flex: 1; min-height: 224px; display: flex; flex-direction: column;
			background: repeating-conic-gradient(var(--surface) 0% 25%, var(--sunken) 0% 50%) 0 0 / 24px 24px;
		}
		@media (min-width: 1024px) { .stage { min-height: 0; } }
		.versions { display: flex; justify-content: center; padding: 8px; border-bottom: 1px solid var(--line); background: var(--glass); }
		.versions .seg { flex-wrap: wrap; justify-content: center; }
		.view { position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 16px; }
		.view img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--radius-sm); box-shadow: var(--shadow-lg); }
		.nav {
			position: absolute; top: 50%; z-index: 10; transform: translateY(-50%); width: 44px; height: 44px; padding: 0; border-radius: 50%;
			border: 0; background: rgba(0, 0, 0, .6); color: #fff; backdrop-filter: blur(8px);
		}
		.nav:hover:not(:disabled) { background: var(--accent); color: var(--accent-ink); }
		.nav:active:not(:disabled) { transform: translateY(-50%); }
		.nav.prev { left: 8px; }
		.nav.next { right: 8px; }
		.stage-foot { justify-content: center; padding: 12px; border-top: 1px solid var(--line); background: var(--glass); }

		.side { width: 100%; display: flex; flex-direction: column; background: var(--surface); min-height: 0; }
		@media (min-width: 1024px) { .side { width: 26rem; border-left: 1px solid var(--line); } }
		.side-head { display: flex; align-items: center; gap: 8px; padding: 10px 14px 10px 20px; border-bottom: 1px solid var(--line); }
		.side-head .title { flex: 1; min-width: 0; padding: 4px 0; border-color: transparent; background: transparent; font-size: 18px; font-weight: 650; box-shadow: none; }
		.pos { flex: none; font-variant-numeric: tabular-nums; }
		.side-body { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 24px; }
		.side-body section > * + * { margin-top: 8px; }
		.side-foot { padding: 12px 20px; border-top: 1px solid var(--line); }
		.sec-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
		.seg button { padding: 4px 10px; font-size: 12px; }
		.warn { color: var(--warn); }
		.strong { font-weight: 600; color: var(--ink); }

		.review { border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); background: var(--accent-soft); border-radius: var(--radius-sm); padding: 12px; }
		.review h3 { color: var(--accent); }
		.cand { display: flex; gap: 12px; margin-top: 12px; }
		.cand-thumb { width: 64px; height: 64px; padding: 0; flex: none; overflow: hidden; border-radius: 8px; background: var(--surface2); }
		.cand-thumb img, .sim-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
		.src { display: block; color: var(--muted); }
		.src:hover { color: var(--ink2); }
		.actions { margin-top: 8px; gap: 8px; }

		.similar { display: flex; gap: 8px; overflow-x: auto; margin-left: -20px; margin-right: -20px; padding: 0 20px 4px; }
		.sim { position: relative; flex: none; }
		.sim-thumb { display: block; width: 96px; height: 96px; padding: 0; overflow: hidden; border-radius: var(--radius-sm); background: var(--surface2); }
		.sim-thumb:hover:not(:disabled) { border-color: var(--accent); }
		.sim-copy {
			position: absolute; right: 4px; bottom: 4px; padding: 2px 6px; font-size: 10.5px; font-weight: 650; border-radius: 6px;
			border: 0; background: rgba(0, 0, 0, .7); color: #fff; backdrop-filter: blur(8px);
		}
		.sim-copy:hover:not(:disabled) { background: var(--accent); color: var(--accent-ink); }
		.sim-copy.done, .sim-copy.done:hover:not(:disabled) { background: var(--good); color: #fff; }

		.descs { min-height: 224px; font: 13px/1.85 var(--mono); }
		.tags { gap: 6px; }
		.ocr { white-space: pre-line; font-size: 13.5px; }
	`,
})
export class MemeDetail {
	private readonly api = inject(Api);
	private readonly toasts = inject(Toasts);
	private readonly dialogs = inject(Dialogs);

	readonly meme = input.required<Meme>();
	readonly changed = output<Meme>();
	readonly deleted = output<number>();
	readonly generateRequested = output<number>();
	readonly improveRequested = output<{ id: number; mode: ImproveMode }>();
	/** Whether a reverse image search service is set up. */
	readonly canSearch = input(false);
	/** Previous / next in the list the image was opened from. */
	readonly hasPrev = input(false);
	readonly hasNext = input(false);
	/** e.g. "3 / 40". */
	readonly position = input<string | null>(null);
	readonly navigate = output<-1 | 1>();
	/** Open another meme (from "More like this"); its list becomes the one next / previous move through. */
	readonly openOther = output<{ meme: Meme; list: Meme[] }>();
	readonly closed = output<void>();

	protected readonly title = signal('');
	protected readonly descriptions = signal('');
	protected readonly tagDraft = signal('');
	protected readonly tags = signal<string[]>([]);
	protected readonly dirty = signal(false);
	protected readonly saving = signal(false);
	protected readonly aiBusy = computed(() => ['queued', 'running'].includes(this.meme().aiStatus));
	protected lineCount = () => this.lines().length;

	protected readonly similarTabs: { by: SimilarBy; label: string; hint: string }[] = [
		{ by: 'meaning', label: 'Same vibe', hint: 'Says something similar (from the descriptions)' },
		{ by: 'look', label: 'Same look', hint: 'Same template, character or scene' },
	];
	protected readonly similarBy = signal<SimilarBy>('meaning');
	protected readonly similar = signal<Meme[]>([]);
	protected readonly similarNote = signal<string | null>(null);
	protected readonly similarLoading = signal(false);
	protected readonly copiedId = signal<number | null>(null);
	private similarSeq = 0;

	protected readonly candidates = signal<Candidate[]>([]);
	/** Which version the big image shows: null = current, else a candidate id. */
	protected readonly viewing = signal<number | null>(null);
	protected readonly reviewing = signal(false);
	protected readonly improveBusy = computed(() => ['queued', 'running'].includes(this.meme().improveStatus));
	protected readonly shownUrl = computed(() => {
		const id = this.viewing();
		return (id != null && this.candidates().find((c) => c.id === id)?.url) || this.meme().url;
	});

	constructor() {
		// Refresh the fields when the meme changes (e.g. AI finished), unless the user is editing
		effect(() => {
			const m = this.meme();
			untracked(() => {
				if (this.dirty()) return;
				this.title.set(m.title ?? '');
				this.descriptions.set(m.descriptions.map((d) => d.text).join('\n'));
				this.tags.set([...m.tags]);
			});
		});

		// "More like this" for the meme on screen and the chosen tab
		effect(() => {
			const id = this.meme().id;
			const by = this.similarBy();
			untracked(() => this.loadSimilar(id, by));
		});

		// (Re)load better versions when the meme or its count of them changes
		effect(() => {
			const { id, candidates } = this.meme();
			untracked(() => this.loadCandidates(id, candidates));
		});
	}

	private async loadCandidates(id: number, count: number) {
		if (!count) {
			this.candidates.set([]);
			this.viewing.set(null);
			return;
		}
		try {
			const list = await this.api.candidates(id);
			this.candidates.set(list);
			// Show the newest suggestion straight away, for comparing
			if (list.length && !list.some((c) => c.id === this.viewing())) this.viewing.set(list[0].id);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}

	private async loadSimilar(id: number, by: SimilarBy) {
		const seq = ++this.similarSeq;
		this.similarLoading.set(true);
		try {
			const r = await this.api.similar(id, by);
			if (seq !== this.similarSeq) return; // moved on to another image
			this.similar.set(r.items);
			this.similarNote.set(r.note);
		} catch (e) {
			if (seq === this.similarSeq) this.similarNote.set(errorMessage(e));
		} finally {
			if (seq === this.similarSeq) this.similarLoading.set(false);
		}
	}

	async copyOther(m: Meme) {
		try {
			await copyImage(m.url);
			this.copiedId.set(m.id);
			setTimeout(() => this.copiedId.update((v) => (v === m.id ? null : v)), 1800);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}

	/** Next / previous image; unsaved edits are saved first. */
	async go(dir: -1 | 1) {
		if (dir === -1 ? !this.hasPrev() : !this.hasNext()) return;
		if (this.dirty()) await this.save();
		this.navigate.emit(dir);
	}

	@HostListener('document:keydown', ['$event'])
	onKey(e: KeyboardEvent) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		const t = e.target as HTMLElement | null;
		// Arrow keys move the cursor while typing
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		e.preventDefault();
		this.go(e.key === 'ArrowLeft' ? -1 : 1);
	}

	improve(mode: ImproveMode) {
		this.improveRequested.emit({ id: this.meme().id, mode });
	}

	/** Replacing the image only ever happens here, after the user confirms. */
	async accept(c: Candidate) {
		const m = this.meme();
		const question = `This replaces the current image (${m.width}×${m.height}) with this version (${c.width}×${c.height}). Descriptions and tags stay.`;
		if (!(await this.dialogs.confirm('Use this version?', question, { ok: 'Use this version' }))) return;
		this.reviewing.set(true);
		try {
			const updated = await this.api.acceptCandidate(m.id, c.id);
			this.viewing.set(null);
			this.changed.emit(updated);
			this.toasts.ok('Image replaced');
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		} finally {
			this.reviewing.set(false);
		}
	}

	async discard(c: Candidate) {
		this.reviewing.set(true);
		try {
			const updated = await this.api.discardCandidate(this.meme().id, c.id);
			this.candidates.update((l) => l.filter((x) => x.id !== c.id));
			if (this.viewing() === c.id) this.viewing.set(null);
			this.changed.emit(updated);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		} finally {
			this.reviewing.set(false);
		}
	}

	size(bytes: number) {
		return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}

	host(url: string | null) {
		try {
			return url ? new URL(url).hostname.replace(/^www\./, '') : '';
		} catch {
			return '';
		}
	}

	private lines() {
		return this.descriptions()
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean);
	}

	@HostListener('document:keydown.escape')
	close() {
		// Esc in a confirm dialog answers that dialog; it doesn't also close the image
		if (this.dialogs.current()) return;
		if (this.dirty()) this.save().finally(() => this.closed.emit());
		else this.closed.emit();
	}

	addTags() {
		const add = this.tagDraft()
			.split(',')
			.map((t) => t.trim().toLowerCase().replace(/^#/, ''))
			.filter(Boolean);
		this.tagDraft.set('');
		if (!add.length) return;
		this.tags.update((l) => [...new Set([...l, ...add])]);
		this.dirty.set(true);
	}

	removeTag(t: string | undefined) {
		if (!t) return;
		this.tags.update((l) => l.filter((x) => x !== t));
		this.dirty.set(true);
	}

	async save() {
		this.addTags();
		this.saving.set(true);
		try {
			const m = await this.api.update(this.meme().id, {
				title: this.title().trim() || null,
				descriptions: this.lines(),
				tags: this.tags(),
			});
			this.dirty.set(false);
			this.changed.emit(m);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		} finally {
			this.saving.set(false);
		}
	}

	async generate() {
		if (this.dirty()) await this.save();
		this.generateRequested.emit(this.meme().id);
	}

	async copy() {
		try {
			await copyImage(this.meme().url);
			this.toasts.ok('Copied! Paste it anywhere.');
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}

	download() {
		const m = this.meme();
		const base = (m.title || m.originalName?.replace(/\.[^.]+$/, '') || `meme-${m.id}`).replace(/[^\w\- ]+/g, '').trim();
		downloadImage(m.url, `${base || 'meme'}.${extensionFor(m.mime)}`).catch((e) => this.toasts.bad(errorMessage(e)));
	}

	async remove() {
		if (!(await this.dialogs.confirm('Delete this image?', 'This cannot be undone.', { danger: true, ok: 'Delete' }))) return;
		try {
			await this.api.remove([this.meme().id]);
			this.deleted.emit(this.meme().id);
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}
}
