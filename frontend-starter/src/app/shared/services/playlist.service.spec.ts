import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Playlist, PlaylistDetail } from '../models/playlist.model';
import { PlaylistService } from './playlist.service';

describe('PlaylistService', () => {
  let service: PlaylistService;
  let http: HttpTestingController;
  const playlist: Playlist = { id: 'playlist-1', name: 'Session guitare', trackIds: [], createdAt: '2026-11-28T10:00:00.000Z', updatedAt: '2026-11-28T10:00:00.000Z' };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(PlaylistService);
  });

  afterEach(() => http.verify());

  it('charge les playlists personnelles puis les morceaux ordonnés d’une playlist', () => {
    let list: Playlist[] = [];
    let detail: PlaylistDetail | undefined;
    service.list().subscribe((response) => list = response.items);
    const request = http.expectOne('/api/playlists');
    expect(request.request.method).toBe('GET');
    request.flush({ items: [playlist] });
    expect(list).toEqual([playlist]);
    service.get(playlist.id).subscribe((response) => detail = response);
    const get = http.expectOne('/api/playlists/playlist-1');
    expect(get.request.method).toBe('GET');
    get.flush({ ...playlist, tracks: [] });
    expect(detail?.tracks).toEqual([]);
  });

  it('crée une playlist avec uniquement le nom demandé', () => {
    let result: Playlist | undefined;
    service.create('Ma session').subscribe((response) => result = response);
    const request = http.expectOne('/api/playlists');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'Ma session' });
    request.flush({ ...playlist, name: 'Ma session' }, { status: 201, statusText: 'Created' });
    expect(result?.name).toBe('Ma session');
  });

  it('envoie le nouvel ordre et le nom par PATCH sans supprimer les fichiers', () => {
    service.update(playlist.id, { name: 'À travailler', trackIds: ['track-2', 'track-1'] }).subscribe();
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ name: 'À travailler', trackIds: ['track-2', 'track-1'] });
    request.flush({ ...playlist, name: 'À travailler', trackIds: ['track-2', 'track-1'] });
    http.expectNone((candidate) => candidate.url.startsWith('/api/tracks'));
  });

  it('supprime la playlist avec DELETE et accepte une réponse sans contenu', () => {
    let deleted = false;
    service.delete(playlist.id).subscribe(() => deleted = true);
    const request = http.expectOne('/api/playlists/playlist-1');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(deleted).toBe(true);
  });
});
