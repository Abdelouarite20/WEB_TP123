import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { Playlist, PlaylistChanges, PlaylistDetail } from '../../shared/models/playlist.model';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { PlaylistService } from '../../shared/services/playlist.service';
import { TrackService } from '../../shared/services/track.service';

@Component({
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  templateUrl: './playlists-page.html',
  styleUrl: './playlists-page.css',
})
export class PlaylistsPageComponent {
  private readonly playlistsService = inject(PlaylistService);
  private readonly tracksService = inject(TrackService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly createInput = viewChild<ElementRef<HTMLInputElement>>('createInput');
  private readonly createTrigger = viewChild<ElementRef<HTMLButtonElement>>('createTrigger');
  private listRequest?: Subscription;
  private detailRequest?: Subscription;
  private catalogRequest?: Subscription;
  readonly player = inject(AudioPlayerService);

  readonly playlists = signal<Playlist[]>([]);
  readonly listLoading = signal(false);
  readonly listError = signal('');
  readonly selectedId = signal<string | null>(null);
  readonly detail = signal<PlaylistDetail | null>(null);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly saving = signal(false);
  readonly actionError = signal('');
  readonly success = signal('');
  readonly createOpen = signal(false);
  readonly renameOpen = signal(false);
  readonly adding = signal(false);
  readonly catalog = signal<Track[]>([]);
  readonly catalogLoading = signal(false);
  readonly catalogError = signal('');
  readonly search = signal('');
  readonly checkedIds = signal<string[]>([]);
  readonly createName = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(80)] });
  readonly renameName = new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(80)] });
  readonly availableTracks = computed(() => {
    const existing = new Set(this.detail()?.trackIds ?? []);
    const term = this.search().trim().toLocaleLowerCase('fr');
    return this.catalog().filter((track) => !existing.has(track.id) && (!term || `${track.title} ${track.originalName}`.toLocaleLowerCase('fr').includes(term)));
  });

  constructor() {
    this.loadPlaylists();
  }

  loadPlaylists(): void {
    if (this.saving()) return;
    this.listRequest?.unsubscribe();
    this.listLoading.set(true);
    this.listError.set('');
    this.listRequest = this.playlistsService.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ items }) => {
        this.playlists.set(items);
        this.listLoading.set(false);
        const selected = items.find((playlist) => playlist.id === this.selectedId()) ?? items[0];
        if (selected) this.selectPlaylist(selected);
        else { this.selectedId.set(null); this.detail.set(null); }
      },
      error: (error: unknown) => {
        this.listLoading.set(false);
        this.listError.set(this.errorMessage(error, 'Impossible de charger vos playlists. Réessayez.'));
      },
    });
  }

  selectPlaylist(playlist: Playlist): void {
    if (this.saving()) return;
    this.detailRequest?.unsubscribe();
    this.cancelAdd();
    this.selectedId.set(playlist.id);
    this.detail.set(null);
    this.detailLoading.set(true);
    this.detailError.set('');
    this.actionError.set('');
    this.renameOpen.set(false);
    this.detailRequest = this.playlistsService.get(playlist.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (detail) => {
        if (this.selectedId() !== playlist.id) return;
        this.detail.set(detail);
        this.renameName.reset(detail.name);
        this.detailLoading.set(false);
      },
      error: (error: unknown) => {
        if (this.selectedId() !== playlist.id) return;
        this.detailLoading.set(false);
        this.detailError.set(this.errorMessage(error, 'Impossible de charger cette playlist. Réessayez.'));
      },
    });
  }

  retryDetail(): void {
    const selected = this.playlists().find((playlist) => playlist.id === this.selectedId());
    if (selected) this.selectPlaylist(selected);
  }

  openCreate(): void {
    if (this.saving()) return;
    this.createOpen.set(true);
    this.actionError.set('');
    setTimeout(() => this.createInput()?.nativeElement.focus());
  }

  closeCreate(): void {
    if (this.saving()) return;
    this.createOpen.set(false);
    this.createTrigger()?.nativeElement.focus();
  }

  createPlaylist(): void {
    if (this.saving() || this.listLoading()) return;
    this.createName.setValue(this.createName.value.trim());
    this.createName.markAsTouched();
    if (this.createName.invalid) return;
    this.saving.set(true);
    this.actionError.set('');
    this.success.set('');
    this.playlistsService.create(this.createName.value).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (playlist) => {
        this.playlists.update((items) => [playlist, ...items]);
        this.saving.set(false);
        this.createOpen.set(false);
        this.createName.reset();
        this.success.set('Playlist créée. Ajoutez les morceaux de votre choix.');
        this.selectPlaylist(playlist);
      },
      error: (error: unknown) => this.failMutation(error, 'Impossible de créer la playlist. Réessayez.'),
    });
  }

  openRename(): void {
    const detail = this.detail();
    if (!detail || this.saving()) return;
    this.renameName.reset(detail.name);
    this.renameOpen.set(true);
    this.actionError.set('');
  }

  renamePlaylist(): void {
    this.renameName.setValue(this.renameName.value.trim());
    this.renameName.markAsTouched();
    if (this.renameName.invalid) return;
    this.saveChanges({ name: this.renameName.value }, undefined, 'Playlist renommée.', () => this.renameOpen.set(false));
  }

  deletePlaylist(): void {
    const detail = this.detail();
    if (!detail || this.saving() || !window.confirm(`Supprimer « ${detail.name} » ? Les morceaux resteront dans votre bibliothèque.`)) return;
    this.saving.set(true);
    this.actionError.set('');
    this.success.set('');
    this.playlistsService.delete(detail.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (this.player.contextId() === `playlist:${detail.id}`) this.player.stop();
        this.playlists.update((items) => items.filter((playlist) => playlist.id !== detail.id));
        this.saving.set(false);
        this.selectedId.set(null);
        this.detail.set(null);
        this.cancelAdd();
        this.success.set('Playlist supprimée. Vos morceaux sont conservés.');
        const next = this.playlists()[0];
        if (next) this.selectPlaylist(next);
      },
      error: (error: unknown) => this.failMutation(error, 'Impossible de supprimer la playlist. Réessayez.'),
    });
  }

  openAddTracks(): void {
    const detail = this.detail();
    if (!detail || this.saving()) return;
    this.adding.set(true);
    this.checkedIds.set([]);
    this.search.set('');
    this.catalogLoading.set(true);
    this.catalogError.set('');
    this.catalogRequest?.unsubscribe();
    this.catalogRequest = this.tracksService.queue().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ items }) => {
        if (this.selectedId() !== detail.id || !this.adding()) return;
        this.catalog.set(items);
        this.catalogLoading.set(false);
      },
      error: (error: unknown) => {
        if (this.selectedId() !== detail.id || !this.adding()) return;
        this.catalogLoading.set(false);
        this.catalogError.set(this.errorMessage(error, 'Impossible de charger votre bibliothèque. Réessayez.'));
      },
    });
  }

  cancelAdd(): void {
    if (this.saving()) return;
    this.catalogRequest?.unsubscribe();
    this.adding.set(false);
    this.catalogLoading.set(false);
    this.checkedIds.set([]);
    this.search.set('');
    this.catalogError.set('');
  }

  changeSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  toggleTrack(id: string, event: Event): void {
    if (this.saving()) return;
    const checked = (event.target as HTMLInputElement).checked;
    this.checkedIds.update((ids) => checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id));
  }

  addSelectedTracks(): void {
    const detail = this.detail();
    if (!detail || this.saving()) return;
    const existing = new Set(detail.tracks.map((track) => track.id));
    const chosen = new Set(this.checkedIds());
    const additions = this.catalog().filter((track) => chosen.has(track.id) && !existing.has(track.id));
    if (!additions.length) return;
    const tracks = [...detail.tracks, ...additions];
    this.saveChanges({ trackIds: tracks.map((track) => track.id) }, tracks, 'Morceaux ajoutés à la playlist.', () => this.cancelAdd());
  }

  removeTrack(track: Track): void {
    const tracks = this.detail()?.tracks.filter((item) => item.id !== track.id);
    if (!tracks || this.saving()) return;
    this.saveChanges({ trackIds: tracks.map((item) => item.id) }, tracks, 'Morceau retiré de la playlist. Le fichier est conservé.');
  }

  moveTrack(index: number, direction: -1 | 1): void {
    const detail = this.detail();
    const destination = index + direction;
    if (!detail || this.saving() || index < 0 || index >= detail.tracks.length || destination < 0 || destination >= detail.tracks.length) return;
    const tracks = [...detail.tracks];
    [tracks[index], tracks[destination]] = [tracks[destination], tracks[index]];
    this.saveChanges({ trackIds: tracks.map((track) => track.id) }, tracks, 'Ordre de lecture mis à jour.');
  }

  playAll(): void {
    const tracks = this.detail()?.tracks ?? [];
    if (!tracks.length) return;
    this.playTrack(tracks[this.player.shuffle() ? Math.floor(Math.random() * tracks.length) : 0]);
  }

  playTrack(track: Track): void {
    const detail = this.detail();
    if (detail) this.player.play(track, detail.tracks, `playlist:${detail.id}`, detail.name);
  }

  coverVariant(id: string): number {
    return Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0) % 4;
  }

  private saveChanges(changes: PlaylistChanges, tracks: Track[] | undefined, message: string, afterSuccess?: () => void): void {
    const detail = this.detail();
    if (!detail || this.saving()) return;
    this.saving.set(true);
    this.actionError.set('');
    this.success.set('');
    this.playlistsService.update(detail.id, changes).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (playlist) => {
        const candidates = new Map((tracks ?? detail.tracks).map((track) => [track.id, track]));
        const updated = { ...playlist, tracks: playlist.trackIds.map((id) => candidates.get(id)).filter((track): track is Track => Boolean(track)) };
        this.playlists.update((items) => items.map((item) => item.id === playlist.id ? playlist : item));
        this.detail.set(updated);
        this.renameName.reset(playlist.name);
        this.player.updateQueue(updated.tracks, `playlist:${playlist.id}`, playlist.name);
        this.saving.set(false);
        this.success.set(message);
        afterSuccess?.();
      },
      error: (error: unknown) => this.failMutation(error, 'Impossible de modifier la playlist. Réessayez.'),
    });
  }

  private failMutation(error: unknown, fallback: string): void {
    this.saving.set(false);
    this.actionError.set(this.errorMessage(error, fallback));
    console.warn('[PlaylistsPage] Modification refusée', { status: error instanceof HttpErrorResponse ? error.status : 'inconnu' });
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 0) return 'Le serveur est injoignable. Réessayez dans un instant.';
    if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    if (error.status === 404) return 'Cette playlist ou ce morceau n’est plus disponible. Actualisez vos playlists.';
    const body: unknown = error.error;
    return body && typeof body === 'object' && 'message' in body && typeof body.message === 'string' ? body.message : fallback;
  }
}
