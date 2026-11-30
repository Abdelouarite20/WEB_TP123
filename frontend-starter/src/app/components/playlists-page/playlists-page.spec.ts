import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Playlist, PlaylistDetail } from '../../shared/models/playlist.model';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { PlaylistsPageComponent } from './playlists-page';

describe('PlaylistsPageComponent', () => {
  let fixture: ComponentFixture<PlaylistsPageComponent>;
  let component: PlaylistsPageComponent;
  let http: HttpTestingController;
  const date = '2026-11-28T10:00:00.000Z';
  const first: Track = { id: 'track-1', title: 'Prise 1', originalName: 'prise-1.mp3', mimeType: 'audio/mpeg', size: 1024, createdAt: date };
  const second: Track = { ...first, id: 'track-2', title: 'Prise 2', originalName: 'prise-2.mp3' };
  const playlist: Playlist = { id: 'playlist-1', name: 'Session guitare', trackIds: [first.id], createdAt: date, updatedAt: date };
  const detail: PlaylistDetail = { ...playlist, tracks: [first] };
  const shuffle = signal(false);
  const player = {
    currentTrack: signal<Track | null>(null), loading: signal<string | null>(null),
    contextId: signal(''), shuffle, play: vi.fn(), updateQueue: vi.fn(), stop: vi.fn(),
    toggleShuffle: vi.fn(() => shuffle.update((value) => !value)),
  };

  beforeEach(() => {
    player.currentTrack.set(null);
    player.loading.set(null);
    player.contextId.set('');
    player.shuffle.set(false);
    player.play.mockClear();
    player.updateQueue.mockClear();
    player.stop.mockClear();
    player.toggleShuffle.mockClear();
    TestBed.configureTestingModule({
      imports: [PlaylistsPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AudioPlayerService, useValue: player }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PlaylistsPageComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    fixture.destroy();
    http.verify({ ignoreCancelled: true });
    vi.restoreAllMocks();
  });

  function loadDetail(value: PlaylistDetail = detail): void {
    http.expectOne('/api/playlists').flush({ items: [value] });
    http.expectOne(`/api/playlists/${value.id}`).flush(value);
    fixture.detectChanges();
  }

  it('crée une playlist nommée sans accepter un nom vide ni une double soumission', () => {
    http.expectOne('/api/playlists').flush({ items: [] });
    fixture.detectChanges();
    component.openCreate();
    component.createName.setValue('   ');
    component.createPlaylist();
    expect(component.createName.invalid).toBe(true);
    http.expectNone('/api/playlists');
    component.createName.setValue('  Mes essais  ');
    component.createPlaylist();
    component.createPlaylist();
    const request = http.expectOne('/api/playlists');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'Mes essais' });
    expect(component.saving()).toBe(true);
    const created = { ...playlist, name: 'Mes essais', trackIds: [] };
    request.flush(created, { status: 201, statusText: 'Created' });
    http.expectOne('/api/playlists/playlist-1').flush({ ...created, tracks: [] });
    fixture.detectChanges();
    expect(component.detail()?.name).toBe('Mes essais');
    expect(component.createOpen()).toBe(false);
    expect(component.saving()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Playlist créée.');
  });

  it('affiche les morceaux dans l’ordre conservé par la playlist', () => {
    loadDetail({ ...playlist, trackIds: [second.id, first.id], tracks: [second, first] });
    const titles = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.playlist-track .track-copy strong')).map((item) => item.textContent);
    expect(titles).toEqual(['Prise 2', 'Prise 1']);
    expect(component.detail()?.tracks).toEqual([second, first]);
  });

  it('ajoute un morceau au-delà de la première page de bibliothèque et garde l’ordre existant', () => {
    loadDetail();
    component.openAddTracks();
    const library = Array.from({ length: 7 }, (_, index) => ({ ...first, id: `track-${index + 1}`, title: `Prise ${index + 1}` }));
    const request = http.expectOne('/api/tracks/queue');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.keys()).toEqual([]);
    request.flush({ items: library });
    fixture.detectChanges();
    expect(component.availableTracks().length).toBe(6);
    const checkboxes = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('.track-checkbox input');
    checkboxes[5].click();
    component.addSelectedTracks();
    const patch = http.expectOne('/api/playlists/playlist-1');
    expect(patch.request.body).toEqual({ trackIds: ['track-1', 'track-7'] });
    patch.flush({ ...playlist, trackIds: ['track-1', 'track-7'] });
    expect(component.detail()?.tracks.map((track) => track.id)).toEqual(['track-1', 'track-7']);
    expect(component.adding()).toBe(false);
    expect(player.updateQueue).toHaveBeenCalledWith([first, library[6]], 'playlist:playlist-1', playlist.name);
  });

  it('retire un morceau de la playlist sans appeler la suppression de fichier', () => {
    loadDetail({ ...playlist, trackIds: [first.id, second.id], tracks: [first, second] });
    component.removeTrack(first);
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ trackIds: [second.id] });
    request.flush({ ...playlist, trackIds: [second.id] });
    expect(component.detail()?.tracks).toEqual([second]);
    expect(player.updateQueue).toHaveBeenCalledWith([second], 'playlist:playlist-1', playlist.name);
    http.expectNone((candidate) => candidate.method === 'DELETE');
  });

  it('enregistre le nouvel ordre quand un morceau remonte dans la playlist', () => {
    loadDetail({ ...playlist, trackIds: [first.id, second.id], tracks: [first, second] });
    component.moveTrack(1, -1);
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.body).toEqual({ trackIds: [second.id, first.id] });
    request.flush({ ...playlist, trackIds: [second.id, first.id] });
    expect(component.detail()?.tracks).toEqual([second, first]);
    component.moveTrack(0, -1);
    http.expectNone('/api/playlists/playlist-1');
  });

  it('conserve la playlist et permet de réessayer après un refus de renommage', () => {
    loadDetail();
    component.openRename();
    component.renameName.setValue('Nouveau nom');
    component.renamePlaylist();
    http.expectOne('/api/playlists/playlist-1').flush({ message: 'Modification refusée' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(component.saving()).toBe(false);
    expect(component.renameOpen()).toBe(true);
    expect(component.detail()?.name).toBe(playlist.name);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Modification refusée');
    component.renamePlaylist();
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.body).toEqual({ name: 'Nouveau nom' });
    request.flush({ ...playlist, name: 'Nouveau nom' });
    expect(component.detail()?.name).toBe('Nouveau nom');
    expect(component.renameOpen()).toBe(false);
  });

  it('ne supprime rien après annulation et préserve une lecture venant de la bibliothèque', () => {
    loadDetail();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    component.deletePlaylist();
    http.expectNone('/api/playlists/playlist-1');
    confirm.mockReturnValue(true);
    player.contextId.set('library');
    component.deletePlaylist();
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(component.playlists()).toEqual([]);
    expect(component.detail()).toBeNull();
    expect(player.stop).not.toHaveBeenCalled();
    http.expectNone((candidate) => candidate.url.startsWith('/api/tracks'));
  });

  it('arrête la lecture si la playlist en cours est supprimée', () => {
    loadDetail();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    player.contextId.set('playlist:playlist-1');
    component.deletePlaylist();
    http.expectOne('/api/playlists/playlist-1').flush(null, { status: 204, statusText: 'No Content' });
    expect(player.stop).toHaveBeenCalledOnce();
  });

  it('ignore les anciennes sélections et annule un chargement de bibliothèque abandonné', () => {
    const other = { ...playlist, id: 'playlist-2', name: 'Autre session' };
    http.expectOne('/api/playlists').flush({ items: [playlist, other] });
    const oldRequest = http.expectOne('/api/playlists/playlist-1');
    component.selectPlaylist(other);
    expect(oldRequest.cancelled).toBe(true);
    http.expectOne('/api/playlists/playlist-2').flush({ ...other, tracks: [first] });
    component.openAddTracks();
    const library = http.expectOne('/api/tracks/queue');
    component.selectPlaylist(playlist);
    expect(library.cancelled).toBe(true);
    http.expectOne('/api/playlists/playlist-1').flush(detail);
    expect(component.detail()?.id).toBe(playlist.id);
    expect(component.adding()).toBe(false);
  });

  it('lance la bonne file et choisit un premier morceau aléatoire quand ce mode est actif', () => {
    loadDetail({ ...playlist, trackIds: [first.id, second.id], tracks: [first, second] });
    component.playAll();
    expect(player.play).toHaveBeenLastCalledWith(first, [first, second], 'playlist:playlist-1', playlist.name);
    player.toggleShuffle();
    vi.spyOn(Math, 'random').mockReturnValue(.9);
    component.playAll();
    expect(player.play).toHaveBeenLastCalledWith(second, [first, second], 'playlist:playlist-1', playlist.name);
  });

  it('explique un échec de chargement sans afficher un faux état vide et permet un nouvel essai', () => {
    http.expectOne('/api/playlists').flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Impossible de charger vos playlists');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Créer ma première playlist');
    component.loadPlaylists();
    http.expectOne('/api/playlists').flush({ items: [] });
    fixture.detectChanges();
    expect(component.listError()).toBe('');
    expect(component.playlists()).toEqual([]);
  });

  it('annule le chargement à la destruction de la page', () => {
    const request = http.expectOne('/api/playlists');
    fixture.destroy();
    expect(request.cancelled).toBe(true);
  });
});
