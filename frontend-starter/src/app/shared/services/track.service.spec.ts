import { provideHttpClient, HttpEventType } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TrackService } from './track.service';
import { Track } from '../models/track.model';

describe('TrackService', () => {
  let service: TrackService;
  let http: HttpTestingController;
  const track: Track = {
    id: 'track-1', title: 'Blues', originalName: 'blues.mp3',
    mimeType: 'audio/mpeg', size: 1024, createdAt: '2026-11-01T10:00:00.000Z',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(TrackService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('transmet page et limit au serveur et renvoie la page reçue', () => {
    const response = { items: [track], page: 3, limit: 5, total: 11, pages: 3 };
    let result: unknown;
    service.list(3, 5).subscribe((value) => result = value);
    const request = http.expectOne('/api/tracks?page=3&limit=5');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('page')).toBe('3');
    expect(request.request.params.get('limit')).toBe('5');
    request.flush(response);
    expect(result).toEqual(response);
  });

  it('envoie uniquement audio et title dans le multipart et observe la progression', () => {
    const file = new File(['audio'], 'blues.mp3', { type: 'audio/mpeg' });
    const events: number[] = [];
    service.upload(file, 'Blues').subscribe((event) => events.push(event.type));
    const request = http.expectOne('/api/tracks');
    expect(request.request.method).toBe('POST');
    expect(request.request.reportUploadProgress).toBe(true);
    const body = request.request.body as FormData;
    expect(Array.from(body.keys())).toEqual(['audio', 'title']);
    expect(body.get('audio')).toBe(file);
    expect(body.get('title')).toBe('Blues');
    expect(request.request.headers.has('Content-Type')).toBe(false);
    request.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 100 });
    request.flush(track, { status: 201, statusText: 'Created' });
    expect(events).toContain(HttpEventType.UploadProgress);
    expect(events.at(-1)).toBe(HttpEventType.Response);
  });

  it('récupère un Blob uniquement pour la piste demandée', () => {
    const blob = new Blob(['audio'], { type: 'audio/mpeg' });
    let result: Blob | undefined;
    service.audio(track.id).subscribe((value) => result = value);
    const request = http.expectOne('/api/tracks/track-1/audio');
    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');
    request.flush(blob);
    expect(result).toBe(blob);
  });

  it('récupère la file complète de métadonnées sans charger les fichiers audio', () => {
    let result: Track[] = [];
    service.queue().subscribe((response) => result = response.items);
    const request = http.expectOne('/api/tracks/queue');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.keys()).toEqual([]);
    request.flush({ items: [track] });
    expect(result).toEqual([track]);
    http.expectNone('/api/tracks/track-1/audio');
  });

  it('supprime la piste avec DELETE et accepte la réponse 204', () => {
    let completed = false;
    service.delete(track.id).subscribe(() => completed = true);
    const request = http.expectOne('/api/tracks/track-1');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(completed).toBe(true);
  });

  it('recherche dans la bibliothèque personnelle avec la pagination conservée', () => {
    service.list(2, 5, '  guitare  ').subscribe();
    const request = http.expectOne('/api/tracks?page=2&limit=5&search=guitare');
    expect(request.request.method).toBe('GET');
    request.flush({ items: [], page: 2, limit: 5, total: 0, pages: 1 });
  });

  it('distingue découverte publique et partages reçus dans les requêtes', () => {
    service.discover(1, 12, 'Blues').subscribe();
    http.expectOne('/api/tracks/public?page=1&limit=12&search=Blues').flush({ items: [] });
    service.shared(2, 10, 'session').subscribe();
    http.expectOne('/api/tracks/shared?page=2&limit=10&search=session').flush({ items: [] });
  });

  it('envoie le choix de visibilité et l’artiste facultatif à l’import', () => {
    const file = new File(['audio'], 'session.mp3', { type: 'audio/mpeg' });
    service.upload(file, 'Session', 'public', '  Artiste de test  ').subscribe();
    const request = http.expectOne('/api/tracks');
    const body = request.request.body as FormData;
    expect(body.get('visibility')).toBe('public');
    expect(body.get('artist')).toBe('Artiste de test');
    expect(request.request.reportUploadProgress).toBe(true);
    request.flush(track, { status: 201, statusText: 'Created' });
  });

  it('modifie uniquement la visibilité et remplace les autorisations explicites de partage', () => {
    service.setVisibility(track.id, 'public').subscribe();
    const visibility = http.expectOne('/api/tracks/track-1/visibility');
    expect(visibility.request.method).toBe('PATCH');
    expect(visibility.request.body).toEqual({ visibility: 'public' });
    visibility.flush({ ...track, visibility: 'public' });
    service.shares(track.id).subscribe();
    http.expectOne('/api/tracks/track-1/shares').flush({ items: [] });
    service.setShares(track.id, ['friend-test']).subscribe();
    const sharing = http.expectOne('/api/tracks/track-1/shares');
    expect(sharing.request.method).toBe('PUT');
    expect(sharing.request.body).toEqual({ userIds: ['friend-test'] });
    sharing.flush({ items: [] });
  });

  it('demande un téléchargement binaire via HttpClient', () => {
    service.download(track.id).subscribe();
    const request = http.expectOne('/api/tracks/track-1/download');
    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['audio'], { type: 'audio/mpeg' }));
  });
});
