import { Track } from './track.model';

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistDetail extends Playlist {
  tracks: Track[];
}

export interface PlaylistChanges {
  name?: string;
  trackIds?: string[];
}
