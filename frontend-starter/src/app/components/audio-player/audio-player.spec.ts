import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from '../../shared/models/track.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { AudioPlayerComponent } from './audio-player';

describe('AudioPlayerComponent', () => {
  let fixture: ComponentFixture<AudioPlayerComponent>;
  const player = {
    currentTrack: signal<Track | null>(null), loading: signal<string | null>(null), error: signal(''),
    contextLabel: signal('Ma bibliothèque'), shuffle: signal(false), playing: signal(false),
    elapsed: signal(12), duration: signal(65), volume: signal(0.8),
    canNext: signal(true), canPrevious: signal(false),
    toggleShuffle: vi.fn(), togglePlayback: vi.fn(), next: vi.fn(), previous: vi.fn(), stop: vi.fn(), seek: vi.fn(), setVolume: vi.fn(),
  };

  beforeEach(() => {
    player.currentTrack.set(null);
    player.loading.set(null);
    player.error.set('');
    player.shuffle.set(false);
    player.playing.set(false);
    TestBed.configureTestingModule({ imports: [AudioPlayerComponent], providers: [{ provide: AudioPlayerService, useValue: player }] });
    fixture = TestBed.createComponent(AudioPlayerComponent);
    fixture.detectChanges();
  });

  afterEach(() => { fixture.destroy(); vi.clearAllMocks(); });

  it('reste discret tant qu’aucune écoute n’a commencé', () => {
    expect((fixture.nativeElement as HTMLElement).querySelector('.global-player')).toBeNull();
  });

  it('présente le titre et délègue les contrôles, l’aléatoire et les positions réelles', () => {
    player.currentTrack.set({ id: 'track', title: 'Prise de test', originalName: 'prise.wav', mimeType: 'audio/wav', size: 10, createdAt: '2026-01-01' });
    player.shuffle.set(true);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Prise de test');
    expect(element.textContent).toContain('0:12');
    expect(element.textContent).toContain('1:05');
    const shuffle = element.querySelector<HTMLButtonElement>('[aria-label="Lecture aléatoire"]')!;
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    shuffle.click();
    expect(player.toggleShuffle).toHaveBeenCalledOnce();
    element.querySelector<HTMLButtonElement>('[aria-label="Morceau suivant"]')!.click();
    expect(player.next).toHaveBeenCalledOnce();
    expect(element.querySelector<HTMLButtonElement>('[aria-label="Morceau précédent"]')!.disabled).toBe(true);
    const seek = element.querySelector<HTMLInputElement>('[aria-label="Position dans le morceau"]')!;
    seek.value = '25';
    seek.dispatchEvent(new Event('input', { bubbles: true }));
    expect(player.seek).toHaveBeenCalledWith(25);
    const volume = element.querySelector<HTMLInputElement>('.volume-control input')!;
    volume.value = '0.2';
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    expect(player.setVolume).toHaveBeenCalledWith(0.2);
  });

  it('affiche une erreur accessible et permet de fermer le lecteur', () => {
    player.error.set('Lecture indisponible.');
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Lecture indisponible.');
    element.querySelector<HTMLButtonElement>('[aria-label="Arrêter et fermer le lecteur"]')!.click();
    expect(player.stop).toHaveBeenCalledOnce();
  });
});
