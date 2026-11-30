import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { Activity } from '../../shared/models/community.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { CommunityService } from '../../shared/services/community.service';

@Component({
  imports: [DatePipe, RouterLink],
  templateUrl: './activity-page.html',
  styleUrl: './activity-page.css',
})
export class ActivityPageComponent {
  private readonly community = inject(CommunityService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  readonly player = inject(AudioPlayerService);
  readonly items = signal<Activity[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly limit = 10;

  constructor() { this.load(); }

  load(): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.request = this.community.activity(this.page(), this.limit).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.pages.set(Math.max(1, response.pages));
        this.total.set(response.total);
        if (this.page() > this.pages()) {
          this.page.set(this.pages());
          this.load();
          return;
        }
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.items.set([]);
        this.loading.set(false);
        this.error.set(error instanceof HttpErrorResponse && error.status === 0
          ? 'Le serveur est injoignable. Réessayez dans un instant.'
          : error instanceof HttpErrorResponse && error.status === 401
            ? 'Votre session a expiré. Reconnectez-vous.'
            : 'Impossible de charger l’activité de vos amis. Réessayez.');
        console.warn('[ActivityPage] Chargement indisponible', { status: error instanceof HttpErrorResponse ? error.status : 'inconnu' });
      },
    });
  }

  go(page: number): void {
    if (this.loading() || page < 1 || page > this.pages()) return;
    this.page.set(page);
    this.load();
  }

  play(activity: Activity): void {
    if (activity.track) this.player.play(activity.track, [activity.track], `activity:${activity.id}`, 'Activité des amis');
  }

  initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words.length ? (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toLocaleUpperCase('fr') : '?';
  }
}
