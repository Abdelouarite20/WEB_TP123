import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, Subscription, forkJoin } from 'rxjs';
import { FriendRequest, FriendRequestAction, PublicUser, UserSearchResult } from '../../shared/models/community.model';
import { AudioPlayerService } from '../../shared/services/audio-player.service';
import { CommunityService } from '../../shared/services/community.service';

type FriendsTab = 'friends' | 'invitations' | 'search';

@Component({
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  templateUrl: './friends-page.html',
  styleUrl: './friends-page.css',
})
export class FriendsPageComponent {
  private readonly community = inject(CommunityService);
  private readonly player = inject(AudioPlayerService);
  private readonly destroyRef = inject(DestroyRef);
  private loadRequest?: Subscription;
  private searchRequest?: Subscription;

  readonly tab = signal<FriendsTab>('friends');
  readonly friends = signal<PublicUser[]>([]);
  readonly received = signal<FriendRequest[]>([]);
  readonly sent = signal<FriendRequest[]>([]);
  readonly invitationsCount = computed(() => this.received().length);
  readonly loading = signal(false);
  readonly loadError = signal('');
  readonly busy = signal<string | null>(null);
  readonly actionError = signal('');
  readonly success = signal('');
  readonly query = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(80)] });
  readonly results = signal<UserSearchResult[]>([]);
  readonly searching = signal(false);
  readonly searched = signal(false);
  readonly searchError = signal('');

  constructor() {
    this.query.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.searchRequest?.unsubscribe();
        this.results.set([]);
        this.searching.set(false);
        this.searched.set(false);
        this.searchError.set('');
      },
      error: () => console.warn('[FriendsPage] Saisie de recherche interrompue'),
    });
    this.load();
  }

  load(): void {
    if (this.busy()) return;
    this.loadRequest?.unsubscribe();
    this.loading.set(true);
    this.loadError.set('');
    this.loadRequest = forkJoin({ friends: this.community.listFriends(), invitations: this.community.requests() })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ friends, invitations }) => {
          this.friends.set(friends.items);
          this.received.set(invitations.received);
          this.sent.set(invitations.sent);
          this.loading.set(false);
          if (this.tab() === 'search' && this.query.value.trim().length >= 2) this.searchPeople();
        },
        error: (error: unknown) => {
          this.loading.set(false);
          this.loadError.set(this.message(error, 'Impossible de charger vos amis et invitations. Réessayez.'));
        },
      });
  }

  setTab(tab: FriendsTab): void {
    this.tab.set(tab);
  }

  tabKey(event: KeyboardEvent): void {
    const tabs: FriendsTab[] = ['friends', 'invitations', 'search'];
    const index = tabs.indexOf(this.tab());
    const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    this.tab.set(tabs[next]);
    document.getElementById(`friends-tab-${tabs[next]}`)?.focus();
  }

  searchPeople(): void {
    const query = this.query.value.trim();
    this.searchRequest?.unsubscribe();
    this.searchError.set('');
    this.results.set([]);
    this.searched.set(false);
    if (query.length < 2 || query.length > 80) {
      this.searching.set(false);
      this.searchError.set('Saisissez un nom de 2 à 80 caractères.');
      return;
    }
    this.searching.set(true);
    this.searchRequest = this.community.searchUsers(query).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ items }) => {
        this.results.set(items);
        this.searching.set(false);
        this.searched.set(true);
      },
      error: (error: unknown) => {
        this.searching.set(false);
        this.searchError.set(this.message(error, 'Impossible de rechercher des personnes. Réessayez.'));
      },
    });
  }

  invite(user: UserSearchResult): void {
    if (user.relationship !== 'none') return;
    this.execute(`invite:${user.id}`, this.community.invite(user.id), `Invitation envoyée à ${user.name}.`);
  }

  respond(request: FriendRequest, action: FriendRequestAction): void {
    const text = action === 'accept' ? 'Invitation acceptée. Vous pouvez maintenant partager vos morceaux.'
      : action === 'decline' ? 'Invitation refusée.' : 'Invitation annulée.';
    this.execute(`request:${request.id}`, this.community.respond(request.id, action), text);
  }

  removeFriend(friend: PublicUser): void {
    if (this.busy() || this.loading() || !window.confirm(`Retirer ${friend.name} de vos amis ? Les partages privés entre vous seront révoqués.`)) return;
    this.execute(`remove:${friend.id}`, this.community.removeFriend(friend.id), `${friend.name} a été retiré de vos amis.`, () => {
      const context = this.player.contextId();
      if (context.startsWith('shared') || context.startsWith('activity:')) this.player.stop();
    });
  }

  initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return words.length ? (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toLocaleUpperCase('fr') : '?';
  }

  tone(id: string): number {
    return Array.from(id).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4;
  }

  private execute(key: string, operation: Observable<unknown>, message: string, afterSuccess?: () => void): void {
    if (this.busy() || this.loading()) return;
    this.busy.set(key);
    this.actionError.set('');
    this.success.set('');
    operation.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(null);
        this.success.set(message);
        afterSuccess?.();
        this.load();
      },
      error: (error: unknown) => {
        this.busy.set(null);
        this.actionError.set(this.message(error, 'Cette action n’a pas pu aboutir. Réessayez.'));
        console.warn('[FriendsPage] Action refusée', { status: error instanceof HttpErrorResponse ? error.status : 'inconnu' });
      },
    });
  }

  private message(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 0) return 'Le serveur est injoignable. Réessayez dans un instant.';
    if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous.';
    const body: unknown = error.error;
    return body && typeof body === 'object' && 'message' in body && typeof body.message === 'string' ? body.message : fallback;
  }
}
