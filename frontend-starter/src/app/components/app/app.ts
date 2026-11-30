import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../shared/services/auth.service';
import { AudioPlayerComponent } from '../audio-player/audio-player';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, AudioPlayerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
  host: { '(document:keydown.escape)': 'closeMenu()' },
})
export class AppComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuToggle');
  private readonly sidebar = viewChild<ElementRef<HTMLElement>>('sidebar');
  readonly menuOpen = signal(false);
  readonly profileError = signal(false);
  readonly initials = computed(() => {
    const names = this.auth.currentUser()?.name.trim().split(/\s+/).filter(Boolean) ?? [];
    return names.length ? (names[0][0] + (names.length > 1 ? names[names.length - 1][0] : '')).toLocaleUpperCase('fr') : 'GPC';
  });

  constructor() {
    effect((onCleanup) => {
      const token = this.auth.token();
      untracked(() => {
        this.closeMenu();
        this.profileError.set(false);
        if (!token || this.auth.currentUser()) return;
        const request = this.auth.profile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
          next: () => console.debug('[App] Profil de la session restauré'),
          error: () => this.profileError.set(Boolean(this.auth.token())),
        });
        onCleanup(() => request.unsubscribe());
      });
    });
  }

  toggleMenu(): void { this.menuOpen.update((open) => !open); }
  closeMenu(): void {
    if (this.menuOpen() && this.sidebar()?.nativeElement.contains(document.activeElement)) {
      this.menuButton()?.nativeElement.focus();
    }
    this.menuOpen.set(false);
  }

  logout(): void {
    this.closeMenu();
    this.auth.logout();
    void this.router.navigateByUrl('/login');
  }
}
