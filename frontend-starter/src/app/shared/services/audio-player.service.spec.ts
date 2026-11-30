import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from '../models/track.model';
import { AudioPlayerService } from './audio-player.service';
import { AuthService } from './auth.service';
import { TrackService } from './track.service';

const audioElements: FakeAudio[] = [];
class FakeAudio extends EventTarget {
  src = '';
  preload = '';
  volume = 1;
  duration = 30;
  currentTime = 0;
  ended = false;
  paused = true;
  constructor() { super(); audioElements.push(this); }
  play(): Promise<void> { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
  pause(): void { this.paused = true; this.dispatchEvent(new Event('pause')); }
  load(): void { }
  removeAttribute(name: string): void { if (name === 'src') this.src = ''; }
}

describe('AudioPlayerService', () => {
  let service: AudioPlayerService;
  let queueRequests: Subject<{ items: Track[] }>[];
  let audioRequests: Array<{ id: string; response: Subject<Blob> }>;
  const token = signal<string | null>('session-test');
  const tracks: Track[] = Array.from({ length: 7 }, (_, index) => ({
    id: 'track-' + index, title: 'Piste ' + index, originalName: index + '.mp3',
    mimeType: 'audio/mpeg', size: 1024, createdAt: '2026-11-01T10:00:00.000Z',
  }));
  const blob = new Blob(['audio'], { type: 'audio/mpeg' });
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();
  const api = { queue: vi.fn(), audio: vi.fn() };
  const latestAudio = () => audioElements[audioElements.length - 1];
  const respondAudio = () => audioRequests[audioRequests.length - 1].response.next(blob);

  beforeEach(() => {
    token.set('session-test');
    queueRequests = [];
    audioRequests = [];
    audioElements.length = 0;
    createObjectURL.mockReset().mockImplementation(() => 'blob:audio-' + audioRequests.length);
    revokeObjectURL.mockReset();
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    api.queue.mockReset().mockImplementation(() => {
      const response = new Subject<{ items: Track[] }>();
      queueRequests.push(response);
      return response;
    });
    api.audio.mockReset().mockImplementation((id: string) => {
      const response = new Subject<Blob>();
      audioRequests.push({ id, response });
      return response;
    });
    TestBed.configureTestingModule({ providers: [
      { provide: TrackService, useValue: api }, { provide: AuthService, useValue: { token } },
    ] });
    service = TestBed.inject(AudioPlayerService);
    TestBed.tick();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('charge toute la file de bibliothèque puis enchaîne au-delà de la page affichée', () => {
    service.playLibrary(tracks[4]);
    expect(api.audio).not.toHaveBeenCalled();
    expect(service.loading()).toBe(tracks[4].id);
    queueRequests[0].next({ items: tracks });
    expect(api.audio).toHaveBeenLastCalledWith(tracks[4].id);
    respondAudio();
    expect(service.playing()).toBe(true);
    latestAudio().dispatchEvent(new Event('ended'));
    expect(api.audio).toHaveBeenLastCalledWith(tracks[5].id);
    expect(service.currentTrack()?.id).toBe(tracks[5].id);
    expect(service.queue()).toHaveLength(7);
  });

  it('respecte l’ordre de playlist et s’arrête à la fin sans recommencer', () => {
    const playlist = [tracks[2], tracks[0]];
    service.play(playlist[0], playlist, 'playlist:test', 'Mes prises');
    respondAudio();
    latestAudio().dispatchEvent(new Event('ended'));
    expect(api.audio).toHaveBeenLastCalledWith(tracks[0].id);
    respondAudio();
    latestAudio().dispatchEvent(new Event('ended'));
    expect(api.audio).toHaveBeenCalledTimes(2);
    expect(service.playing()).toBe(false);
    expect(service.canNext()).toBe(false);
    expect(service.contextLabel()).toBe('Mes prises');
  });

  it('enchaîne les cycles aléatoires sans répétition immédiate, même au dernier morceau', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    service.toggleShuffle();
    service.play(tracks[1], tracks.slice(0, 4), 'playlist:test', 'Mes prises');
    for (let index = 0; index < 4; index++) {
      respondAudio();
      expect(service.canNext()).toBe(true);
      if (index < 3) latestAudio().dispatchEvent(new Event('ended'));
    }
    const ids = audioRequests.map((request) => request.id);
    expect(ids[0]).toBe(tracks[1].id);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toHaveLength(4);
    expect(ids).not.toEqual(tracks.slice(0, 4).map((track) => track.id));
    expect(service.playing()).toBe(true);
    const lastId = service.currentTrack()!.id;
    service.next();
    expect(service.currentTrack()?.id).not.toBe(lastId);
    expect(service.loading()).toBe(service.currentTrack()?.id);
    expect(service.canNext()).toBe(false);
    service.next();
    expect(audioRequests).toHaveLength(5);
    for (let index = 0; index < 4; index++) {
      respondAudio();
      latestAudio().dispatchEvent(new Event('ended'));
    }
    const secondCycle = audioRequests.slice(4, 8).map((request) => request.id);
    expect(new Set(secondCycle).size).toBe(4);
    expect(secondCycle.slice().sort()).toEqual(ids.slice().sort());
    expect(audioRequests[8].id).not.toBe(audioRequests[7].id);
    respondAudio();
    expect(service.canNext()).toBe(true);
    expect(service.playing()).toBe(true);
    expect(service.queue()).toEqual(tracks.slice(0, 4));
    expect(service.contextLabel()).toBe('Mes prises');
  });

  it('ne répète pas le morceau courant quand le nouveau mélange le place en premier', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    service.toggleShuffle();
    service.play(tracks[0], tracks.slice(0, 2), 'playlist:test', 'Mes prises');
    respondAudio();
    service.next();
    respondAudio();
    expect(service.currentTrack()?.id).toBe(tracks[1].id);
    latestAudio().dispatchEvent(new Event('ended'));
    expect(service.currentTrack()?.id).toBe(tracks[0].id);
    respondAudio();
    service.next();
    respondAudio();
    latestAudio().dispatchEvent(new Event('ended'));
    expect(service.currentTrack()?.id).toBe(tracks[0].id);
    expect(audioRequests.map((request) => request.id)).toEqual([
      tracks[0].id, tracks[1].id, tracks[0].id, tracks[1].id, tracks[0].id,
    ]);
  });

  it('permet Suivant depuis le dernier de la bibliothèque uniquement en aléatoire', () => {
    service.playLibrary(tracks[6]);
    queueRequests[0].next({ items: tracks });
    respondAudio();
    expect(service.canNext()).toBe(false);
    service.toggleShuffle();
    expect(service.canNext()).toBe(true);
    service.toggleShuffle();
    expect(service.canNext()).toBe(false);
    latestAudio().dispatchEvent(new Event('ended'));
    expect(audioRequests).toHaveLength(1);
    expect(service.playing()).toBe(false);
    service.toggleShuffle();
    expect(service.canNext()).toBe(true);
    service.next();
    expect(service.currentTrack()?.id).not.toBe(tracks[6].id);
    expect(service.queue()).toEqual(tracks);
  });

  it('ne relance pas une file vide ou un seul morceau avec l’aléatoire activé', () => {
    service.toggleShuffle();
    expect(service.canNext()).toBe(false);
    service.next();
    expect(api.audio).not.toHaveBeenCalled();
    service.play(tracks[0], [tracks[0]], 'playlist:solo', 'Solo');
    respondAudio();
    expect(service.canNext()).toBe(false);
    latestAudio().dispatchEvent(new Event('ended'));
    service.next();
    expect(audioRequests).toHaveLength(1);
    expect(service.playing()).toBe(false);
    service.stop();
    expect(service.canNext()).toBe(false);
  });

  it('active et désactive l’aléatoire sans interrompre le morceau courant', () => {
    service.play(tracks[1], tracks.slice(0, 4), 'playlist:test', 'Mes prises');
    respondAudio();
    const audio = latestAudio();
    service.toggleShuffle();
    expect(service.shuffle()).toBe(true);
    service.toggleShuffle();
    expect(service.shuffle()).toBe(false);
    expect(latestAudio()).toBe(audio);
    expect(service.playing()).toBe(true);
    service.next();
    expect(api.audio).toHaveBeenLastCalledWith(tracks[2].id);
  });

  it('annule les requêtes remplacées et ignore un ancien média ou sa réponse', () => {
    service.playLibrary(tracks[0]);
    const oldQueue = queueRequests[0];
    service.play(tracks[1], tracks, 'playlist:other', 'Autre sélection');
    expect(oldQueue.observed).toBe(false);
    oldQueue.next({ items: tracks });
    expect(api.audio).toHaveBeenCalledTimes(1);
    const oldRequest = audioRequests[0].response;
    service.play(tracks[2], tracks, 'playlist:other', 'Autre sélection');
    expect(oldRequest.observed).toBe(false);
    oldRequest.next(blob);
    respondAudio();
    const oldAudio = latestAudio();
    service.next();
    oldAudio.dispatchEvent(new Event('ended'));
    expect(api.audio).toHaveBeenLastCalledWith(tracks[3].id);
    expect(api.audio).toHaveBeenCalledTimes(3);
  });

  it('révoque les URL au changement de morceau et à l’arrêt', () => {
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    expect(service.audioUrl()).toBe('blob:audio-1');
    service.next();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:audio-1');
    respondAudio();
    service.stop();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:audio-2');
    expect(service.audioUrl()).toBe('');
    expect(service.currentTrack()).toBeNull();
    expect(service.queue()).toEqual([]);
  });

  it('nettoie le lecteur et les requêtes lors de la déconnexion', () => {
    service.toggleShuffle();
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    token.set(null);
    TestBed.tick();
    expect(service.currentTrack()).toBeNull();
    expect(service.playing()).toBe(false);
    expect(service.shuffle()).toBe(false);
    expect(service.queue()).toEqual([]);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:audio-1');
    expect(audioRequests[0].response.observed).toBe(false);
  });

  it('refuse une réponse ancienne même avant le nettoyage réactif de la session', () => {
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    token.set('nouvelle-session');
    respondAudio();
    expect(createObjectURL).not.toHaveBeenCalled();
    TestBed.tick();
    expect(service.currentTrack()).toBeNull();
  });

  it('annule la préparation et le téléchargement en attente lors d’une déconnexion', () => {
    service.playLibrary(tracks[0]);
    token.set(null);
    TestBed.tick();
    expect(queueRequests[0].observed).toBe(false);
    queueRequests[0].next({ items: tracks });
    expect(api.audio).not.toHaveBeenCalled();
    token.set('autre-session');
    TestBed.tick();
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    token.set(null);
    TestBed.tick();
    expect(audioRequests[0].response.observed).toBe(false);
    audioRequests[0].response.next(blob);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('affiche une erreur de préparation ou de chargement et permet de réessayer', () => {
    service.playLibrary(tracks[0]);
    queueRequests[0].error(new HttpErrorResponse({ status: 500 }));
    expect(service.loading()).toBeNull();
    expect(service.error()).toContain('préparer');
    service.togglePlayback();
    expect(api.queue).toHaveBeenCalledTimes(2);
    queueRequests[1].next({ items: tracks });
    audioRequests[0].response.error(new HttpErrorResponse({ status: 404 }));
    expect(service.error()).toContain('Impossible de charger cet audio');
    service.togglePlayback();
    expect(api.audio).toHaveBeenCalledTimes(2);
    respondAudio();
    expect(service.error()).toBe('');
    expect(service.playing()).toBe(true);
  });

  it('gère un refus de play() sans conserver le Blob en mémoire', async () => {
    vi.spyOn(FakeAudio.prototype, 'play').mockRejectedValue(new Error('Refus de lecture'));
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    await Promise.resolve();
    expect(service.playing()).toBe(false);
    expect(service.error()).toContain('refusée');
    expect(service.audioUrl()).toBe('');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:audio-1');
  });

  it('conserve le même média si une pause interrompt un démarrage encore en cours', async () => {
    let rejectPlayback!: (reason: Error) => void;
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementationOnce(function (this: FakeAudio) {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
      return new Promise<void>((_resolve, reject) => { rejectPlayback = reject; });
    });
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    const audio = latestAudio();
    service.togglePlayback();
    rejectPlayback(new DOMException('Lecture interrompue par une pause', 'AbortError'));
    await Promise.resolve();
    expect(service.error()).toBe('');
    expect(service.audioUrl()).toBe('blob:audio-1');
    expect(revokeObjectURL).not.toHaveBeenCalled();
    service.togglePlayback();
    expect(latestAudio()).toBe(audio);
    expect(service.playing()).toBe(true);
    expect(api.audio).toHaveBeenCalledTimes(1);
  });

  it('met à jour progression, durée et volume depuis le vrai contrat HTML5', () => {
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    const audio = latestAudio();
    audio.currentTime = 8;
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(service.duration()).toBe(30);
    expect(service.elapsed()).toBe(8);
    service.seek(100);
    expect(audio.currentTime).toBe(30);
    service.seek(-1);
    expect(audio.currentTime).toBe(0);
    service.setVolume(0.3);
    expect(audio.volume).toBe(0.3);
    service.setVolume(2);
    expect(audio.volume).toBe(1);
    service.setVolume(Number.NaN);
    expect(audio.volume).toBe(1);
    service.togglePlayback();
    expect(service.playing()).toBe(false);
    service.togglePlayback();
    expect(service.playing()).toBe(true);
  });

  it('réconcilie uniquement la file active et conserve le son si le titre reste', () => {
    service.play(tracks[1], tracks.slice(0, 3), 'playlist:test', 'Mes prises');
    respondAudio();
    const audio = latestAudio();
    service.updateQueue([tracks[2]], 'playlist:other', 'Autre');
    expect(service.queue()).toHaveLength(3);
    service.updateQueue([tracks[1], tracks[3]], 'playlist:test', 'Mes prises modifiées');
    expect(latestAudio()).toBe(audio);
    expect(service.contextLabel()).toBe('Mes prises modifiées');
    service.next();
    expect(api.audio).toHaveBeenLastCalledWith(tracks[3].id);
  });

  it('arrête la lecture si le morceau courant est retiré ou supprimé', () => {
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:test', 'Mes prises');
    respondAudio();
    service.removeTrack(tracks[1].id);
    expect(service.playing()).toBe(true);
    expect(service.queue().map((track) => track.id)).toEqual([tracks[0].id, tracks[2].id]);
    service.removeTrack(tracks[0].id);
    expect(service.currentTrack()).toBeNull();
    service.play(tracks[2], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    service.updateQueue([tracks[0]], 'playlist:test', 'Mes prises');
    expect(service.currentTrack()).toBeNull();
  });

  it.each(['library', 'playlist:test'])('revient au titre précédent dès la sélection et après 3 secondes dans %s', (context) => {
    if (context === 'library') {
      service.playLibrary(tracks[2]);
      queueRequests[0].next({ items: tracks });
    } else service.play(tracks[2], tracks, context, 'Mes prises');
    expect(service.canPrevious()).toBe(false);
    service.previous();
    expect(audioRequests).toHaveLength(1);
    respondAudio();
    expect(service.elapsed()).toBe(0);
    expect(service.canPrevious()).toBe(true);
    service.previous();
    expect(api.audio).toHaveBeenLastCalledWith(tracks[1].id);
    service.previous();
    expect(audioRequests).toHaveLength(2);
    respondAudio();
    latestAudio().currentTime = 8;
    latestAudio().dispatchEvent(new Event('timeupdate'));
    service.previous();
    expect(api.audio).toHaveBeenLastCalledWith(tracks[0].id);
    expect(service.currentTrack()?.id).toBe(tracks[0].id);
    expect(audioRequests).toHaveLength(3);
  });

  it('reste au premier titre normal et le remet au début quand il a déjà avancé', () => {
    service.play(tracks[0], tracks, 'playlist:test', 'Mes prises');
    respondAudio();
    expect(service.canPrevious()).toBe(false);
    service.previous();
    expect(audioRequests).toHaveLength(1);
    latestAudio().currentTime = 8;
    latestAudio().dispatchEvent(new Event('timeupdate'));
    expect(service.canPrevious()).toBe(true);
    service.previous();
    expect(latestAudio().currentTime).toBe(0);
    expect(api.audio).toHaveBeenCalledTimes(1);
    expect(service.canPrevious()).toBe(false);
  });

  it.each(['library', 'playlist:test'])('permet un précédent initial en aléatoire et conserve le retour Suivant dans %s', (context) => {
    service.toggleShuffle();
    if (context === 'library') {
      service.playLibrary(tracks[2]);
      queueRequests[0].next({ items: tracks });
    } else service.play(tracks[2], tracks, context, 'Mes prises');
    respondAudio();
    expect(service.canPrevious()).toBe(true);
    service.previous();
    expect(service.currentTrack()?.id).toBe(tracks[1].id);
    respondAudio();
    service.next();
    expect(service.currentTrack()?.id).toBe(tracks[2].id);
    expect(service.queue()).toEqual(tracks);
  });

  it('retrouve le vrai précédent entre deux cycles aléatoires et conserve le titre suivant', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    service.toggleShuffle();
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:test', 'Mes prises');
    respondAudio();
    for (let index = 0; index < 3; index++) {
      service.next();
      respondAudio();
    }
    const previous = audioRequests[2].id;
    const current = audioRequests[3].id;
    latestAudio().currentTime = 8;
    latestAudio().dispatchEvent(new Event('timeupdate'));
    expect(service.canPrevious()).toBe(true);
    service.previous();
    expect(service.currentTrack()?.id).toBe(previous);
    respondAudio();
    service.next();
    expect(service.currentTrack()?.id).toBe(current);
    respondAudio();
    service.toggleShuffle();
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:other', 'Autre');
    respondAudio();
    expect(service.canPrevious()).toBe(false);
  });

  it('préserve historique et titres à venir lors de l’ajout à la playlist aléatoire active', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    service.toggleShuffle();
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:test', 'Mes prises');
    respondAudio();
    for (let index = 0; index < 3; index++) { service.next(); respondAudio(); }
    const previous = audioRequests[2].id;
    const current = audioRequests[3].id;
    const audio = latestAudio();
    service.updateQueue(tracks.slice(0, 4), 'playlist:test', 'Mes prises modifiées');
    expect(latestAudio()).toBe(audio);
    service.previous();
    expect(service.currentTrack()?.id).toBe(previous);
    respondAudio();
    service.next();
    expect(service.currentTrack()?.id).toBe(current);
    respondAudio();
    const remaining = [current];
    for (let index = 0; index < 3; index++) {
      service.next();
      remaining.push(service.currentTrack()!.id);
      respondAudio();
    }
    expect(remaining.slice().sort()).toEqual(tracks.slice(0, 4).map((track) => track.id).sort());
    service.updateQueue([service.currentTrack()!], 'playlist:test', 'Solo');
    expect(service.canNext()).toBe(false);
    expect(service.canPrevious()).toBe(false);
    latestAudio().dispatchEvent(new Event('ended'));
    expect(service.playing()).toBe(false);
  });

  it('ne répète pas un titre après retour dans l’historique et suppression d’un autre morceau', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.999);
    service.toggleShuffle();
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:test', 'Mes prises');
    respondAudio();
    service.next(); respondAudio();
    service.next(); respondAudio();
    random.mockReturnValueOnce(0.4).mockReturnValueOnce(0.9);
    service.next(); respondAudio();
    expect(audioRequests.slice(0, 4).map((request) => request.id)).toEqual([
      tracks[0].id, tracks[1].id, tracks[2].id, tracks[0].id,
    ]);
    service.previous(); respondAudio();
    expect(service.currentTrack()?.id).toBe(tracks[2].id);
    service.updateQueue(tracks.slice(1, 3), 'playlist:test', 'Mes prises');
    service.next();
    expect(service.currentTrack()?.id).toBe(tracks[1].id);
    respondAudio();
    service.previous();
    expect(service.currentTrack()?.id).toBe(tracks[2].id);
    expect(service.queue().map((track) => track.id)).not.toContain(tracks[0].id);
  });

  it('préserve une préparation de bibliothèque quand un autre morceau est supprimé', () => {
    service.playLibrary(tracks[0]);
    service.removeTrack(tracks[1].id);
    expect(queueRequests[0].observed).toBe(true);
    expect(service.loading()).toBe(tracks[0].id);
    queueRequests[0].next({ items: tracks.filter((track) => track.id !== tracks[1].id) });
    expect(api.audio).toHaveBeenLastCalledWith(tracks[0].id);
    respondAudio();
    expect(service.playing()).toBe(true);
  });

  it('ne reprend pas une ancienne playlist après sélection d’un morceau absent', () => {
    service.play(tracks[0], tracks.slice(0, 3), 'playlist:ancienne', 'Ancienne playlist');
    respondAudio();
    service.play(tracks[6], [tracks[3]], 'playlist:nouvelle', 'Nouvelle playlist');
    expect(service.error()).toContain('ne fait plus partie');
    expect(service.canNext()).toBe(false);
    expect(service.canPrevious()).toBe(false);
    service.next();
    expect(api.audio).toHaveBeenCalledTimes(1);
  });

  it('permet à un visiteur de lire une sélection publique sans créer de session', () => {
    token.set(null);
    TestBed.tick();
    service.play(tracks[0], tracks.slice(0, 2), 'discover', 'Découvrir');
    respondAudio();
    expect(service.playing()).toBe(true);
    expect(token()).toBeNull();
    latestAudio().dispatchEvent(new Event('ended'));
    expect(api.audio).toHaveBeenLastCalledWith(tracks[1].id);
  });
});
