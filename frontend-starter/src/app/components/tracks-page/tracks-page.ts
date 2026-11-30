import { DatePipe } from '@angular/common';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatPaginatorIntl, MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { Subscription, debounceTime, distinctUntilChanged, forkJoin } from 'rxjs';
import { Track, TrackShare, TrackVisibility } from '../../shared/models/track.model';
import { TrackService } from '../../shared/services/track.service';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { CommunityService } from '../../shared/services/community.service';

function frenchPaginator(): MatPaginatorIntl {
  const labels = new MatPaginatorIntl();
  labels.itemsPerPageLabel = 'Pistes par page';
  labels.nextPageLabel = 'Suivant';
  labels.previousPageLabel = 'Précédent';
  labels.firstPageLabel = 'Première page';
  labels.lastPageLabel = 'Dernière page';
  labels.getRangeLabel = (page, size, total) =>
    total === 0 ? 'Aucune piste' : (page * size + 1) + '–' + Math.min((page + 1) * size, total) + ' sur ' + total;
  return labels;
}

@Component({
  imports: [DatePipe, ReactiveFormsModule, MatPaginatorModule, MatSnackBarModule, RouterLink],
  providers: [{ provide: MatPaginatorIntl, useFactory: frenchPaginator }],
  templateUrl: './tracks-page.html',
  styleUrl: './tracks-page.css',
  host: {
    '(document:click)': 'closeMenusOutside($event)',
    '(document:focusin)': 'closeMenusOutside($event)',
    '(document:keydown.escape)': 'closeTrackMenu(true)',
  },
})
export class TracksPageComponent {
  private readonly service = inject(TrackService);
  readonly player = inject(AudioPlayerService);
  private readonly community = inject(CommunityService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly audioInput = viewChild<ElementRef<HTMLInputElement>>('audioInput');
  private readonly uploadDialog = viewChild<ElementRef<HTMLDialogElement>>('uploadDialog');
  private readonly shareDialog = viewChild<ElementRef<HTMLDialogElement>>('shareDialog');
  private listRequest?: Subscription;
  private shareRequest?: Subscription;

  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly limit = signal(5);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly audioUrl = this.player.audioUrl;
  readonly currentTrack = this.player.currentTrack;
  readonly audioLoading = this.player.loading;
  readonly audioError = this.player.error;
  readonly uploadState = signal<'idle' | 'uploading' | 'success' | 'error'>('idle');
  readonly uploading = computed(() => this.uploadState() === 'uploading');
  readonly uploadProgress = signal<number | null>(0);
  readonly uploadError = signal('');
  readonly uploadSuccess = signal('');
  readonly importOpen = signal(false);
  readonly deleting = signal<string[]>([]);
  readonly title = new FormControl('', { nonNullable: true });
  readonly artist = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] });
  readonly visibility = new FormControl<TrackVisibility>('private', { nonNullable: true });
  readonly search = new FormControl('', { nonNullable: true });
  readonly updatingVisibility = signal<string[]>([]);
  readonly downloading = signal<string[]>([]);
  readonly openMenuId = signal<string | null>(null);
  readonly shareOpen = signal(false);
  readonly sharingTrack = signal<Track | null>(null);
  readonly shareLoading = signal(false);
  readonly shareSaving = signal(false);
  readonly shareError = signal('');
  readonly friends = signal<Array<{ id: string; name: string }>>([]);
  readonly activeShares = signal<TrackShare[]>([]);
  readonly selectedShareIds = signal<string[]>([]);
  file?: File;

  constructor() {
    this.load();
    this.search.valueChanges.pipe(debounceTime(250), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => { this.page.set(1); this.load(); },
      error: () => this.error.set('Impossible de rechercher les morceaux. Réessayez.'),
    });
  }

  openImport(): void {
    this.importOpen.set(true);
    const dialog = this.uploadDialog()?.nativeElement;
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  closeImport(): void {
    if (this.uploading()) return;
    this.importOpen.set(false);
    const dialog = this.uploadDialog()?.nativeElement;
    if (!dialog?.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  cancelImport(event: Event): void {
    if (this.uploading()) event.preventDefault();
    else this.importOpen.set(false);
  }

  formatType(mimeType: string): string {
    const formats: Record<string, string> = {
      'audio/mpeg': 'MP3', 'audio/wav': 'WAV', 'audio/x-wav': 'WAV',
      'audio/ogg': 'OGG', 'audio/mp4': 'M4A', 'audio/x-m4a': 'M4A',
    };
    return formats[mimeType] ?? 'Audio';
  }

  coverVariant(id: string): number {
    return Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % 4;
  }

  choose(event: Event): void {
    if (this.uploading()) return;
    this.file = (event.target as HTMLInputElement).files?.[0];
    this.uploadSuccess.set('');
    this.uploadError.set(this.file ? this.validateFile(this.file) : '');
    this.uploadState.set(this.uploadError() ? 'error' : 'idle');
    this.uploadProgress.set(0);
  }

  load(): void {
    this.closeTrackMenu();
    this.listRequest?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.listRequest = this.service.list(this.page(), this.limit(), this.search.value)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.pages.set(Math.max(1, response.pages));
          this.total.set(response.total);
          if (this.page() > this.pages()) {
            this.page.set(this.pages());
            this.load();
            return;
          }
          this.tracks.set(response.items);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.tracks.set([]);
          this.error.set(this.errorMessage(error, 'Impossible de charger les pistes. Réessayez.'));
          this.loading.set(false);
        },
      });
  }

  go(page: number): void {
    if (page < 1 || page > this.pages() || this.loading()) return;
    this.page.set(page);
    this.load();
  }

  changePage(event: PageEvent): void {
    this.limit.set(event.pageSize);
    this.go(event.pageIndex + 1);
  }

  upload(): void {
    if (this.uploading()) return;
    const validation = this.file ? this.validateFile(this.file) : 'Choisissez un fichier audio.';
    this.uploadSuccess.set('');
    this.uploadError.set(validation);
    if (!this.file || validation) {
      this.uploadState.set('error');
      return;
    }
    if (this.artist.invalid) {
      this.uploadError.set('Le nom de l’artiste doit contenir au maximum 120 caractères.');
      this.uploadState.set('error');
      return;
    }

    this.uploadState.set('uploading');
    this.uploadProgress.set(0);
    this.title.disable();
    this.artist.disable();
    this.visibility.disable();
    this.service.upload(this.file, this.title.value.trim() || this.file.name, this.visibility.value, this.artist.value)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (event) => {
          if (event.type === HttpEventType.UploadProgress) {
            this.uploadProgress.set(event.total ? Math.min(100, Math.round(100 * event.loaded / event.total)) : null);
          } else if (event.type === HttpEventType.Response) {
            this.uploadProgress.set(100);
            this.uploadState.set('success');
            this.uploadSuccess.set('Piste importée avec succès.');
            this.title.enable();
            this.title.reset();
            this.artist.enable();
            this.artist.reset();
            this.visibility.enable();
            this.visibility.setValue('private');
            this.file = undefined;
            const input = this.audioInput()?.nativeElement;
            if (input) input.value = '';
            this.page.set(1);
            this.closeImport();
            this.load();
          }
        },
        error: (error: unknown) => {
          this.uploadState.set('error');
          this.uploadError.set(this.errorMessage(error, 'Impossible d’importer ce fichier. Réessayez.'));
          this.title.enable();
          this.artist.enable();
          this.visibility.enable();
        },
      });
  }

  play(track: Track): void {
    this.player.playLibrary(track);
  }

  toggleTrackMenu(id: string, event: Event): void {
    event.preventDefault();
    const wasOpen = this.openMenuId() === id;
    this.closeTrackMenu();
    if (!wasOpen) this.openMenuId.set(id);
  }

  closeMenusOutside(event: Event): void {
    if (!this.openMenuId()) return;
    const target = event.target;
    const menu = target instanceof Element ? target.closest<HTMLDetailsElement>('.track-menu') : null;
    if (menu && this.hostElement.nativeElement.contains(menu) && menu.dataset['menuTrack'] === this.openMenuId()) return;
    this.closeTrackMenu();
  }

  closeTrackMenu(restoreFocus = false): void {
    const id = this.openMenuId();
    if (!id) return;
    const menu = Array.from(this.hostElement.nativeElement.querySelectorAll<HTMLDetailsElement>('.track-menu'))
      .find((element) => element.dataset['menuTrack'] === id);
    if (menu) {
      if (restoreFocus && menu.contains(menu.ownerDocument.activeElement)) menu.querySelector('summary')?.focus();
      menu.open = false;
    }
    this.openMenuId.set(null);
  }

  changeVisibility(track: Track): void {
    this.closeTrackMenu(true);
    if (this.updatingVisibility().includes(track.id)) return;
    const visibility: TrackVisibility = track.visibility === 'public' ? 'private' : 'public';
    this.updatingVisibility.update((ids) => [...ids, track.id]);
    this.service.setVisibility(track.id, visibility).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => {
        this.tracks.update((items) => items.map((item) => item.id === track.id ? updated : item));
        this.updatingVisibility.update((ids) => ids.filter((id) => id !== track.id));
        this.snackBar.open(visibility === 'public' ? 'Morceau publié dans Découvrir.' : 'Le morceau est maintenant privé.', 'Fermer', { duration: 5000 });
      },
      error: (error: unknown) => {
        this.updatingVisibility.update((ids) => ids.filter((id) => id !== track.id));
        this.snackBar.open(this.errorMessage(error, 'Impossible de modifier la visibilité.'), 'Fermer', { duration: 6000 });
      },
    });
  }

  download(track: Track): void {
    this.closeTrackMenu(true);
    if (this.downloading().includes(track.id)) return;
    this.downloading.update((ids) => [...ids, track.id]);
    this.service.download(track.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = track.originalName;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        this.downloading.update((ids) => ids.filter((id) => id !== track.id));
      },
      error: (error: unknown) => {
        this.downloading.update((ids) => ids.filter((id) => id !== track.id));
        this.snackBar.open(this.errorMessage(error, 'Ce morceau ne peut pas être téléchargé ou n’est plus accessible.'), 'Fermer', { duration: 6000 });
      },
    });
  }

  openShares(track: Track): void {
    this.closeTrackMenu(true);
    if (this.shareSaving()) return;
    this.shareRequest?.unsubscribe();
    this.sharingTrack.set(track);
    this.shareOpen.set(true);
    this.shareLoading.set(true);
    this.shareError.set('');
    this.friends.set([]);
    this.activeShares.set([]);
    this.selectedShareIds.set([]);
    const dialog = this.shareDialog()?.nativeElement;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    this.shareRequest = forkJoin({ friends: this.community.listFriends(), shares: this.service.shares(track.id) })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ friends, shares }) => {
          this.friends.set(friends.items);
          this.activeShares.set(shares.items);
          const friendIds = new Set(friends.items.map((friend) => friend.id));
          this.selectedShareIds.set(shares.items.map((item) => item.id).filter((id) => friendIds.has(id)));
          this.shareLoading.set(false);
        },
        error: (error: unknown) => {
          this.shareLoading.set(false);
          this.shareError.set(this.errorMessage(error, 'Impossible de charger les autorisations de partage.'));
        },
      });
  }

  closeShares(): void {
    if (this.shareSaving()) return;
    this.shareRequest?.unsubscribe();
    this.shareOpen.set(false);
    this.shareLoading.set(false);
    const dialog = this.shareDialog()?.nativeElement;
    if (dialog?.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }

  cancelShares(event: Event): void {
    if (this.shareSaving()) event.preventDefault();
    else this.closeShares();
  }

  toggleShare(id: string, event: Event): void {
    if (this.shareSaving()) return;
    const checked = (event.target as HTMLInputElement).checked;
    this.selectedShareIds.update((ids) => checked ? [...new Set([...ids, id])] : ids.filter((item) => item !== id));
  }

  hasShare(id: string): boolean { return this.activeShares().some((share) => share.id === id); }

  saveShares(userIds = this.selectedShareIds()): void {
    const track = this.sharingTrack();
    if (!track || this.shareSaving() || this.shareLoading()) return;
    this.shareSaving.set(true);
    this.shareError.set('');
    this.service.setShares(track.id, userIds).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ items }) => {
        this.activeShares.set(items);
        this.selectedShareIds.set(items.map((item) => item.id));
        this.shareSaving.set(false);
        this.closeShares();
        this.snackBar.open(items.length ? 'Partage avec vos amis enregistré.' : 'Partage avec vos amis arrêté.', 'Fermer', { duration: 5000 });
      },
      error: (error: unknown) => {
        this.shareSaving.set(false);
        this.shareError.set(this.errorMessage(error, 'Impossible d’enregistrer le partage. Vérifiez votre liste d’amis.'));
      },
    });
  }

  delete(track: Track): void {
    this.closeTrackMenu(true);
    if (this.deleting().includes(track.id) || !window.confirm('Supprimer « ' + track.title + ' » ?')) return;
    this.deleting.update((ids) => [...ids, track.id]);
    this.service.delete(track.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.finishDeletion(track.id);
          this.snackBar.open('Piste supprimée.', 'Fermer', { duration: 5000 });
          this.load();
        },
        error: (error: unknown) => {
          this.deleting.update((ids) => ids.filter((id) => id !== track.id));
          const unavailable = error instanceof HttpErrorResponse && (error.status === 404 || error.status === 403);
          this.snackBar.open(unavailable
            ? 'Cette piste n’existe plus ou ne vous appartient pas.'
            : this.errorMessage(error, 'Impossible de supprimer cette piste.'), 'Fermer', { duration: 7000 });
          if (unavailable) this.finishDeletion(track.id);
          this.load();
        },
      });
  }

  formatSize(bytes: number): string {
    return bytes < 1024 * 1024
      ? (bytes / 1024).toFixed(1) + ' Ko'
      : (bytes / (1024 * 1024)).toFixed(1) + ' Mo';
  }

  private validateFile(file: File): string {
    const allowed = ['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/mp4', 'audio/x-m4a'];
    if (!allowed.includes(file.type)) return 'Format refusé. Choisissez un fichier MP3, WAV, OGG ou M4A.';
    if (file.size === 0) return 'Le fichier audio est vide.';
    if (file.size > 25 * 1024 * 1024) return 'Le fichier dépasse la limite de 25 Mo.';
    return '';
  }

  private finishDeletion(id: string): void {
    this.deleting.update((ids) => ids.filter((current) => current !== id));
    this.player.removeTrack(id);
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 0) return 'Le serveur est injoignable. Vérifiez votre connexion et réessayez.';
    if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    const body: unknown = error.error;
    return body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
      ? body.message : fallback;
  }
}
