import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription, catchError, forkJoin, of } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import { AuthService } from '../../shared/services/auth.service';
import { TrackService } from '../../shared/services/track.service';
import { CommunityService } from '../../shared/services/community.service';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { Activity } from '../../shared/models/community.model';

@Component({
  imports: [DatePipe, RouterLink],
  templateUrl: './home-page.html',
  styleUrl: './home-page.css',
})
export class HomePageComponent {
  private readonly auth = inject(AuthService);
  private readonly tracksService = inject(TrackService);
  private readonly community = inject(CommunityService);
  readonly player = inject(AudioPlayerService);
  private readonly destroyRef = inject(DestroyRef);
  private recentRequest?: Subscription;
  private communityRequest?: Subscription;

  readonly name = computed(() => this.auth.currentUser()?.name.trim() || '');
  readonly tracks = signal<Track[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly publicTracks = signal<Track[]>([]);
  readonly sharedTracks = signal<Track[]>([]);
  readonly activities = signal<Activity[]>([]);
  readonly communityLoading = signal(false);
  readonly communityError = signal('');

  constructor() {
    this.loadRecent();
    this.loadCommunity();
  }

  loadCommunity(): void {
    this.communityRequest?.unsubscribe();
    this.communityLoading.set(true);
    this.communityError.set('');
    const emptyTracks = { items: [] as Track[], page: 1, limit: 3, total: 0, pages: 1 };
    const emptyActivity = { items: [] as Activity[], page: 1, limit: 3, total: 0, pages: 1 };
    const unavailable = () => this.communityError.set('Certains aperçus n’ont pas pu être chargés. Vous pouvez réessayer ou ouvrir les espaces correspondants.');
    this.communityRequest = forkJoin({
      publicTracks: this.tracksService.discover(1, 3).pipe(catchError(() => { unavailable(); return of(emptyTracks); })),
      sharedTracks: this.tracksService.shared(1, 3).pipe(catchError(() => { unavailable(); return of(emptyTracks); })),
      activities: this.community.activity(1, 3).pipe(catchError(() => { unavailable(); return of(emptyActivity); })),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.publicTracks.set(result.publicTracks.items);
        this.sharedTracks.set(result.sharedTracks.items);
        this.activities.set(result.activities.items);
        this.communityLoading.set(false);
      },
      error: () => { unavailable(); this.communityLoading.set(false); },
    });
  }

  playPreview(track: Track, shared = false): void {
    this.player.play(track, shared ? this.sharedTracks() : this.publicTracks(), shared ? 'shared' : 'discover', shared ? 'Partagés avec moi' : 'Découvrir');
  }

  activityText(activity: Activity): string {
    return activity.type === 'published' ? 'a publié un morceau' : activity.type === 'shared' ? 'a partagé un morceau avec vous' : 'fait maintenant partie de vos amis';
  }

  loadRecent(): void {
    this.recentRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.recentRequest = this.tracksService.list(1, 3)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.tracks.set(page.items);
          this.loading.set(false);
          console.debug('[HomePage] Derniers morceaux chargés', page.items.length);
        },
        error: (error: unknown) => {
          this.tracks.set([]);
          this.loading.set(false);
          this.error.set(error instanceof HttpErrorResponse && error.status === 0
            ? 'Le serveur est injoignable. Réessayez dans un instant.'
            : error instanceof HttpErrorResponse && error.status === 401
              ? 'Votre session a expiré. Reconnectez-vous.'
              : 'Impossible de charger vos derniers morceaux. Réessayez.');
          console.warn('[HomePage] Échec du chargement des derniers morceaux', {
            status: error instanceof HttpErrorResponse ? error.status : 'inconnu',
          });
        },
      });
  }

  coverVariant(id: string): number {
    return Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % 4;
  }

  format(track: Track): string {
    const formats: Record<string, string> = {
      'audio/mpeg': 'MP3',
      'audio/wav': 'WAV',
      'audio/x-wav': 'WAV',
      'audio/ogg': 'OGG',
      'audio/mp4': 'M4A',
      'audio/x-m4a': 'M4A',
    };
    return formats[track.mimeType] || 'AUDIO';
  }
}
