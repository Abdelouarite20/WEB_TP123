import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Activity } from '../../shared/models/community.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { ActivityPageComponent } from './activity-page';

describe('ActivityPageComponent', () => {
  let fixture: ComponentFixture<ActivityPageComponent>;
  let http: HttpTestingController;
  const player = { loading: signal<string | null>(null), play: vi.fn() };
  const activity: Activity = {
    id: 'activity-test', type: 'published', actor: { id: 'alice-test', name: 'Alice Martin' },
    track: { id: 'track-test', title: 'Prise de test', originalName: 'prise.wav', mimeType: 'audio/wav', size: 1024, createdAt: '2026-11-01T10:00:00.000Z' },
    createdAt: '2026-11-01T10:00:00.000Z',
  };
  const page = { items: [activity], page: 1, limit: 10, total: 1, pages: 1 };

  beforeEach(() => {
    player.loading.set(null);
    player.play.mockClear();
    TestBed.configureTestingModule({
      imports: [ActivityPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AudioPlayerService, useValue: player }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ActivityPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.destroy(); http.verify({ ignoreCancelled: true }); });

  it('affiche les activités renvoyées et transmet une lecture au lecteur global', () => {
    const request = http.expectOne('/api/activity?page=1&limit=10');
    expect(request.request.method).toBe('GET');
    request.flush(page);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Alice Martin');
    expect(element.textContent).toContain('a publié un morceau.');
    expect(element.textContent).toContain('Prise de test');
    element.querySelector<HTMLButtonElement>('.activity-play')?.click();
    expect(player.play).toHaveBeenCalledWith(activity.track, [activity.track], 'activity:activity-test', 'Activité des amis');
  });

  it('utilise la pagination serveur et refuse de dépasser la dernière page', () => {
    http.expectOne('/api/activity?page=1&limit=10').flush({ ...page, total: 11, pages: 2 });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    element.querySelector<HTMLButtonElement>('.feed-pagination button:last-child')?.click();
    const next = http.expectOne('/api/activity?page=2&limit=10');
    next.flush({ ...page, page: 2, total: 11, pages: 2 });
    fixture.detectChanges();
    expect(fixture.componentInstance.page()).toBe(2);
    expect(element.querySelector<HTMLButtonElement>('.feed-pagination button:last-child')?.disabled).toBe(true);
    fixture.componentInstance.go(3);
    http.expectNone('/api/activity?page=3&limit=10');
  });

  it('présente une activité vide sans inventer de morceaux', () => {
    http.expectOne('/api/activity?page=1&limit=10').flush({ ...page, items: [], total: 0 });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Votre cercle est encore au calme.');
    expect(element.querySelector('.activity-row')).toBeNull();
    expect(element.querySelector('a[href="/friends"]')).not.toBeNull();
  });

  it('affiche une erreur et recharge l’activité lors d’un nouvel essai', () => {
    http.expectOne('/api/activity?page=1&limit=10').flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Impossible de charger');
    expect(element.textContent).not.toContain('Votre cercle est encore au calme.');
    element.querySelector<HTMLButtonElement>('.feed-state button')?.click();
    http.expectOne('/api/activity?page=1&limit=10').flush(page);
    fixture.detectChanges();
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.textContent).toContain('Prise de test');
  });

  it('annule une requête d’activité en cours lors de la sortie de page', () => {
    const request = http.expectOne('/api/activity?page=1&limit=10');
    fixture.destroy();
    expect(request.cancelled).toBe(true);
  });
});
