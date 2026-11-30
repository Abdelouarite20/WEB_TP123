import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FriendRequest, FriendRequestAction, PublicUser, UserSearchResult } from '../../shared/models/community.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { FriendsPageComponent } from './friends-page';

describe('FriendsPageComponent', () => {
  let fixture: ComponentFixture<FriendsPageComponent>;
  let component: FriendsPageComponent;
  let http: HttpTestingController;
  const alice: PublicUser = { id: 'alice-test', name: 'Alice Martin' };
  const bob: PublicUser = { id: 'bob-test', name: 'Bob Laurent' };
  const self: PublicUser = { id: 'self-test', name: 'Compte de test' };
  const incoming: FriendRequest = { id: 'incoming-test', from: bob, to: self, createdAt: '2026-11-01T10:00:00.000Z' };
  const outgoing: FriendRequest = { id: 'outgoing-test', from: self, to: alice, createdAt: '2026-11-01T10:00:00.000Z' };
  const player = { contextId: vi.fn().mockReturnValue('library'), stop: vi.fn() };

  function flushLoad(friends: PublicUser[] = [alice], received: FriendRequest[] = [incoming], sent: FriendRequest[] = [outgoing]): void {
    http.expectOne('/api/friends').flush({ items: friends });
    http.expectOne('/api/friend-requests').flush({ received, sent });
    fixture.detectChanges();
  }

  beforeEach(() => {
    player.contextId.mockReturnValue('library');
    player.stop.mockClear();
    TestBed.configureTestingModule({
      imports: [FriendsPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AudioPlayerService, useValue: player }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FriendsPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    flushLoad();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify({ ignoreCancelled: true });
    vi.restoreAllMocks();
  });

  it('présente les noms réels et les initiales des amis chargés', () => {
    const element: HTMLElement = fixture.nativeElement;
    expect(element.textContent).toContain('Alice Martin');
    expect(element.querySelector('.person-row .avatar')?.textContent).toBe('AM');
    expect(component.invitationsCount()).toBe(1);
  });

  it('valide la recherche puis envoie une invitation sans permettre le double clic', () => {
    component.setTab('search');
    component.query.setValue('B');
    component.searchPeople();
    expect(component.searchError()).toContain('2 à 80');
    http.expectNone((request) => request.url === '/api/users/search');
    component.query.setValue('Bob');
    component.searchPeople();
    const result: UserSearchResult = { ...bob, relationship: 'none' };
    http.expectOne('/api/users/search?q=Bob').flush({ items: [result] });
    component.invite(result);
    component.invite(result);
    const request = http.expectOne('/api/friend-requests');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ userId: bob.id });
    request.flush({ id: 'new-request', from: self, to: bob, createdAt: incoming.createdAt }, { status: 201, statusText: 'Created' });
    flushLoad([alice], [], [{ ...incoming, id: 'new-request', from: self, to: bob }]);
    http.expectOne('/api/users/search?q=Bob').flush({ items: [{ ...bob, relationship: 'sent', requestId: 'new-request' }] });
    fixture.detectChanges();
    expect(component.busy()).toBeNull();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Invitation envoyée');
    expect((fixture.nativeElement as HTMLElement).querySelector('.invite-person')).toBeNull();
  });

  it.each(['accept', 'decline'] as FriendRequestAction[])('traite une invitation reçue avec l’action %s et actualise la liste', (action) => {
    component.setTab('invitations');
    component.respond(incoming, action);
    const request = http.expectOne('/api/friend-requests/incoming-test');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ action });
    request.flush({ status: action === 'accept' ? 'accepted' : 'declined' });
    flushLoad(action === 'accept' ? [alice, bob] : [alice], [], [outgoing]);
    expect(component.received()).toEqual([]);
    expect(component.friends().some((friend) => friend.id === bob.id)).toBe(action === 'accept');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="status"]')?.textContent).toContain(action === 'accept' ? 'acceptée' : 'refusée');
  });

  it('annule une invitation envoyée et la retire de la liste', () => {
    component.respond(outgoing, 'cancel');
    const request = http.expectOne('/api/friend-requests/outgoing-test');
    expect(request.request.body).toEqual({ action: 'cancel' });
    request.flush({ status: 'cancelled' });
    flushLoad([alice], [incoming], []);
    expect(component.sent()).toEqual([]);
  });

  it('demande confirmation avant de retirer un ami et conserve la lecture personnelle', () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    component.removeFriend(alice);
    http.expectNone('/api/friends/alice-test');
    component.removeFriend(alice);
    const request = http.expectOne('/api/friends/alice-test');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    flushLoad([], [incoming], [outgoing]);
    expect(component.friends()).toEqual([]);
    expect(player.stop).not.toHaveBeenCalled();
  });

  it('arrête une lecture partagée après révocation de l’amitié', () => {
    player.contextId.mockReturnValue('shared');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    component.removeFriend(alice);
    expect(player.stop).not.toHaveBeenCalled();
    http.expectOne('/api/friends/alice-test').flush(null, { status: 204, statusText: 'No Content' });
    flushLoad([], [], []);
    expect(player.stop).toHaveBeenCalledOnce();
  });

  it('affiche le refus du serveur et permet un nouvel essai', () => {
    const result: UserSearchResult = { ...bob, relationship: 'none' };
    component.invite(result);
    http.expectOne('/api/friend-requests').flush({ message: 'Une invitation existe déjà.' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(component.busy()).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Une invitation existe déjà.');
    component.invite(result);
    http.expectOne('/api/friend-requests').flush({ message: 'Service temporairement indisponible' }, { status: 503, statusText: 'Unavailable' });
  });

  it('annule une ancienne recherche lorsque le nom saisi change', () => {
    component.query.setValue('Alice');
    component.searchPeople();
    const old = http.expectOne('/api/users/search?q=Alice');
    component.query.setValue('Bob');
    expect(old.cancelled).toBe(true);
    component.searchPeople();
    http.expectOne('/api/users/search?q=Bob').flush({ items: [{ ...bob, relationship: 'none' }] });
    expect(component.results().map((user) => user.id)).toEqual([bob.id]);
  });

  it('permet de parcourir les onglets avec les flèches du clavier', () => {
    const element: HTMLElement = fixture.nativeElement;
    element.querySelector('#friends-tab-friends')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(component.tab()).toBe('invitations');
    expect(document.activeElement?.id).toBe('friends-tab-invitations');
    expect(element.querySelector('#friends-tab-invitations')?.getAttribute('aria-selected')).toBe('true');
  });

  it('annule les chargements à la destruction de la page', () => {
    component.load();
    const friends = http.expectOne('/api/friends');
    const requests = http.expectOne('/api/friend-requests');
    fixture.destroy();
    expect(friends.cancelled).toBe(true);
    expect(requests.cancelled).toBe(true);
  });
});
