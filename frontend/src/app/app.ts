import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { OidcSecurityService } from 'angular-auth-oidc-client';
import { map } from 'rxjs';
import { Host, Icon, Theme } from '../wormkit/angular';
import pkg from '../../package.json';

@Component({
	selector: 'md-root',
	imports: [RouterOutlet, RouterLink, RouterLinkActive, Host, Icon],
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		@if (signedIn()) {
			<header class="top">
				<div class="bar">
					<a routerLink="/" class="brand">
						<img src="favicon.svg" alt="" />
						<span class="wordmark">Meme<b>Dex</b></span>
					</a>
					<nav>
						<a routerLink="/" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }" class="btn ghost wide-only">Library</a>
						<a routerLink="/settings" routerLinkActive="on" class="btn ghost">Settings</a>
						<button type="button" class="ghost icon" (click)="theme.toggle()" [attr.aria-label]="theme.isDark() ? 'Light theme' : 'Dark theme'" [title]="theme.isDark() ? 'Light theme' : 'Dark theme'">
							<wk-icon [name]="theme.isDark() ? 'sun' : 'moon'" />
						</button>
						<button type="button" class="ghost" (click)="logout()">Sign out</button>
					</nav>
				</div>
			</header>
		}
		<router-outlet />
		<footer class="ver faint small">MemeDex v{{ version }}</footer>
		<wk-host />
	`,
	styles: `
		.top { position: sticky; top: 0; z-index: 30; border-bottom: 1px solid var(--line); background: var(--glass); backdrop-filter: blur(14px); }
		.bar { max-width: 1280px; margin: 0 auto; height: 56px; display: flex; align-items: center; gap: 4px; padding: 0 16px; }
		.brand { display: flex; align-items: center; gap: 8px; margin-right: auto; text-decoration: none; }
		.brand img { width: 28px; height: 28px; }
		.brand .wordmark { font-size: 20px; }
		nav { display: flex; align-items: center; gap: 4px; }
		nav .btn.on { background: var(--surface2); color: var(--ink); }
		.ver { text-align: center; padding: 8px 0 24px; }
	`,
})
export class App {
	private readonly oidc = inject(OidcSecurityService);
	protected readonly theme = inject(Theme);
	protected readonly version = pkg.version;
	protected readonly signedIn = toSignal(this.oidc.isAuthenticated$.pipe(map((a) => a.isAuthenticated)), {
		initialValue: false,
	});

	logout() {
		this.oidc.logoffAndRevokeTokens().subscribe();
	}
}
