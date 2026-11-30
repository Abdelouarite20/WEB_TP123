import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription } from 'rxjs';
import { Track } from '../models/track.model';
import { AuthService } from './auth.service';
import { TrackService } from './track.service';

const MAX_PLAYBACK_HISTORY = 100;

@Injectable({ providedIn: 'root' })
export class AudioPlayerService {
  private readonly tracks = inject(TrackService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private audio?: HTMLAudioElement;
  private listeners: Array<[string, EventListener]> = [];
  private queueRequest?: Subscription;
  private audioRequest?: Subscription;
  private version = 0;
  private playbackVersion = 0;
  private readonly order = signal<Track[]>([]);
  private readonly position = signal(-1);

  readonly currentTrack = signal<Track | null>(null);
  readonly audioUrl = signal('');
  readonly loading = signal<string | null>(null);
  readonly error = signal('');
  readonly playing = signal(false);
  readonly shuffle = signal(false);
  readonly queue = signal<Track[]>([]);
  readonly contextId = signal('');
  readonly contextLabel = signal('');
  readonly elapsed = signal(0);
  readonly duration = signal(0);
  readonly volume = signal(0.8);
  readonly canNext = computed(() => !this.loading() && this.position() >= 0
    && (this.position() + 1 < this.order().length || (this.shuffle() && this.queue().length > 1)));
  readonly canPrevious = computed(() => !this.loading() && Boolean(this.currentTrack())
    && (this.position() > 0 || (this.shuffle() && this.queue().length > 1) || this.elapsed() > 0));

  constructor() {
    let session = this.auth.token();
    effect(() => {
      const token = this.auth.token();
      if (!token || token !== session) untracked(() => { this.stop(); this.shuffle.set(false); });
      session = token;
    });
    this.destroyRef.onDestroy(() => this.stop());
  }

  playLibrary(track: Track): void {
    const version = this.beginSelection(track);
    const session = this.auth.token();
    this.contextId.set('library');
    this.contextLabel.set('Ma bibliothèque');
    this.queue.set([]);
    this.order.set([]);
    this.position.set(-1);
    this.queueRequest = this.tracks.queue().subscribe({
      next: ({ items }) => {
        if (!this.isCurrent(version, session)) return;
        const selected = items.find((item) => item.id === track.id);
        if (!selected) {
          this.fail('Ce morceau n’est plus disponible dans votre bibliothèque.');
          return;
        }
        this.queue.set(this.uniqueTracks(items));
        this.setOrder(selected);
        this.loadAudio(selected, version, session);
      },
      error: (error: unknown) => {
        if (this.isCurrent(version, session)) this.fail(this.message(error, 'Impossible de préparer la lecture de votre bibliothèque.'));
      },
    });
  }

  play(track: Track, tracks: Track[], contextId: string, label: string): void {
    const version = this.beginSelection(track);
    this.queue.set(this.uniqueTracks(tracks));
    this.contextId.set(contextId);
    this.contextLabel.set(label);
    const selected = this.queue().find((item) => item.id === track.id);
    if (!selected) {
      this.order.set([]);
      this.position.set(-1);
      this.fail('Ce morceau ne fait plus partie de cette sélection.');
      return;
    }
    this.setOrder(selected);
    this.loadAudio(selected, version, this.auth.token());
  }

  next(): void {
    if (this.loading()) return;
    let next = this.position() + 1;
    if (this.position() >= 0 && next === this.order().length && this.shuffle() && this.queue().length > 1) {
      const history = this.order().slice(-MAX_PLAYBACK_HISTORY);
      const items = this.shuffled(this.queue());
      if (items[0].id === this.currentTrack()?.id) {
        const replacement = 1 + Math.floor(Math.random() * (items.length - 1));
        [items[0], items[replacement]] = [items[replacement], items[0]];
      }
      this.order.set([...history, ...items]);
      next = history.length;
    }
    if (next < 0 || next >= this.order().length) {
      this.playbackVersion++;
      this.playing.set(false);
      this.audio?.pause();
      return;
    }
    this.playAt(next);
  }

  previous(): void {
    if (this.loading()) return;
    if (this.position() > 0) {
      this.playAt(this.position() - 1);
      return;
    }
    const items = this.queue();
    if (this.shuffle() && this.position() === 0 && items.length > 1) {
      const index = items.findIndex((item) => item.id === this.currentTrack()?.id);
      const previous = items[(index - 1 + items.length) % items.length];
      this.order.update((order) => [previous, ...order].slice(0, MAX_PLAYBACK_HISTORY + items.length));
      this.playAt(0);
      return;
    }
    this.seek(0);
  }

  toggleShuffle(): void {
    this.shuffle.update((value) => !value);
    const track = this.currentTrack();
    if (track && this.queue().some((item) => item.id === track.id)) this.setOrder(track);
  }

  togglePlayback(): void {
    if (this.loading()) return;
    if (this.audio) {
      if (!this.audio.paused) {
        this.playbackVersion++;
        this.audio.pause();
      }
      else {
        if (this.audio.ended) this.audio.currentTime = 0;
        this.startAudio(this.audio);
      }
    } else {
      const track = this.currentTrack();
      if (track) {
        if (this.contextId() === 'library' && !this.queue().length) {
          this.playLibrary(track);
          return;
        }
        const version = this.beginSelection(track);
        this.loadAudio(track, version, this.auth.token());
      }
    }
  }

  seek(seconds: number): void {
    if (!this.audio || !Number.isFinite(seconds) || this.duration() <= 0) return;
    const position = Math.max(0, Math.min(seconds, this.duration()));
    this.audio.currentTime = position;
    this.elapsed.set(position);
  }

  setVolume(value: number): void {
    if (!Number.isFinite(value)) return;
    this.volume.set(Math.max(0, Math.min(1, value)));
    if (this.audio) this.audio.volume = this.volume();
  }

  updateQueue(tracks: Track[], contextId: string, label: string): void {
    if (this.contextId() !== contextId) return;
    const selected = this.currentTrack();
    const items = this.uniqueTracks(tracks);
    const previousIds = new Set(this.queue().map((item) => item.id));
    if (selected && !items.some((item) => item.id === selected.id)) {
      this.stop();
      return;
    }
    this.queue.set(items);
    this.contextLabel.set(label);
    if (!selected) return;
    if (this.shuffle() && items.length > 1) {
      const available = new Map(items.map((item) => [item.id, item]));
      const refresh = (item: Track): Track[] => {
        const updated = available.get(item.id);
        return updated ? [updated] : [];
      };
      const played = this.withoutConsecutiveRepeats([...this.order().slice(0, this.position()).flatMap(refresh), selected]);
      const remaining = this.order().slice(this.position() + 1).flatMap(refresh);
      const added = items.filter((item) => !previousIds.has(item.id));
      const upcoming = this.withoutConsecutiveRepeats([selected, ...remaining, ...this.shuffled(added)]).slice(1);
      this.order.set([...played, ...upcoming]);
      this.position.set(played.length - 1);
    } else {
      this.order.set(items);
      this.position.set(items.findIndex((item) => item.id === selected.id));
    }
  }

  removeTrack(id: string): void {
    if (this.currentTrack()?.id === id) this.stop();
    else if (this.queue().some((item) => item.id === id)) {
      this.updateQueue(this.queue().filter((item) => item.id !== id), this.contextId(), this.contextLabel());
    }
  }

  stop(): void {
    this.cancelRequests();
    this.releaseAudio();
    this.currentTrack.set(null);
    this.queue.set([]);
    this.order.set([]);
    this.position.set(-1);
    this.contextId.set('');
    this.contextLabel.set('');
    this.loading.set(null);
    this.error.set('');
  }

  private beginSelection(track: Track): number {
    this.cancelRequests();
    this.releaseAudio();
    this.currentTrack.set(track);
    this.loading.set(track.id);
    this.error.set('');
    return this.version;
  }

  private cancelRequests(): void {
    this.version++;
    this.queueRequest?.unsubscribe();
    this.audioRequest?.unsubscribe();
  }

  private setOrder(selected: Track): void {
    const items = this.queue();
    if (this.shuffle()) {
      this.order.set([selected, ...this.shuffled(items.filter((item) => item.id !== selected.id))]);
      this.position.set(0);
    } else {
      this.order.set(items);
      this.position.set(items.findIndex((item) => item.id === selected.id));
    }
  }

  private playAt(position: number): void {
    const track = this.order()[position];
    if (!track) return;
    this.position.set(position);
    const version = this.beginSelection(track);
    this.loadAudio(track, version, this.auth.token());
  }

  private loadAudio(track: Track, version: number, session: string | null): void {
    this.audioRequest = this.tracks.audio(track.id).subscribe({
      next: (blob) => {
        if (!this.isCurrent(version, session)) return;
        const url = URL.createObjectURL(blob);
        this.audioUrl.set(url);
        const audio = new Audio();
        this.audio = audio;
        const listen = (name: string, handler: () => void) => {
          const guarded: EventListener = () => { if (this.audio === audio) handler(); };
          this.listeners.push([name, guarded]);
          audio.addEventListener(name, guarded);
        };
        const updatePosition = () => {
          this.duration.set(Number.isFinite(audio.duration) ? Math.max(0, audio.duration) : 0);
          this.elapsed.set(Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0);
        };
        listen('loadedmetadata', updatePosition);
        listen('durationchange', updatePosition);
        listen('timeupdate', updatePosition);
        listen('seeked', updatePosition);
        listen('play', () => this.playing.set(true));
        listen('pause', () => this.playing.set(false));
        listen('ended', () => { this.playing.set(false); this.next(); });
        listen('error', () => this.fail('Ce fichier audio ne peut pas être lu par votre navigateur.'));
        audio.preload = 'metadata';
        audio.volume = this.volume();
        audio.src = url;
        this.loading.set(null);
        this.startAudio(audio);
      },
      error: (error: unknown) => {
        if (this.isCurrent(version, session)) this.fail(this.message(error, 'Impossible de charger cet audio. La piste est peut-être indisponible.'));
      },
    });
  }

  private startAudio(audio: HTMLAudioElement): void {
    const playbackVersion = ++this.playbackVersion;
    try {
      const playback = audio.play();
      playback?.catch(() => {
        if (this.audio === audio && this.playbackVersion === playbackVersion) this.fail('La lecture a été interrompue ou refusée par le navigateur. Appuyez sur Lecture pour réessayer.');
      });
    } catch {
      if (this.audio === audio && this.playbackVersion === playbackVersion) this.fail('Impossible de démarrer la lecture. Appuyez sur Lecture pour réessayer.');
    }
  }

  private releaseAudio(): void {
    this.playbackVersion++;
    const audio = this.audio;
    if (audio) {
      for (const [name, listener] of this.listeners) audio.removeEventListener(name, listener);
      this.listeners = [];
      this.audio = undefined;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (this.audioUrl()) URL.revokeObjectURL(this.audioUrl());
    this.audioUrl.set('');
    this.playing.set(false);
    this.elapsed.set(0);
    this.duration.set(0);
  }

  private fail(message: string): void {
    this.releaseAudio();
    this.loading.set(null);
    this.error.set(message);
    console.warn('[AudioPlayer] Lecture indisponible');
  }

  private isCurrent(version: number, session: string | null): boolean {
    return this.version === version && this.auth.token() === session;
  }

  private uniqueTracks(tracks: Track[]): Track[] {
    const ids = new Set<string>();
    return tracks.filter((track) => { if (ids.has(track.id)) return false; ids.add(track.id); return true; });
  }

  private withoutConsecutiveRepeats(tracks: Track[]): Track[] {
    return tracks.filter((track, index) => index === 0 || track.id !== tracks[index - 1].id);
  }

  private shuffled(tracks: Track[]): Track[] {
    const items = [...tracks];
    for (let index = items.length - 1; index > 0; index--) {
      const destination = Math.floor(Math.random() * (index + 1));
      [items[index], items[destination]] = [items[destination], items[index]];
    }
    return items;
  }

  private message(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse && error.status === 0) return 'Le serveur est injoignable. Réessayez dans un instant.';
    if (error instanceof HttpErrorResponse && error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    return fallback;
  }
}
