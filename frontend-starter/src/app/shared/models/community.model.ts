import { Track } from './track.model';

export interface PublicUser {
  id: string;
  name: string;
}

export interface UserSearchResult extends PublicUser {
  relationship: 'none' | 'friend' | 'sent' | 'received';
  requestId?: string;
}

export interface FriendRequest {
  id: string;
  from: PublicUser;
  to: PublicUser;
  createdAt: string;
}

export interface FriendRequests {
  received: FriendRequest[];
  sent: FriendRequest[];
}

export type FriendRequestAction = 'accept' | 'decline' | 'cancel';

export interface Activity {
  id: string;
  type: 'published' | 'shared' | 'friendship';
  actor: PublicUser;
  track?: Track;
  createdAt: string;
}
