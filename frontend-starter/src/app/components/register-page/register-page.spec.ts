import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RegisterPageComponent } from './register-page';
import { AuthService } from '../../shared/services/auth.service';

describe('RegisterPageComponent', () => {
  let fixture: ComponentFixture<RegisterPageComponent>;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      imports: [RegisterPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RegisterPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('ouvre l’accueil après inscription et conserve le compte créé pour la personnalisation', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const component = fixture.componentInstance;
    component.form.setValue({ name: ' Alice Martin ', email: ' alice@example.test ', password: 'TestPassword123' });
    component.submit();
    const request = http.expectOne('/api/auth/register');
    expect(request.request.body).toEqual({ name: 'Alice Martin', email: 'alice@example.test', password: 'TestPassword123' });
    const user = { id: 'user-test', name: 'Alice Martin', email: 'alice@example.test', createdAt: '2026-11-01T10:00:00.000Z' };
    request.flush({ token: 'test-token', user }, { status: 201, statusText: 'Created' });
    expect(navigate).toHaveBeenCalledWith('/home');
    expect(navigate).not.toHaveBeenCalledWith('/profile');
    expect(TestBed.inject(AuthService).currentUser()).toEqual(user);
  });

  it('bloque un formulaire invalide et affiche les erreurs utiles', () => {
    fixture.componentInstance.form.setValue({ name: '', email: 'invalide', password: 'court' });
    fixture.componentInstance.submit();
    fixture.detectChanges();
    http.expectNone('/api/auth/register');
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelectorAll('input[aria-invalid="true"]').length).toBe(3);
    expect(element.textContent).toContain('Saisissez une adresse email valide.');
  });

  it('empêche un double envoi et laisse corriger un email déjà utilisé', () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const component = fixture.componentInstance;
    component.form.setValue({ name: 'Alice', email: 'alice@example.test', password: 'TestPassword123' });
    component.submit();
    component.submit();
    http.expectOne('/api/auth/register').flush({}, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(component.loading()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Cette adresse email est déjà utilisée.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
