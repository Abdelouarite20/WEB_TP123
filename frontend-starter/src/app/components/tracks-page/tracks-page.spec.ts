import { provideHttpClient, HttpEventType } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TracksPageComponent } from './tracks-page';
import { Track } from '../../shared/models/track.model';

describe('TracksPageComponent', () => {
  let fixture: ComponentFixture<TracksPageComponent>;
  let component: TracksPageComponent;
  let http: HttpTestingController;
  const snackBar = { open: vi.fn() };
  const track: Track = {
    id: 'track-1', title: 'Blues', originalName: 'blues.mp3',
    mimeType: 'audio/mpeg', size: 1024, createdAt: '2026-11-01T10:00:00.000Z',
  };
  const page = { items: [track], page: 1, limit: 5, total: 1, pages: 1 };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [TracksPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.overrideProvider(MatSnackBar, { useValue: snackBar });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TracksPageComponent);
    component = fixture.componentInstance;
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    component.player.stop();
    http.verify({ ignoreCancelled: true });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    snackBar.open.mockClear();
  });

  it('affiche une erreur compréhensible après un échec de chargement', () => {
    component.load();
    http.expectOne('/api/tracks?page=1&limit=5').flush(
      { message: 'Lecture impossible' }, { status: 500, statusText: 'Server Error' },
    );
    fixture.detectChanges();
    expect(component.loading()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Lecture impossible');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Aucune piste. Importez');
  });

  it('demande une nouvelle page au serveur et refuse de dépasser les bornes', () => {
    component.pages.set(2);
    component.go(2);
    const request = http.expectOne('/api/tracks?page=2&limit=5');
    request.flush({ ...page, page: 2, total: 6, pages: 2 });
    expect(component.page()).toBe(2);
    component.go(3);
    http.expectNone('/api/tracks?page=3&limit=5');
  });

  it('refuse un type MIME invalide, un fichier vide et un fichier trop gros avant tout appel HTTP', () => {
    component.file = new File(['text'], 'notes.txt', { type: 'text/plain' });
    component.upload();
    expect(component.uploadState()).toBe('error');
    expect(component.uploadError()).toContain('Format refusé');
    component.file = new File([], 'empty.mp3', { type: 'audio/mpeg' });
    component.upload();
    expect(component.uploadError()).toContain('vide');
    component.file = new File(['audio'], 'big.mp3', { type: 'audio/mpeg' });
    Object.defineProperty(component.file, 'size', { value: 25 * 1024 * 1024 + 1 });
    component.upload();
    expect(component.uploadError()).toContain('25 Mo');
    http.expectNone('/api/tracks');
  });

  it('affiche la progression, bloque un second envoi et remet le formulaire à zéro', () => {
    component.file = new File(['audio'], 'blues.mp3', { type: 'audio/mpeg' });
    component.title.setValue('Blues');
    component.page.set(2);
    component.upload();
    const request = http.expectOne('/api/tracks');
    expect(component.uploading()).toBe(true);
    expect(component.title.disabled).toBe(true);
    component.upload();
    http.expectNone('/api/tracks');
    request.event({ type: HttpEventType.UploadProgress, loaded: 30, total: 100 });
    expect(component.uploadProgress()).toBe(30);
    request.event({ type: HttpEventType.UploadProgress, loaded: 50 });
    expect(component.uploadProgress()).toBeNull();
    request.flush(track, { status: 201, statusText: 'Created' });
    expect(component.uploadState()).toBe('success');
    expect(component.uploadProgress()).toBe(100);
    expect(component.title.value).toBe('');
    expect(component.title.enabled).toBe(true);
    expect(component.file).toBeUndefined();
    expect(component.page()).toBe(1);
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
  });

  it('affiche une erreur serveur d’upload et autorise un nouvel essai', () => {
    component.file = new File(['audio'], 'blues.mp3', { type: 'audio/mpeg' });
    component.upload();
    http.expectOne('/api/tracks').flush({ message: 'Format audio non accepté' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(component.uploadState()).toBe('error');
    expect(component.uploading()).toBe(false);
    expect(component.title.enabled).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Format audio non accepté');
    component.upload();
    http.expectOne('/api/tracks').flush(track, { status: 201, statusText: 'Created' });
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
  });

  it('ne supprime rien lorsque la confirmation est annulée', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector<HTMLDetailsElement>('.track-menu')!;
    menu.querySelector('summary')!.click();
    fixture.detectChanges();
    menu.querySelector<HTMLButtonElement>('.delete-button')!.click();
    expect(menu.open).toBe(false);
    expect(component.openMenuId()).toBeNull();
    http.expectNone('/api/tracks/track-1');
    expect(component.deleting()).toEqual([]);
  });

  it('supprime après confirmation, bloque les doubles clics et recharge la liste', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    component.delete(track);
    const request = http.expectOne('/api/tracks/track-1');
    expect(request.request.method).toBe('DELETE');
    expect(component.deleting()).toContain(track.id);
    component.delete(track);
    http.expectNone('/api/tracks/track-1');
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(component.deleting()).toEqual([]);
    expect(snackBar.open).toHaveBeenCalledWith('Piste supprimée.', 'Fermer', { duration: 5000 });
    http.expectOne('/api/tracks?page=1&limit=5').flush({ ...page, items: [], total: 0 });
  });

  it('explique un 404 de suppression et revient à la dernière page existante', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    component.page.set(2);
    component.delete(track);
    http.expectOne('/api/tracks/track-1').flush({ message: 'Piste inconnue' }, { status: 404, statusText: 'Not Found' });
    expect(snackBar.open).toHaveBeenCalledWith(
      'Cette piste n’existe plus ou ne vous appartient pas.', 'Fermer', { duration: 7000 },
    );
    http.expectOne('/api/tracks?page=2&limit=5').flush({ ...page, page: 2, items: [], pages: 1 });
    expect(component.page()).toBe(1);
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
  });

  it('affiche une erreur de lecture et termine le chargement si la piste est indisponible', () => {
    component.play(track);
    http.expectOne('/api/tracks/queue').flush({ items: [track] });
    const request = http.expectOne('/api/tracks/track-1/audio');
    request.flush(new Blob(['Piste inconnue'], { type: 'text/plain' }), { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(component.audioLoading()).toBeNull();
    expect(component.audioUrl()).toBe('');
    expect(component.audioError()).toContain('Impossible de charger cet audio');
  });

  it('conserve la lecture en quittant la page et révoque les ObjectURL au changement puis à l’arrêt global', () => {
    const create = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
    const revoke = vi.fn();
    const OriginalURL = URL;
    vi.stubGlobal('URL', class extends OriginalURL { static override createObjectURL = create; static override revokeObjectURL = revoke; });
    const blob = new Blob(['audio'], { type: 'audio/mpeg' });
    component.play(track);
    http.expectOne('/api/tracks/queue').flush({ items: [track] });
    http.expectOne('/api/tracks/track-1/audio').flush(blob);
    expect(component.currentTrack()?.title).toBe('Blues');
    component.play(track);
    http.expectOne('/api/tracks/queue').flush({ items: [track] });
    http.expectOne('/api/tracks/track-1/audio').flush(blob);
    expect(create).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledWith('blob:first');
    fixture.destroy();
    expect(component.currentTrack()?.id).toBe(track.id);
    expect(revoke).not.toHaveBeenCalledWith('blob:second');
    component.player.stop();
    expect(revoke).toHaveBeenCalledWith('blob:second');
  });

  it('arrête la piste supprimée dans le lecteur global sans retirer les fichiers avant confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const remove = vi.spyOn(component.player, 'removeTrack');
    component.delete(track);
    expect(remove).not.toHaveBeenCalled();
    http.expectOne('/api/tracks/track-1').flush(null, { status: 204, statusText: 'No Content' });
    expect(remove).toHaveBeenCalledWith(track.id);
    http.expectOne('/api/tracks?page=1&limit=5').flush({ ...page, items: [], total: 0 });
  });

  it('ouvre la fenêtre d’import depuis son bouton et conserve le brouillon à la fermeture', () => {
    const element = fixture.nativeElement as HTMLElement;
    const trigger = element.querySelector<HTMLButtonElement>('.import-button');
    const dialog = element.querySelector<HTMLDialogElement>('#import-dialog');
    trigger?.click();
    fixture.detectChanges();
    expect(component.importOpen()).toBe(true);
    expect(dialog?.open).toBe(true);
    component.title.setValue('Ma session');
    component.file = new File(['audio'], 'session.mp3', { type: 'audio/mpeg' });
    component.closeImport();
    expect(component.importOpen()).toBe(false);
    expect(dialog?.open).toBe(false);
    component.openImport();
    fixture.detectChanges();
    expect(component.title.value).toBe('Ma session');
    expect(element.querySelector('.selected-file')?.textContent).toContain('session.mp3');
  });

  it('empêche de fermer la fenêtre pendant l’envoi et conserve le fichier après une erreur', () => {
    component.openImport();
    component.title.setValue('Ma session');
    component.file = new File(['audio'], 'session.mp3', { type: 'audio/mpeg' });
    component.upload();
    const request = http.expectOne('/api/tracks');
    component.closeImport();
    expect(component.importOpen()).toBe(true);
    const cancel = new Event('cancel', { cancelable: true });
    component.cancelImport(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLDialogElement>('dialog')?.open).toBe(true);
    request.flush({ message: 'Import indisponible' }, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(component.importOpen()).toBe(true);
    expect(component.title.value).toBe('Ma session');
    expect(component.file?.name).toBe('session.mp3');
    expect((fixture.nativeElement as HTMLElement).querySelector('#upload-error')?.textContent).toContain('Import indisponible');
    component.closeImport();
    expect(component.importOpen()).toBe(false);
  });

  it('ferme la fenêtre après un import réussi et affiche la confirmation dans la bibliothèque', () => {
    component.openImport();
    component.file = new File(['audio'], 'session.mp3', { type: 'audio/mpeg' });
    component.upload();
    http.expectOne('/api/tracks').flush(track, { status: 201, statusText: 'Created' });
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
    fixture.detectChanges();
    expect(component.importOpen()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLDialogElement>('dialog')?.open).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('.success')?.textContent).toContain('Piste importée avec succès.');
    expect(component.file).toBeUndefined();
  });

  it('recherche côté serveur et revient à la première page', async () => {
    component.page.set(2);
    component.search.setValue('guitare');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(component.page()).toBe(1);
    http.expectOne('/api/tracks?page=1&limit=5&search=guitare').flush({ ...page, items: [], total: 0 });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Aucun morceau trouvé');
  });

  it('importe en privé par défaut et envoie le choix public et l’artiste quand ils sont renseignés', () => {
    expect(component.visibility.value).toBe('private');
    component.file = new File(['audio'], 'session.mp3', { type: 'audio/mpeg' });
    component.visibility.setValue('public');
    component.artist.setValue('Artiste de test');
    component.upload();
    const request = http.expectOne('/api/tracks');
    const body = request.request.body as FormData;
    expect(body.get('visibility')).toBe('public');
    expect(body.get('artist')).toBe('Artiste de test');
    expect(component.visibility.disabled).toBe(true);
    expect(component.artist.disabled).toBe(true);
    request.flush({ ...track, visibility: 'public' }, { status: 201, statusText: 'Created' });
    http.expectOne('/api/tracks?page=1&limit=5').flush(page);
    expect(component.visibility.value).toBe('private');
    expect(component.visibility.enabled).toBe(true);
  });

  it('modifie la visibilité du morceau après confirmation du serveur et bloque les doubles clics', () => {
    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector<HTMLDetailsElement>('.track-menu')!;
    menu.querySelector('summary')!.click();
    fixture.detectChanges();
    const action = menu.querySelector<HTMLButtonElement>('.visibility-button')!;
    expect(action.textContent).toContain('Rendre public (Découvrir)');
    action.click();
    expect(menu.open).toBe(false);
    expect(component.openMenuId()).toBeNull();
    component.changeVisibility(track);
    const request = http.expectOne('/api/tracks/track-1/visibility');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ visibility: 'public' });
    expect(component.tracks()[0].visibility).toBeUndefined();
    request.flush({ ...track, visibility: 'public' });
    expect(component.tracks()[0].visibility).toBe('public');
    expect(component.updatingVisibility()).toEqual([]);
  });

  it('n’ouvre qu’un menu et ferme au second clic, au clic extérieur et à la sortie du focus', () => {
    component.tracks.set([track, { ...track, id: 'track-2', title: 'Jazz' }]);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const menus = Array.from(element.querySelectorAll<HTMLDetailsElement>('.track-menu'));
    const summaries = menus.map((menu) => menu.querySelector('summary')!);
    summaries[0].click();
    fixture.detectChanges();
    expect(menus.map((menu) => menu.open)).toEqual([true, false]);
    summaries[1].click();
    fixture.detectChanges();
    expect(menus.map((menu) => menu.open)).toEqual([false, true]);
    summaries[1].click();
    fixture.detectChanges();
    expect(menus.every((menu) => !menu.open)).toBe(true);
    summaries[0].click();
    fixture.detectChanges();
    document.body.click();
    expect(menus.every((menu) => !menu.open)).toBe(true);
    summaries[1].click();
    fixture.detectChanges();
    element.querySelector<HTMLInputElement>('#library-search')!.focus();
    expect(menus.every((menu) => !menu.open)).toBe(true);
  });

  it('ferme avec Échap et rend le focus au bouton de menu', () => {
    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector<HTMLDetailsElement>('.track-menu')!;
    const summary = menu.querySelector('summary')!;
    summary.click();
    fixture.detectChanges();
    menu.querySelector<HTMLButtonElement>('.download-button')!.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(menu.open).toBe(false);
    expect(summary.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(summary);
  });

  it('ferme le menu avant le téléchargement même lorsque le serveur le refuse', () => {
    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector<HTMLDetailsElement>('.track-menu')!;
    menu.querySelector('summary')!.click();
    fixture.detectChanges();
    menu.querySelector<HTMLButtonElement>('.download-button')!.click();
    expect(menu.open).toBe(false);
    http.expectOne('/api/tracks/track-1/download').flush(
      new Blob(['Indisponible']), { status: 404, statusText: 'Not Found' },
    );
    fixture.detectChanges();
    expect(menu.open).toBe(false);
    expect(component.downloading()).toEqual([]);
  });

  it('partage aussi un morceau public depuis un menu qui se ferme avant la fenêtre', () => {
    component.tracks.set([{ ...track, visibility: 'public' }]);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const menu = element.querySelector<HTMLDetailsElement>('.track-menu')!;
    menu.querySelector('summary')!.click();
    fixture.detectChanges();
    menu.querySelector<HTMLButtonElement>('.share-track-button')!.click();
    expect(menu.open).toBe(false);
    expect(element.querySelector<HTMLDialogElement>('#share-dialog')!.open).toBe(true);
    http.expectOne('/api/friends').flush({ items: [{ id: 'ami-1', name: 'Alice' }] });
    http.expectOne('/api/tracks/track-1/shares').flush({ items: [] });
    fixture.detectChanges();
    expect(element.querySelector('#share-dialog')!.textContent).toContain('Ce morceau reste public dans Découvrir');
    component.saveShares(['ami-1']);
    const request = http.expectOne('/api/tracks/track-1/shares');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ userIds: ['ami-1'] });
    request.flush({ items: [{ id: 'ami-1', name: 'Alice', sharedAt: '2026-11-30T10:00:00.000Z' }] });
    expect(component.shareOpen()).toBe(false);
    expect(component.tracks()[0].visibility).toBe('public');
    expect(menu.open).toBe(false);
    expect(snackBar.open).toHaveBeenLastCalledWith('Partage avec vos amis enregistré.', 'Fermer', { duration: 5000 });
  });

  it('affiche les amis autorisés puis enregistre une sélection de partage privée', () => {
    component.openShares(track);
    http.expectOne('/api/friends').flush({ items: [{ id: 'ami-1', name: 'Alice' }, { id: 'ami-2', name: 'Camille' }] });
    http.expectOne('/api/tracks/track-1/shares').flush({ items: [{ id: 'ami-1', name: 'Alice', sharedAt: '2026-11-01T10:00:00.000Z' }] });
    fixture.detectChanges();
    expect(component.selectedShareIds()).toEqual(['ami-1']);
    expect((fixture.nativeElement as HTMLElement).querySelector('#share-dialog')?.textContent).toContain('Accès actuel');
    component.selectedShareIds.set(['ami-2']);
    component.saveShares();
    component.saveShares();
    const request = http.expectOne('/api/tracks/track-1/shares');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ userIds: ['ami-2'] });
    request.flush({ items: [{ id: 'ami-2', name: 'Camille', sharedAt: '2026-11-01T10:00:00.000Z' }] });
    expect(component.shareOpen()).toBe(false);
  });

  it('révoque tous les partages sans supprimer le morceau', () => {
    component.openShares(track);
    http.expectOne('/api/friends').flush({ items: [{ id: 'ami-1', name: 'Alice' }] });
    http.expectOne('/api/tracks/track-1/shares').flush({ items: [{ id: 'ami-1', name: 'Alice', sharedAt: '2026-11-01T10:00:00.000Z' }] });
    component.saveShares([]);
    const request = http.expectOne('/api/tracks/track-1/shares');
    expect(request.request.body).toEqual({ userIds: [] });
    request.flush({ items: [] });
    expect(component.tracks()).toEqual([track]);
    http.expectNone((entry) => entry.method === 'DELETE');
  });

  it('conserve la fenêtre de partage en cas de refus et permet de réessayer', () => {
    component.openShares(track);
    http.expectOne('/api/friends').flush({ items: [{ id: 'ami-1', name: 'Alice' }] });
    http.expectOne('/api/tracks/track-1/shares').flush({ items: [] });
    component.saveShares(['ami-1']);
    http.expectOne('/api/tracks/track-1/shares').flush({ message: 'Cette personne n’est plus votre amie.' }, { status: 400, statusText: 'Bad Request' });
    expect(component.shareOpen()).toBe(true);
    expect(component.shareSaving()).toBe(false);
    expect(component.shareError()).toContain('n’est plus votre amie');
  });
});
