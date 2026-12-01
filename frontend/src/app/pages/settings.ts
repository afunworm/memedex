import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Api, errorMessage, Settings } from '../api';
import { Toasts } from '../../wormkit/angular';

@Component({
	selector: 'md-settings',
	imports: [FormsModule],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<main class="page narrow">
			<div class="page-head">
				<div>
					<h1>Settings</h1>
					<p class="sub">These are yours alone. Nobody else using MemeDex sees your key or your images.</p>
				</div>
			</div>

			@if (s(); as s) {
				<section class="card">
					<h2>Claude API key</h2>
					<p class="sub">
						Used to write descriptions and tags, and to suggest replies. Create one at
						<a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a>.
						It's stored encrypted on the server and is never sent back to your browser.
					</p>

					@if (s.encryptionProblem) {
						<p class="alert bad">Keys can't be saved: {{ s.encryptionProblem }}. Ask whoever runs MemeDex to set it.</p>
					}
					@if (s.apiKeyProblem) {
						<p class="alert warn">{{ s.apiKeyProblem }}</p>
					}

					<div class="status">
						@if (s.hasApiKey && !s.apiKeyProblem) {
							<span class="chip good">Saved · ends in …{{ s.apiKeyHint }}</span>
						} @else if (!s.hasApiKey) {
							<span class="chip">Not set</span>
						}
					</div>

					<form class="key-form" (ngSubmit)="saveKey()">
						<input
							class="mono"
							type="password"
							name="apiKey"
							autocomplete="off"
							aria-label="Claude API key"
							[placeholder]="s.hasApiKey ? 'Enter a new key to replace it' : 'sk-ant-…'"
							[(ngModel)]="apiKey"
						/>
						<button class="primary" type="submit" [disabled]="!apiKey().trim() || busy()">Save key</button>
					</form>

					@if (s.hasApiKey) {
						<div class="row wrap actions">
							<button type="button" (click)="test()" [disabled]="busy()">Test key</button>
							<button type="button" class="danger" (click)="removeKey()" [disabled]="busy()">Remove key</button>
						</div>
					}
				</section>

				<section class="card">
					<h2>Reverse image search</h2>
					<p class="sub">
						Optional. Used by "Find a better copy online" to look for bigger versions of low-res images. Paid per search, billed
						to your account with the service. Found copies are only offered for review; nothing is replaced without your OK.
					</p>
					<div class="options two">
						@for (p of s.searchProviders; track p.id) {
							<label class="option" [class.on]="p.id === s.search.provider">
								<input type="radio" name="searchProvider" [checked]="p.id === s.search.provider" (change)="saveProvider(p.id)" />
								<span>{{ p.label }}</span>
							</label>
						}
					</div>
					@if (searchProvider(); as p) {
						<p class="hint">
							{{ p.keyHelp }}.
							@if (p.id === 'serpapi') {
								Google fetches the image from MemeDex, so this needs MemeDex to be reachable from the internet.
							}
						</p>
						@if (s.search.keyProblem) {
							<p class="alert warn">{{ s.search.keyProblem }}</p>
						}
						<div class="status">
							@if (s.search.hasKey && !s.search.keyProblem) {
								<span class="chip good">Saved · ends in …{{ s.search.keyHint }}</span>
							} @else if (!s.search.hasKey) {
								<span class="chip">Not set</span>
							}
						</div>
						<form class="key-form" (ngSubmit)="saveSearchKey()">
							<input
								class="mono"
								type="password"
								name="searchKey"
								autocomplete="off"
								[attr.aria-label]="p.label + ' API key'"
								[placeholder]="s.search.hasKey ? 'Enter a new key to replace it' : p.label + ' API key'"
								[(ngModel)]="searchKey"
							/>
							<button class="primary" type="submit" [disabled]="!searchKey().trim() || busy()">Save key</button>
						</form>
						@if (s.search.hasKey) {
							<div class="row wrap actions">
								<button type="button" (click)="testSearch()" [disabled]="busy()">Test key</button>
								<button type="button" class="danger" (click)="removeSearchKey()" [disabled]="busy()">Remove key</button>
							</div>
						}
					}
				</section>

				<section class="card">
					<h2>Model</h2>
					<p class="sub">Billed to your key. Opus gives the best descriptions; Haiku is much cheaper for large libraries.</p>
					<div class="options">
						@for (m of s.models; track m.id) {
							<label class="option" [class.on]="m.id === s.model">
								<input type="radio" name="model" [checked]="m.id === s.model" (change)="saveModel(m.id)" />
								<span>{{ m.label }}</span>
								<code class="faint small id">{{ m.id }}</code>
							</label>
						}
					</div>
				</section>
			} @else {
				<p class="row muted"><span class="spinner"></span> Loading…</p>
			}
		</main>
	`,
	styles: `
		.alert { margin-bottom: 14px; }
		.status { margin-bottom: 12px; }
		.key-form { display: flex; gap: 8px; }
		.key-form button { flex: none; }
		@media (max-width: 640px) { .key-form { flex-direction: column; } }
		.actions { margin-top: 14px; }
		.hint { font-size: 12px; color: var(--muted); margin: 12px 0; line-height: 1.45; }
		.options { display: grid; gap: 8px; }
		.options.two { grid-template-columns: 1fr 1fr; }
		@media (max-width: 640px) { .options.two { grid-template-columns: 1fr; } }
		.option {
			display: flex; align-items: center; gap: 12px; margin: 0; padding: 12px 16px; cursor: pointer;
			font-weight: 500; font-size: 13.5px; color: var(--ink);
			border: 1px solid var(--line); border-radius: var(--radius-sm); transition: border-color .14s, background .14s;
		}
		.option:hover { border-color: var(--line2); }
		.option.on { border-color: var(--accent); background: var(--accent-soft); }
		.option .id { margin-left: auto; }
	`,
})
export class SettingsPage implements OnInit {
	private readonly api = inject(Api);
	private readonly toasts = inject(Toasts);
	protected readonly s = signal<Settings | null>(null);
	protected readonly busy = signal(false);
	protected readonly apiKey = signal('');
	protected readonly searchKey = signal('');
	protected readonly searchProvider = computed(() => {
		const s = this.s();
		return s?.searchProviders.find((p) => p.id === s.search.provider) ?? null;
	});

	async ngOnInit() {
		try {
			this.s.set(await this.api.settings());
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		}
	}

	private async run(fn: () => Promise<void>) {
		this.busy.set(true);
		try {
			await fn();
		} catch (e) {
			this.toasts.bad(errorMessage(e));
		} finally {
			this.busy.set(false);
		}
	}

	saveKey() {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ apiKey: this.apiKey().trim() }));
			this.apiKey.set('');
			this.toasts.ok('Key saved');
			const r = await this.api.testSettings();
			if (!r.ok) this.toasts.bad(r.error ?? 'The key did not work');
		});
	}

	removeKey() {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ apiKey: '' }));
			this.toasts.ok('Key removed');
		});
	}

	test() {
		return this.run(async () => {
			const r = await this.api.testSettings();
			if (r.ok) this.toasts.ok(`Works with ${r.model}`);
			else this.toasts.bad(r.error ?? 'The key did not work');
		});
	}

	saveProvider(searchProvider: string) {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ searchProvider }));
		});
	}

	saveSearchKey() {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ searchApiKey: this.searchKey().trim() }));
			this.searchKey.set('');
			const r = await this.api.testSearch();
			if (r.ok) this.toasts.ok(`Key saved. ${r.message ?? ''}`);
			else this.toasts.bad(`Key saved, but: ${r.error ?? 'it did not work'}`);
		});
	}

	removeSearchKey() {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ searchApiKey: '' }));
			this.toasts.ok('Key removed');
		});
	}

	testSearch() {
		return this.run(async () => {
			const r = await this.api.testSearch();
			if (r.ok) this.toasts.ok(r.message ?? 'Works');
			else this.toasts.bad(r.error ?? 'The key did not work');
		});
	}

	saveModel(model: string) {
		return this.run(async () => {
			this.s.set(await this.api.saveSettings({ model }));
		});
	}
}
