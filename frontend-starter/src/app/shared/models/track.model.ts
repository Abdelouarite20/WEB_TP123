export type TrackVisibility = 'private' | 'public';

export interface Track {
  id: string;
  title: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  ownerId?: string;
  ownerName?: string;
  visibility?: TrackVisibility;
  artist?: string;
  publishedAt?: string | null;
}

export interface TrackShare {
  id: string;
  name: string;
  sharedAt: string;
}
