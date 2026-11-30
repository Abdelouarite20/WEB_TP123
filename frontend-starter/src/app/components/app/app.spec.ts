import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppComponent } from './app';
import { AuthService } from '../../shared/services/auth.service';
import { User } from '../../shared/models/user.model';

describe('AppComponent', () => {
  let fixture: ComponentFixture<AppComponent>;
  let http: HttpTestingController;
  let auth: AuthService;
  const user: User = { id: 'test-user', name: 'Alice Martin', email: 'alice@example.test', createdAt: '2026-01-01T00:00:00.000Z' };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    fixture = TestBed.createComponent(AppComponent);
  });

  afterEach(() => {
    fixture.destroy();
    http.verify({ ignoreCancelled: true });
    localStorage.clear();
  });

  it('présente les liens de connexion et inscription aux visiteurs', () => {
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('a[href="/login"]')).not.toBeNull();
    expect(element.querySelector('a[href="/register"]')).not.toBeNull();
    expect(element.querySelector('#app-navigation')).toBeNull();
    http.expectNone('/api/users/me');
  });

  it('restaure le profil après rechargement et affiche les initiales réelles', () => {
    auth.token.set('token-test');
    fixture.detectChanges();
    const request = http.expectOne('/api/users/me');
    expect(request.request.method).toBe('GET');
    request.flush(user);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('.account-name')?.textContent).toContain('Alice Martin');
    expect(element.querySelector('.avatar')?.textContent).toBe('AM');
    expect(Array.from(element.querySelectorAll('#app-navigation a')).map((link) => link.getAttribute('href')))
      .toEqual(['/home', '/discover', '/tracks', '/playlists', '/shared', '/friends', '/activity', '/profile']);
  });

  it('ne recharge pas un profil déjà disponible et permet de fermer le menu au clavier', () => {
    auth.currentUser.set(user);
    auth.token.set('token-test');
    fixture.detectChanges();
    http.expectNone('/api/users/me');
    const element: HTMLElement = fixture.nativeElement;
    const toggle = element.querySelector<HTMLButtonElement>('.menu-toggle')!;
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    element.querySelector<HTMLAnchorElement>('#app-navigation a')!.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  });

  it('annule la restauration du profil si la session est fermée', () => {
    auth.token.set('token-test');
    fixture.detectChanges();
    const request = http.expectOne('/api/users/me');
    auth.logout();
    fixture.detectChanges();
    expect(request.cancelled).toBe(true);
    expect(auth.currentUser()).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('#app-navigation')).toBeNull();
  });

  it('laisse la navigation disponible lorsque le chargement du profil échoue', () => {
    auth.token.set('token-test');
    fixture.detectChanges();
    http.expectOne('/api/users/me').flush({}, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('[role="status"]')?.textContent).toContain('Votre profil n’a pas pu être chargé.');
    expect(element.querySelector('#app-navigation a[href="/tracks"]')).not.toBeNull();
  });
});
