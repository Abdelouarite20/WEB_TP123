import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Page } from '../../shared/models/page.model';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { AuthService } from '../../shared/services/auth.service';
import { TrackService } from '../../shared/services/track.service';
import { DiscoverPageComponent } from './discover-page';

describe('DiscoverPageComponent', () => {
  let fixture: ComponentFixture<DiscoverPageComponent>;
  let queries: Array<{ page: number; limit: number; search: string; response: Subject<Page<Track>> }>;
  let downloadResponse: Subject<Blob>;
  const track: Track = { id: 'public-1', title: 'Prise publiée de test', artist: 'Artiste de test', ownerName: 'Alice', originalName: 'prise.wav', mimeType: 'audio/wav', size: 100, visibility: 'public', createdAt: '2026-11-01T10:00:00Z', publishedAt: '2026-11-03T10:00:00Z' };
  const page: Page<Track> = { items: [track], page: 1, limit: 12, total: 1, pages: 1 };
  const api = { discover: vi.fn(), download: vi.fn() };
  const player = { currentTrack: signal<Track | null>(null), loading: signal<string | null>(null), play: vi.fn(), removeTrack: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    queries = [];
    downloadResponse = new Subject<Blob>();
    api.discover.mockReset().mockImplementation((number: number, limit: number, search: string) => {
      const response = new Subject<Page<Track>>();
      queries.push({ page: number, limit, search, response });
      return response;
    });
    api.download.mockReset().mockReturnValue(downloadResponse);
    player.play.mockClear();
    player.removeTrack.mockClear();
    player.currentTrack.set(null);
    player.loading.set(null);
    TestBed.configureTestingModule({ imports: [DiscoverPageComponent], providers: [provideRouter([]),
      { provide: TrackService, useValue: api }, { provide: AudioPlayerService, useValue: player },
      { provide: AuthService, useValue: { token: signal(null) } },
    ] });
    fixture = TestBed.createComponent(DiscoverPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.destroy(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('charge nouveautés et catalogue public puis affiche les données reçues sans exiger un compte', () => {
    expect(api.discover).toHaveBeenNthCalledWith(1, 1, 6, '');
    expect(api.discover).toHaveBeenNthCalledWith(2, 1, 12, '');
    queries[0].response.next(page);
    queries[1].response.next(page);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Les morceaux publics sont ouverts à tous.');
    expect(element.querySelector('.music-card')?.textContent).toContain('Artiste de test');
    expect(element.querySelector('.publisher')?.textContent).toContain('Alice');
    expect(element.querySelector('.music-card time')?.textContent).toContain('03/11/2026');
  });

  it('annule une recherche précédente et revient en première page avec le terme saisi', () => {
    queries[0].response.next(page);
    queries[1].response.next({ ...page, total: 30, pages: 3 });
    fixture.componentInstance.changePage({ pageIndex: 1, pageSize: 12, length: 30 });
    expect(queries[2].page).toBe(2);
    fixture.componentInstance.search.setValue('  guitare  ');
    vi.advanceTimersByTime(251);
    expect(queries[2].response.observed).toBe(false);
    expect(queries[3].page).toBe(1);
    expect(queries[3].search).toBe('guitare');
    queries[3].response.next({ ...page, items: [], total: 0 });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Aucun morceau trouvé');
    expect((fixture.nativeElement as HTMLElement).querySelector('.newest-section')).toBeNull();
  });

  it('donne au lecteur la sélection publique correspondant au bouton choisi', () => {
    queries[0].response.next(page);
    queries[1].response.next(page);
    fixture.detectChanges();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.music-card .track-play')!.click();
    expect(player.play).toHaveBeenCalledWith(track, [track], 'discover', 'Découvrir');
    fixture.componentInstance.play(track, true);
    expect(player.play).toHaveBeenLastCalledWith(track, [track], 'discover', 'Nouveautés');
  });

  it('affiche une erreur publique et permet de réessayer sans inventer de morceaux', () => {
    queries[0].response.next({ ...page, items: [], total: 0 });
    queries[1].response.error(new HttpErrorResponse({ status: 500 }));
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.catalog-section [role="alert"]')?.textContent).toContain('Impossible de charger');
    expect(element.querySelectorAll('.music-card')).toHaveLength(0);
    element.querySelector<HTMLButtonElement>('.catalog-section .inline-error button')!.click();
    queries[2].response.next(page);
    fixture.detectChanges();
    expect(element.querySelectorAll('.music-card')).toHaveLength(1);
  });

  it('télécharge par Blob, empêche les doubles demandes et révoque l’URL temporaire', () => {
    const create = vi.fn().mockReturnValue('blob:download');
    const revoke = vi.fn();
    const OriginalURL = URL;
    vi.stubGlobal('URL', class extends OriginalURL { static override createObjectURL = create; static override revokeObjectURL = revoke; });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fixture.componentInstance.download(track);
    fixture.componentInstance.download(track);
    expect(api.download).toHaveBeenCalledTimes(1);
    downloadResponse.next(new Blob(['audio'], { type: 'audio/wav' }));
    expect(click).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith('blob:download');
    expect(fixture.componentInstance.downloading()).toEqual([]);
  });

  it('annule tous les chargements à la destruction et conserve une erreur de téléchargement compréhensible', () => {
    fixture.componentInstance.download(track);
    downloadResponse.error(new HttpErrorResponse({ status: 404 }));
    fixture.detectChanges();
    expect(player.removeTrack).toHaveBeenCalledWith(track.id);
    expect(fixture.componentInstance.downloadError()).toContain('accès a changé');
    fixture.destroy();
    expect(queries.every((query) => !query.response.observed)).toBe(true);
  });
});
