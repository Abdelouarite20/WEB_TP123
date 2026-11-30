import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, finalize, shareReplay, tap } from 'rxjs';
import { AuthResponse } from '../models/auth-response.model';
import { User } from '../models/user.model';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private profileRequest?: Observable<User>;
  private profileRequestToken?: string | null;

  readonly currentUser = signal<User | null>(null);
  readonly token = signal<string | null>(localStorage.getItem('gpc_token'));

  login(email: string, password: string) {
    return this.http
      .post<AuthResponse>('/api/auth/login', { email, password })
      .pipe(tap((response) => this.storeAuthentication(response)));
  }

  register(name: string, email: string, password: string) {
    return this.http
      .post<AuthResponse>('/api/auth/register', { name, email, password })
      .pipe(tap((response) => this.storeAuthentication(response)));
  }

  profile() {
    const requestedToken = this.token();
    if (this.profileRequest && this.profileRequestToken === requestedToken) return this.profileRequest;
    const request: Observable<User> = this.http
      .get<User>('/api/users/me')
      .pipe(
        tap((user) => {
          if (this.token() === requestedToken) this.currentUser.set(user);
        }),
        finalize(() => { if (this.profileRequest === request) this.profileRequest = undefined; }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
    this.profileRequest = request;
    this.profileRequestToken = requestedToken;
    return request;
  }

  update(name: string) {
    return this.http
      .put<User>('/api/users/me', { name })
      .pipe(tap((user) => this.currentUser.set(user)));
  }

  logout(): void {
    localStorage.removeItem('gpc_token');
    this.token.set(null);
    this.currentUser.set(null);
  }

  private storeAuthentication(response: AuthResponse): void {
    localStorage.setItem('gpc_token', response.token);
    this.token.set(response.token);
    this.currentUser.set(response.user);
  }
}
