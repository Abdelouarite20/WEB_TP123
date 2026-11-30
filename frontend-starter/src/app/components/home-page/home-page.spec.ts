import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { User } from '../../shared/models/user.model';
import { AuthService } from '../../shared/services/auth.service';
import { HomePageComponent } from './home-page';
import { AudioPlayerService } from '../../shared/services/audio-player.service';

describe('HomePageComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<HomePageComponent>;
  const currentUser = signal<User | null>(null);
  const user: User = {
    id: 'user-test', name: 'Alice', email: 'alice@example.test', createdAt: '2026-01-01T00:00:00.000Z',
  };
  const track = {
    id: 'track-1', title: 'Ma prise guitare', originalName: 'prise.mp3', mimeType: 'audio/mpeg',
    size: 1024, createdAt: '2026-11-01T10:00:00.000Z',
  };
  const page = { items: [track], page: 1, limit: 3, total: 1, pages: 1 };

  beforeEach(() => {
    currentUser.set(user);
    TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: AuthService, useValue: { currentUser } },
        { provide: AudioPlayerService, useValue: { play: vi.fn(), loading: signal<string | null>(null) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    const empty = { items: [], page: 1, limit: 3, total: 0, pages: 1 };
    http.expectOne('/api/tracks/public?page=1&limit=3').flush(empty);
    http.expectOne('/api/tracks/shared?page=1&limit=3').flush(empty);
    http.expectOne('/api/activity?page=1&limit=3').flush(empty);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('demande trois morceaux au serveur et affiche le nom réel avec les pistes reçues', () => {
    const request = http.expectOne('/api/tracks?page=1&limit=3');
    expect(request.request.method).toBe('GET');
    expect(fixture.componentInstance.loading()).toBe(true);
    request.flush(page);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Bonjour, Alice.');
    expect(element.textContent).toContain('Ma prise guitare');
    expect(element.textContent).toContain('prise.mp3');
    expect(element.textContent).toContain('MP3');
    expect(element.querySelector('a.recent-track')?.getAttribute('href')).toBe('/tracks');
    expect(fixture.componentInstance.loading()).toBe(false);
  });

  it('actualise le message de bienvenue après la restauration du profil', () => {
    currentUser.set(null);
    http.expectOne('/api/tracks?page=1&limit=3').flush({ ...page, items: [] });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Bonjour.');
    currentUser.set({ ...user, name: 'Alicia' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Bonjour, Alicia.');
  });

  it('propose un accès à la bibliothèque vide sans créer de faux morceaux', () => {
    http.expectOne('/api/tracks?page=1&limit=3').flush({ ...page, items: [], total: 0 });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Votre premier morceau commence ici.');
    expect(element.textContent).toContain('Ajouter un morceau');
    expect(element.querySelectorAll('.recent-track').length).toBe(0);
    expect(element.querySelector('.empty-library a')?.getAttribute('href')).toBe('/tracks');
  });

  it('affiche une erreur puis charge les morceaux lors d’un nouvel essai', () => {
    http.expectOne('/api/tracks?page=1&limit=3').flush(
      { message: 'Erreur serveur' }, { status: 500, statusText: 'Server Error' },
    );
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Impossible de charger');
    expect(element.textContent).not.toContain('Votre premier morceau commence ici.');
    element.querySelector<HTMLButtonElement>('.home-state button')?.click();
    const retry = http.expectOne('/api/tracks?page=1&limit=3');
    retry.flush(page);
    fixture.detectChanges();
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.textContent).toContain('Ma prise guitare');
  });

  it('annule la requête des derniers morceaux à la destruction', () => {
    const request = http.expectOne('/api/tracks?page=1&limit=3');
    fixture.destroy();
    expect(request.cancelled).toBe(true);
  });

  it('présente uniquement les vrais aperçus communautaires et lance leur lecture', () => {
    http.expectOne('/api/tracks?page=1&limit=3').flush(page);
    fixture.componentInstance.loadCommunity();
    const publicTrack = { ...track, id: 'public-test', title: 'Publication de test', visibility: 'public', ownerName: 'Camille' };
    http.expectOne('/api/tracks/public?page=1&limit=3').flush({ ...page, items: [publicTrack] });
    http.expectOne('/api/tracks/shared?page=1&limit=3').flush({ ...page, items: [] });
    http.expectOne('/api/activity?page=1&limit=3').flush({ ...page, items: [{ id: 'activity-test', type: 'published', actor: { id: 'ami-test', name: 'Camille' }, track: publicTrack, createdAt: track.createdAt }] });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Publication de test');
    expect(element.textContent).toContain('Camille');
    expect(element.querySelector('#home-shared-title')).toBeNull();
    element.querySelector<HTMLButtonElement>('.preview-play')?.click();
    expect(TestBed.inject(AudioPlayerService).play).toHaveBeenCalledWith(publicTrack, [publicTrack], 'discover', 'Découvrir');
  });
});
