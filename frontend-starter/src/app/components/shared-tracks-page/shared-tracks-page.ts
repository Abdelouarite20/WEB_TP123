import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatPaginatorIntl, MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { RouterLink } from '@angular/router';
import { debounceTime, distinctUntilChanged, Subscription } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { TrackService } from '../../shared/services/track.service';

function frenchPaginator(): MatPaginatorIntl {
  const labels = new MatPaginatorIntl();
  labels.itemsPerPageLabel = 'Morceaux par page';
  labels.nextPageLabel = 'Suivant';
  labels.previousPageLabel = 'Précédent';
  labels.getRangeLabel = (page, size, total) => total === 0 ? 'Aucun morceau' : `${page * size + 1}–${Math.min((page + 1) * size, total)} sur ${total}`;
  return labels;
}

@Component({
  imports: [DatePipe, ReactiveFormsModule, MatPaginatorModule, RouterLink],
  providers: [{ provide: MatPaginatorIntl, useFactory: frenchPaginator }],
  templateUrl: './shared-tracks-page.html',
  styleUrl: './shared-tracks-page.css',
})
export class SharedTracksPageComponent {
  private readonly service = inject(TrackService);
  private readonly destroyRef = inject(DestroyRef);
  private listRequest?: Subscription;
  readonly player = inject(AudioPlayerService);
  readonly search = new FormControl('', { nonNullable: true });
  readonly query = signal('');
  readonly tracks = signal<Track[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly downloadError = signal('');
  readonly downloading = signal<string[]>([]);
  readonly page = signal(1);
  readonly limit = 10;
  readonly total = signal(0);

  constructor() {
    this.search.valueChanges.pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.page.set(1); this.load(); },
      error: () => this.error.set('La recherche est indisponible. Actualisez la page.'),
    });
    this.load();
  }

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.query.set(this.search.value.trim());
    this.listRequest = this.service.shared(this.page(), this.limit, this.query()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.total.set(response.total);
        const last = Math.max(1, response.pages);
        if (this.page() > last) { this.page.set(last); this.load(); return; }
        this.tracks.set(response.items);
        this.loading.set(false);
      },
      error: (error: unknown) => { this.tracks.set([]); this.loading.set(false); this.error.set(this.message(error, 'Impossible de charger les morceaux partagés. Réessayez.')); },
    });
  }

  changePage(event: PageEvent): void {
    if (this.loading()) return;
    this.page.set(event.pageIndex + 1);
    this.load();
  }

  play(track: Track): void {
    this.player.play(track, this.tracks(), 'shared', 'Partagés avec moi');
  }

  download(track: Track): void {
    if (this.downloading().includes(track.id)) return;
    this.downloadError.set('');
    this.downloading.update((ids) => [...ids, track.id]);
    this.service.download(track.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        this.downloading.update((ids) => ids.filter((id) => id !== track.id));
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = track.originalName;
        try { document.body.append(link); link.click(); }
        finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
      },
      error: (error: unknown) => {
        this.downloading.update((ids) => ids.filter((id) => id !== track.id));
        if (error instanceof HttpErrorResponse && [403, 404].includes(error.status)) {
          this.player.removeTrack(track.id);
          this.tracks.update((items) => items.filter((item) => item.id !== track.id));
          this.total.update((total) => Math.max(0, total - 1));
        }
        this.downloadError.set(this.message(error, 'Impossible de télécharger ce morceau. Réessayez.'));
      },
    });
  }

  coverVariant(id: string): number {
    return Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % 4;
  }

  private message(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse && error.status === 0) return 'Le serveur est injoignable. Réessayez dans un instant.';
    if (error instanceof HttpErrorResponse && error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    if (error instanceof HttpErrorResponse && [403, 404].includes(error.status)) return 'Le partage de ce morceau n’est plus disponible. Son propriétaire a peut-être retiré votre accès.';
    return fallback;
  }
}
