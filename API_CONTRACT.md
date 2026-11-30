# Contrat HTTP — Guitar Practice Cloud

Base : `/api`. Les opérations personnelles et communautaires exigent `Authorization: Bearer <token>`. La santé, l'inscription, la connexion, la découverte des morceaux publics et leur lecture/téléchargement sont accessibles sans compte.

Le contrat HTTP ne dépend pas du choix de persistance : le backend fourni utilise Mongoose et MongoDB. MongoDB conserve les utilisateurs et métadonnées ; les octets des fichiers audio restent sur le disque du serveur.

| Méthode | Route | Requête | Réponse principale |
|---|---|---|---|
| GET | `/health` | - | `{ "status": "ok" }` |
| POST | `/auth/register` | `{name,email,password}` | `201 {token,user}` |
| POST | `/auth/login` | `{email,password}` | `200 {token,user}` |
| GET | `/users/me` | JWT | `200 User` |
| PUT | `/users/me` | `{name}` + JWT | `200 User` |
| GET | `/tracks?page=1&limit=5&search=texte` | JWT, bibliothèque personnelle | `Page<Track>` |
| GET | `/tracks/queue` | JWT | `{items: Track[]}` |
| POST | `/tracks` | multipart : `audio`, `title`, `visibility?`, `artist?` | `201 Track` |
| GET | `/tracks/public?page=1&limit=12&search=texte` | public | `Page<Track>` |
| GET | `/tracks/shared?page=1&limit=5&search=texte` | JWT | `Page<Track>` |
| PATCH | `/tracks/:id/visibility` | JWT propriétaire, `{visibility}` | `200 Track` |
| GET | `/tracks/:id/audio` | public, ou JWT autorisé pour une piste privée | flux audio |
| GET | `/tracks/:id/download` | mêmes autorisations que la lecture | fichier joint |
| GET | `/tracks/:id/shares` | JWT propriétaire | `{items: ShareRecipient[]}` |
| PUT | `/tracks/:id/shares` | JWT propriétaire, `{userIds}` | `{items: ShareRecipient[]}` |
| DELETE | `/tracks/:id` | JWT | `204` (bonus) |
| GET | `/playlists` | JWT | `200 {items: Playlist[]}` |
| POST | `/playlists` | `{name}` + JWT | `201 Playlist` |
| GET | `/playlists/:id` | JWT | `200 PlaylistDetail` |
| PATCH | `/playlists/:id` | `{name?,trackIds?}` + JWT | `200 Playlist` |
| DELETE | `/playlists/:id` | JWT | `204` |
| GET | `/users/search?q=nom` | JWT | `{items: UserSearchResult[]}` |
| GET | `/friends` | JWT | `{items: PublicUser[]}` |
| DELETE | `/friends/:userId` | JWT, ami actuel | `204` |
| GET | `/friend-requests` | JWT | `{received: FriendRequest[], sent: FriendRequest[]}` |
| POST | `/friend-requests` | JWT, `{userId}` | `201 FriendRequest` |
| PATCH | `/friend-requests/:id` | JWT acteur autorisé, `{action}` | `{status}` |
| GET | `/activity?page=1&limit=10` | JWT | `Page<Activity>` |

`Page<Track>` contient `items`, `page`, `limit`, `total` et `pages`. Formats acceptés : MP3, WAV, OGG et M4A, 25 Mo maximum.

Erreurs courantes : `400` validation, `401` authentification, `404` ressource, `409` email déjà utilisé.

## File de lecture personnelle

`GET /api/tracks/queue` renvoie toutes les métadonnées des morceaux du compte connecté dans `{ "items": [...] }`, sans pagination. Aucun fichier audio n'est préchargé par cette route. La lecture d'un morceau utilise toujours `GET /api/tracks/:id/audio` avec le JWT.

La file et la bibliothèque paginée `GET /api/tracks` suivent le même ordre : `createdAt` décroissant, puis identifiant décroissant pour départager deux ajouts au même instant. L'enchaînement peut ainsi continuer après le dernier morceau de la page affichée.

Chaque `Track` expose `id`, `ownerId`, `ownerName`, `title`, `artist`, `originalName`, `mimeType`, `size`, `createdAt`, `visibility` et `publishedAt`. Le nom interne `storedName` et les destinataires `sharedWith` ne sont jamais exposés dans les listes ou l'activité. Les anciens documents sans `visibility` sont présentés comme privés, sans migration ni publication automatique. `artist` vaut une chaîne vide lorsqu'il n'est pas renseigné ; `publishedAt` vaut `null` pour les morceaux non publiés.

La route exige un JWT valide avec un identifiant de compte valide (`401` sinon). Une erreur de lecture des métadonnées renvoie `500 { "message": "Impossible de charger la file de lecture. Réessayez." }`.

## Playlists personnelles

Les playlists sont enregistrées dans MongoDB et appartiennent exclusivement au compte identifié par le JWT. Toutes les routes de cette section exigent `Authorization: Bearer <token>`. Elles ne rendent aucun fichier audio public.

`Playlist` contient :

- `id` : identifiant de la playlist ;
- `name` : nom affiché ;
- `trackIds` : tableau ordonné d'identifiants de morceaux ;
- `createdAt`, `updatedAt` : dates ISO 8601.

`PlaylistDetail` contient les mêmes champs et `tracks: Track[]`. Les morceaux suivent l'ordre de `trackIds` ; les morceaux disparus sont ignorés et aucune métadonnée d'un autre compte n'est renvoyée.

### Création et consultation

- `GET /api/playlists` ne prend aucun paramètre et retourne `200 { "items": [...] }`, uniquement pour le propriétaire, trié par modification récente puis identifiant décroissant.
- `POST /api/playlists` accepte uniquement `{ "name": "Ma session" }`. Le nom est une chaîne de 1 à 80 caractères après retrait des espaces au début et à la fin. La réponse `201` est une playlist avec `trackIds: []`.
- `GET /api/playlists/:id` retourne le détail d'une playlist du compte connecté.

### Modification et suppression

`PATCH /api/playlists/:id` accepte un objet contenant au moins `name` ou `trackIds`, sans autre propriété :

```json
{
  "name": "Ma session",
  "trackIds": ["100000000000000000000002", "100000000000000000000001"]
}
```

Le champ `name` suit les mêmes règles qu'à la création. `trackIds` remplace la sélection et son ordre en totalité. Il accepte de 0 à 2000 identifiants MongoDB valides, sans doublons, correspondant tous à des morceaux personnels existants. Un tableau vide retire tous les morceaux de la playlist. Le champ absent conserve sa valeur actuelle. La réponse est `200 Playlist`.

`DELETE /api/playlists/:id` retourne `204`, sans corps. Cette opération supprime uniquement la playlist ; les morceaux et les fichiers de la bibliothèque sont conservés. Lorsqu'un morceau est supprimé via `DELETE /api/tracks/:id`, sa référence est retirée des playlists personnelles associées.

### Erreurs des routes de playlists

- `400 {message}` : nom invalide, objet de requête invalide, identifiant de playlist mal formé, identifiants de morceaux invalides ou en double, limite de 2000 dépassée, morceau disparu ou appartenant à un autre compte ;
- `401 {message}` : JWT absent, invalide, expiré ou identifiant de compte invalide ;
- `404 { "message": "Playlist inconnue" }` : playlist inexistante ou appartenant à un autre compte ;
- `500 { "message": "Impossible de gérer les playlists. Réessayez." }` : erreur de persistance.

Les réponses d'erreur sont JSON. Le client ne reçoit ni le propriétaire technique d'une playlist ni des champs internes de stockage.

## Visibilité, recherche et découverte

`GET /api/tracks` conserve son filtre exclusif sur le propriétaire connecté. `GET /api/tracks/public` retourne uniquement les documents dont `visibility` vaut explicitement `public`, sans exiger de compte. Son tri est `publishedAt`, `createdAt`, puis identifiant décroissants ; `limit=6` permet d'afficher une section de nouveautés sans autre route. `GET /api/tracks/shared` est réservé au compte connecté et retourne uniquement les pistes publiques ou privées explicitement partagées avec lui par des amis encore acceptés ; il n'inclut pas les autres pistes publiques.

Ces trois listes acceptent `page` (entier positif, défaut 1), `limit` (entier de 1 à 20, défaut 5 sauf découverte : 12) et `search` (chaîne de 100 caractères maximum). La recherche littérale insensible à la casse s'applique au titre, au nom du fichier et à l'artiste. Les expressions régulières fournies comme texte sont échappées et ne deviennent pas des opérateurs MongoDB. Une pagination ou une recherche mal formée renvoie `400 {message}`.

L'import conserve MP3/WAV/OGG/M4A et la limite de 25 Mo. `visibility` est facultatif et vaut `private` par défaut ; ses seules valeurs sont `private` et `public`. `artist` est facultatif, nettoyé et limité à 120 caractères. Une publication renseigne `publishedAt`.

`PATCH /api/tracks/:id/visibility` accepte uniquement `{ "visibility": "public" }` ou `{ "visibility": "private" }`. Seul le propriétaire peut changer ce choix. Chaque changement de visibilité vide les anciens partages explicites ; une nouvelle publication reçoit une nouvelle date de publication. Une piste inexistante ou appartenant à un autre compte retourne `404 { "message": "Piste inconnue" }`, un choix ou identifiant invalide `400`.

## Lecture et téléchargement autorisés

`GET /api/tracks/:id/audio` et `GET /api/tracks/:id/download` utilisent exactement la même autorisation : piste publique, propriétaire identifié, ou ami actuellement accepté disposant d'un partage explicite sur cette piste privée. Une piste privée non autorisée, y compris pour un visiteur anonyme, retourne `404 { "message": "Piste inconnue" }`. Un JWT fourni mais invalide retourne `401`. Le téléchargement utilise le nom original en pièce jointe et la lecture conserve le type audio.

Les deux réponses portent `Cache-Control: private, no-store`. Les fichiers ne sont jamais servis par un répertoire statique public et le JWT n'est jamais accepté dans une URL. Les nouvelles requêtes sont refusées après révocation ; un fichier déjà téléchargé ou récupéré par le navigateur ne peut pas être effacé à distance.

## Partages avec des amis

`GET /api/tracks/:id/shares` retourne au seul propriétaire `{ "items": [{ "id": "...", "name": "...", "sharedAt": "date ISO" }] }`. Ce format définit `ShareRecipient` et ne contient aucune adresse email.

`PUT /api/tracks/:id/shares` accepte uniquement `{ "userIds": ["identifiant-ami"] }` pour une piste publique ou privée appartenant au compte connecté. Le tableau remplace la sélection entière, contient au plus 200 identifiants valides et distincts, et n'accepte que des amis actuellement acceptés. Un tableau vide révoque tous les partages explicites. La réponse a le même format que GET ; la date des destinataires conservés reste stable. Un destinataire invalide/non ami ou un doublon renvoie `400`, un morceau absent/non propriétaire `404`. La gestion des destinataires reste réservée au propriétaire, quelle que soit la visibilité.

Le partage d'une piste publique ajoute cette piste aux morceaux reçus et à l'activité `shared` des destinataires. Sa lecture et son téléchargement restent publics, y compris anonymement : révoquer ce partage retire uniquement ces entrées reçues et `shared`, sans modifier sa visibilité ni sa publication `published`. Pour une piste privée, la révocation retire également l'autorisation de lecture et de téléchargement de l'ami.

La suppression d'une amitié révoque les partages associés dans les deux sens. Chaque grant est lié en interne à l'identifiant exact de l'amitié acceptée ; cet identifiant n'est jamais exposé. La lecture, le téléchargement, les listes partagées, l'activité et la gestion des destinataires vérifient cette même relation. Une amitié recréée ne réactive donc pas un ancien grant, même si un nettoyage de données échoue ou qu'une sauvegarde ancienne termine tardivement. Un nouveau partage explicite lie le grant à la nouvelle amitié et renouvelle sa date.

Les changements de visibilité et de partage utilisent la version Mongoose du morceau. Une sauvegarde devenue obsolète retourne `409 { "message": "Ce morceau a changé. Actualisez la bibliothèque avant de réessayer." }`. Cela empêche notamment un ancien partage de rétablir des accès après un changement de visibilité.

## Utilisateurs, invitations et amitiés

`PublicUser` contient uniquement `{id,name}`. `GET /api/users/search?q=nom` accepte un nom de 2 à 80 caractères, effectue une recherche littérale insensible à la casse, exclut le compte connecté et limite les résultats à 20. `UserSearchResult` contient `id`, `name`, `relationship` (`none`, `friend`, `sent` ou `received`) et `requestId` uniquement pour une invitation en attente. Les emails et les mots de passe ne sont jamais exposés.

`GET /api/friends` retourne `{items: PublicUser[]}`, trié par nom. `DELETE /api/friends/:userId` retire uniquement une amitié actuelle du compte connecté et révoque ses partages dans les deux sens (`204`, `404` si aucune amitié, `400` si identifiant invalide).

`FriendRequest` contient `{id,from:PublicUser,to:PublicUser,createdAt}`. `GET /api/friend-requests` retourne uniquement les invitations en attente dans `{received,sent}`. `POST /api/friend-requests` accepte `{userId}` et retourne `201 FriendRequest`. Les invitations à soi-même ou identifiants invalides renvoient `400`, un utilisateur absent `404`, une invitation existante (y compris croisée) ou une amitié existante `409`. Une clé unique sur la paire des deux utilisateurs empêche également les doublons simultanés.

`PATCH /api/friend-requests/:id` accepte uniquement `{action:"accept"}`, `{action:"decline"}` ou `{action:"cancel"}`. Le destinataire seul peut accepter/refuser et l'expéditeur seul peut annuler. La réponse est `200 {status:"accepted"|"declined"|"cancelled"}`. Une invitation absente, déjà traitée ou appartenant à un autre acteur retourne `404` ; une action ou un identifiant invalide retourne `400`.

## Activité des amis

`GET /api/activity?page=1&limit=10` retourne `Page<Activity>`, avec les mêmes règles de pagination (limite maximale 20). Une activité contient `{id,type,actor:PublicUser,createdAt,track?:Track}`. Les types sont `published` (publication publique d'un ami), `shared` (piste publique ou privée actuellement partagée explicitement avec le compte) et `friendship` (amitié acceptée). La date `createdAt` d'un partage est sa date `sharedAt`, indépendante de la date de publication. Une piste publique explicitement partagée peut apparaître une fois pour chaque type, avec leurs dates respectives.

Le fil est calculé à partir de l'état actuel des pistes et amitiés, sans collection d'événements : au plus 100 publications, 100 partages et 100 amitiés récentes sont réunis et triés par date décroissante, puis paginés. `total` correspond à ce fil récent borné. Une piste redevenue privée disparaît des publications, un partage révoqué disparaît des entrées `shared`, et un ancien ami ne peut plus apparaître. Les partages explicites restent liés à l'amitié actuelle ; recréer une amitié ne les réactive pas. La réponse porte `Cache-Control: private, no-store`.

Les nouvelles routes communautaires renvoient toujours des erreurs JSON `{message}` : `400` validation, `401` session absente/invalide, `404` ressource absente/non autorisée, `409` doublon et `500` erreur interne sans données sensibles.
