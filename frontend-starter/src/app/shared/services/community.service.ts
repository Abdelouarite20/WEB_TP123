import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Activity, FriendRequest, FriendRequestAction, FriendRequests, PublicUser, UserSearchResult } from '../models/community.model';
import { Page } from '../models/page.model';

@Injectable({ providedIn: 'root' })
export class CommunityService {
  private readonly http = inject(HttpClient);

  listFriends() {
    return this.http.get<{ items: PublicUser[] }>('/api/friends');
  }

  requests() {
    return this.http.get<FriendRequests>('/api/friend-requests');
  }

  searchUsers(query: string) {
    return this.http.get<{ items: UserSearchResult[] }>('/api/users/search', { params: { q: query } });
  }

  invite(userId: string) {
    return this.http.post<FriendRequest>('/api/friend-requests', { userId });
  }

  respond(id: string, action: FriendRequestAction) {
    return this.http.patch<{ status: 'accepted' | 'declined' | 'cancelled' }>(`/api/friend-requests/${encodeURIComponent(id)}`, { action });
  }

  removeFriend(userId: string) {
    return this.http.delete<void>(`/api/friends/${encodeURIComponent(userId)}`);
  }

  activity(page = 1, limit = 10) {
    return this.http.get<Page<Activity>>('/api/activity', { params: { page, limit } });
  }
}
