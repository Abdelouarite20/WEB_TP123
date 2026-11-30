import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CommunityService } from './community.service';

describe('CommunityService', () => {
  let service: CommunityService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(CommunityService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('charge séparément les amis et les invitations reçues et envoyées', () => {
    service.listFriends().subscribe();
    const friends = http.expectOne('/api/friends');
    expect(friends.request.method).toBe('GET');
    friends.flush({ items: [] });
    service.requests().subscribe();
    const requests = http.expectOne('/api/friend-requests');
    expect(requests.request.method).toBe('GET');
    requests.flush({ received: [], sent: [] });
  });

  it('transmet le nom recherché comme paramètre HTTP sans construire une URL manuellement', () => {
    service.searchUsers('Jean & Alice').subscribe();
    const request = http.expectOne((req) => req.url === '/api/users/search');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('q')).toBe('Jean & Alice');
    request.flush({ items: [] });
  });

  it('envoie seulement le destinataire dans une invitation', () => {
    service.invite('user-test').subscribe();
    const request = http.expectOne('/api/friend-requests');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ userId: 'user-test' });
    request.flush({}, { status: 201, statusText: 'Created' });
  });

  it('utilise PATCH pour accepter, refuser et annuler une invitation', () => {
    for (const action of ['accept', 'decline', 'cancel'] as const) {
      service.respond('request-test', action).subscribe();
      const request = http.expectOne('/api/friend-requests/request-test');
      expect(request.request.method).toBe('PATCH');
      expect(request.request.body).toEqual({ action });
      request.flush({ status: action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled' });
    }
  });

  it('supprime une relation avec DELETE sans supprimer un compte utilisateur', () => {
    service.removeFriend('user-test').subscribe();
    const request = http.expectOne('/api/friends/user-test');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    http.expectNone('/api/users/user-test');
  });

  it('demande la pagination de l’activité au serveur', () => {
    service.activity(2, 10).subscribe();
    const request = http.expectOne('/api/activity?page=2&limit=10');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('page')).toBe('2');
    expect(request.request.params.get('limit')).toBe('10');
    request.flush({ items: [], page: 2, limit: 10, total: 0, pages: 1 });
  });
});
