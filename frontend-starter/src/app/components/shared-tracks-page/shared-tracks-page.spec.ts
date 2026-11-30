import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Page } from '../../shared/models/page.model';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { TrackService } from '../../shared/services/track.service';
import { SharedTracksPageComponent } from './shared-tracks-page';

describe('SharedTracksPageComponent', () => {
  let fixture: ComponentFixture<SharedTracksPageComponent>;
  let queries: Array<{ page: number; limit: number; search: string; response: Subject<Page<Track>> }>;
  let downloadResponse: Subject<Blob>;
  const track: Track = { id: 'shared-1', title: 'Prise partagée de test', ownerName: 'Alice', artist: 'Artiste de test', originalName: 'prise.wav', mimeType: 'audio/wav', size: 100, visibility: 'private', createdAt: '2026-11-01T10:00:00Z' };
  const page: Page<Track> = { items: [track], page: 1, limit: 10, total: 1, pages: 1 };
  const api = { shared: vi.fn(), download: vi.fn() };
  const player = { currentTrack: signal<Track | null>(null), loading: signal<string | null>(null), play: vi.fn(), removeTrack: vi.fn(), updateQueue: vi.fn() };

  beforeEach(() => {
    vi.useFakeTimers();
    queries = [];
    downloadResponse = new Subject<Blob>();
    api.shared.mockReset().mockImplementation((number: number, limit: number, search: string) => {
      const response = new Subject<Page<Track>>();
      queries.push({ page: number, limit, search, response });
      return response;
    });
    api.download.mockReset().mockReturnValue(downloadResponse);
    player.play.mockClear(); player.removeTrack.mockClear(); player.updateQueue.mockClear();
    player.currentTrack.set(null); player.loading.set(null);
    TestBed.configureTestingModule({ imports: [SharedTracksPageComponent], providers: [provideRouter([]),
      { provide: TrackService, useValue: api }, { provide: AudioPlayerService, useValue: player },
    ] });
    fixture = TestBed.createComponent(SharedTracksPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.destroy(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('affiche les morceaux reçus et leur propriétaire sans action réservée au propriétaire', () => {
    expect(api.shared).toHaveBeenCalledWith(1, 10, '');
    queries[0].response.next(page); fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Partagé par Alice');
    expect(element.textContent).toContain('Partage privé');
    expect(element.querySelector('.delete-button, .visibility-select, .share-button')).toBeNull();
    element.querySelector<HTMLButtonElement>('.track-play')!.click();
    expect(player.play).toHaveBeenCalledWith(track, [track], 'shared', 'Partagés avec moi');
  });

  it('identifie un morceau public partagé sans le présenter comme privé', () => {
    const publicTrack: Track = { ...track, visibility: 'public', title: 'Publication partagée de test' };
    queries[0].response.next({ ...page, items: [publicTrack] });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const row = element.querySelector<HTMLElement>('.shared-track')!;
    expect(row.textContent).toContain('Publication partagée de test');
    expect(row.textContent).toContain('Partagé par Alice');
    expect(row.querySelector('.share-note')?.textContent?.trim()).toBe('Partage public');
    expect(row.textContent).not.toContain('Partage privé');
    expect(row.querySelector('.delete-button, .visibility-select, .share-button')).toBeNull();
    row.querySelector<HTMLButtonElement>('.track-play')!.click();
    expect(player.play).toHaveBeenCalledWith(publicTrack, [publicTrack], 'shared', 'Partagés avec moi');
    row.querySelector<HTMLButtonElement>('.download-button')!.click();
    expect(api.download).toHaveBeenCalledWith(publicTrack.id);
  });

  it('pagine et recherche côté serveur sans interrompre le lecteur au changement de page', () => {
    queries[0].response.next({ ...page, total: 25, pages: 3 });
    fixture.componentInstance.changePage({ pageIndex: 1, pageSize: 10, length: 25 });
    expect(queries[1].page).toBe(2);
    fixture.componentInstance.search.setValue('  prise  '); vi.advanceTimersByTime(251);
    expect(queries[1].response.observed).toBe(false);
    expect(queries[2].page).toBe(1); expect(queries[2].search).toBe('prise');
    queries[2].response.next(page); fixture.detectChanges();
    expect(player.updateQueue).not.toHaveBeenCalled();
  });

  it('propose de retrouver ses amis lorsque la liste reçue est vide', () => {
    queries[0].response.next({ ...page, items: [], total: 0 }); fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="status"]')?.textContent).toContain('Les belles découvertes se partagent.');
    expect(element.querySelector('a[href="/friends"]')).not.toBeNull();
  });

  it('retire un partage révoqué après refus du téléchargement et nettoie le lecteur concerné', () => {
    queries[0].response.next(page); fixture.detectChanges();
    fixture.componentInstance.download(track); fixture.componentInstance.download(track);
    expect(api.download).toHaveBeenCalledOnce();
    downloadResponse.error(new HttpErrorResponse({ status: 404 })); fixture.detectChanges();
    expect(fixture.componentInstance.tracks()).toEqual([]);
    expect(fixture.componentInstance.total()).toBe(0);
    expect(player.removeTrack).toHaveBeenCalledWith(track.id);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('retiré votre accès');
  });

  it('permet de réessayer une liste en erreur et annule la requête à la destruction', () => {
    queries[0].response.error(new HttpErrorResponse({ status: 500 })); fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Impossible de charger');
    element.querySelector<HTMLButtonElement>('.shared-state button')!.click();
    expect(queries).toHaveLength(2);
    fixture.destroy(); expect(queries[1].response.observed).toBe(false);
  });
});
