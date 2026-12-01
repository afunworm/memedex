import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { OidcSecurityService } from 'angular-auth-oidc-client';

@Component({
	selector: 'md-login',
	changeDetection: ChangeDetectionStrategy.OnPush,
	template: `
		<main class="login">
			<div class="card">
				<img src="favicon.svg" alt="" class="logo" />
				<h1 class="wordmark">Meme<b>Dex</b></h1>
				<p class="muted">Your reaction images, findable in seconds.</p>
				<button type="button" class="primary block" (click)="login()">Sign in</button>
			</div>
		</main>
	`,
	styles: `
		.login { min-height: 100dvh; display: grid; place-items: center; padding: 16px; }
		.card { width: 100%; max-width: 380px; text-align: center; padding: 36px 28px; }
		.logo { display: block; width: 80px; height: 80px; margin: 0 auto; transform: rotate(-6deg); filter: drop-shadow(0 8px 30px var(--accent-glow)); }
		h1 { margin-top: 22px; font-size: 46px; }
		p { margin-top: 10px; }
		button { margin-top: 28px; padding: 12px 14px; font-size: 15px; }
	`,
})
export class LoginPage {
	private readonly oidc = inject(OidcSecurityService);

	login() {
		this.oidc.authorize();
	}
}
