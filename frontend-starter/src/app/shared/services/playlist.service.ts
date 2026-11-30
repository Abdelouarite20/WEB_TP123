import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Playlist, PlaylistChanges, PlaylistDetail } from '../models/playlist.model';

@Injectable({ providedIn: 'root' })
export class PlaylistService {
  private readonly http = inject(HttpClient);

  list() {
    return this.http.get<{ items: Playlist[] }>('/api/playlists');
  }

  create(name: string) {
    return this.http.post<Playlist>('/api/playlists', { name });
  }

  get(id: string) {
    return this.http.get<PlaylistDetail>(`/api/playlists/${encodeURIComponent(id)}`);
  }

  update(id: string, changes: PlaylistChanges) {
    return this.http.patch<Playlist>(`/api/playlists/${encodeURIComponent(id)}`, changes);
  }

  delete(id: string) {
    return this.http.delete<void>(`/api/playlists/${encodeURIComponent(id)}`);
  }
}
