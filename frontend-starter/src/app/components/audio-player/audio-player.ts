import { Component, inject } from '@angular/core';
import { AudioPlayerService } from '../../shared/services/audio-player.service';

@Component({
  selector: 'app-audio-player',
  templateUrl: './audio-player.html',
  styleUrl: './audio-player.css',
})
export class AudioPlayerComponent {
  readonly player = inject(AudioPlayerService);

  time(value: number): string {
    const seconds = Math.floor(Number.isFinite(value) ? Math.max(0, value) : 0);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }

  seek(event: Event): void { this.player.seek(Number((event.target as HTMLInputElement).value)); }
  volume(event: Event): void { this.player.setVolume(Number((event.target as HTMLInputElement).value)); }
}
