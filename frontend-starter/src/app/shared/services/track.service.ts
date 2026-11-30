import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Page } from '../models/page.model';
import { Track, TrackShare, TrackVisibility } from '../models/track.model';

@Injectable({ providedIn: 'root' })
export class TrackService {
  private readonly http = inject(HttpClient);

  list(page = 1, limit = 5, search = '') {
    return this.http.get<Page<Track>>('/api/tracks', {
      params: this.parameters(page, limit, search),
    });
  }

  queue() {
    return this.http.get<{ items: Track[] }>('/api/tracks/queue');
  }

  upload(file: File, title: string, visibility?: TrackVisibility, artist?: string) {
    const body = new FormData();
    body.append('audio', file);
    body.append('title', title);
    if (visibility !== undefined) body.append('visibility', visibility);
    if (artist?.trim()) body.append('artist', artist.trim());
    return this.http.post<Track>('/api/tracks', body, {
      observe: 'events',
      reportUploadProgress: true,
    });
  }

  audio(id: string) {
    return this.http.get(`/api/tracks/${encodeURIComponent(id)}/audio`, {
      responseType: 'blob',
    });
  }

  delete(id: string) {
    return this.http.delete<void>(`/api/tracks/${encodeURIComponent(id)}`);
  }

  discover(page = 1, limit = 12, search = '') {
    return this.http.get<Page<Track>>('/api/tracks/public', { params: this.parameters(page, limit, search) });
  }

  shared(page = 1, limit = 10, search = '') {
    return this.http.get<Page<Track>>('/api/tracks/shared', { params: this.parameters(page, limit, search) });
  }

  setVisibility(id: string, visibility: TrackVisibility) {
    return this.http.patch<Track>(`/api/tracks/${encodeURIComponent(id)}/visibility`, { visibility });
  }

  shares(id: string) {
    return this.http.get<{ items: TrackShare[] }>(`/api/tracks/${encodeURIComponent(id)}/shares`);
  }

  setShares(id: string, userIds: string[]) {
    return this.http.put<{ items: TrackShare[] }>(`/api/tracks/${encodeURIComponent(id)}/shares`, { userIds });
  }

  download(id: string) {
    return this.http.get(`/api/tracks/${encodeURIComponent(id)}/download`, { responseType: 'blob' });
  }

  private parameters(page: number, limit: number, search: string): Record<string, string | number> {
    const parameters: Record<string, string | number> = { page, limit };
    if (search.trim()) parameters['search'] = search.trim();
    return parameters;
  }
}
