# Guitar Practice Cloud

Projet de programmation web — Master 1 MIAGE, 2026–2027.

Guitar Practice Cloud est une application qui permet de retrouver ses morceaux de musique au même endroit, de les écouter et de les organiser. Le projet est parti des trois premiers TP Angular (authentification, bibliothèque audio et tests), puis j'ai continué le développement pour ajouter des playlists, un lecteur commun à toutes les pages et une partie communautaire.

## Vidéo de présentation

[Voir la vidéo explicative du projet sur Google Drive](https://drive.google.com/file/d/1KLqWSti1B58mexmQpIdWmEFJzweXBaop/view?usp=sharing). La démonstration présente l’application et ses principales fonctionnalités, notamment les échanges entre deux comptes.

## Ce que permet l'application

### Mon espace personnel

Après inscription ou connexion, l'utilisateur arrive sur une page d'accueil qui présente ses derniers ajouts, les nouveautés publiques, les morceaux reçus et l'activité de ses amis. Il peut aussi consulter son profil, modifier son nom et se déconnecter.

Dans **Ma bibliothèque**, il peut importer ses fichiers audio (MP3, WAV, OGG ou M4A, dans la limite de 25 Mo par fichier), renseigner un titre et un artiste, rechercher un morceau et parcourir les résultats avec la pagination. L'envoi affiche sa progression et les erreurs éventuelles. Il est également possible de télécharger ou de supprimer ses propres morceaux, avec confirmation avant la suppression.

Le lecteur audio reste disponible pendant la navigation. Il permet de mettre en pause, de reprendre, de changer le volume, de se déplacer dans la piste et de passer au morceau suivant ou précédent. La lecture aléatoire est également disponible.

### Mes playlists

J'ai ajouté les playlists pour pouvoir organiser les morceaux sans modifier la bibliothèque. On peut créer, renommer et supprimer une playlist, y ajouter des morceaux de sa propre bibliothèque, modifier leur ordre ou les retirer. Les playlists sont enregistrées en base de données et peuvent être lues dans le lecteur global. Retirer un morceau d'une playlist ne supprime pas le fichier audio.

### La partie communautaire

- **Mes amis** : recherche par nom, invitations envoyées et reçues, acceptation ou refus, suppression d'un ami.
- **Partagés avec moi** : accès aux morceaux qu'un ami a explicitement partagés, avec écoute et téléchargement.
- **Découvrir** : catalogue des morceaux publics, accessible même sans compte, avec recherche et pagination.
- **Activité des amis** : aperçu des publications, partages reçus et nouvelles relations d'amitié.

Un morceau privé reste accessible à son propriétaire et aux amis qu'il a autorisés. Un morceau public est accessible à tous. Le propriétaire peut modifier la visibilité ou retirer les autorisations de partage. Un changement de visibilité efface les partages précédents, et la suppression d'une relation d'amitié retire les autorisations liées à cette relation. Ces actions ne permettent pas d'effacer une copie déjà téléchargée par un autre utilisateur.

## Organisation du projet

```text
backend/
├── src/
│   ├── app.js                 Configuration Express et routes principales
│   ├── server.js              Connexion MongoDB et démarrage
│   ├── models/                User, Track, Playlist, Friendship
│   ├── routes/                Playlists et fonctionnalités communautaires
│   └── lib/community.js       Fonctions communes et droits d'accès
└── test/                      Tests de l'API
frontend-starter/
├── src/app/
│   ├── components/           Pages et lecteur audio
│   ├── shared/               Services, modèles, guard et intercepteur
│   └── routes.ts              Navigation Angular
└── fichiers-audio-de-test/    Deux MP3 pour les essais
docs/preuves/                 Captures et résultats des premiers TP
```

Le frontend utilise Angular 22, TypeScript, RxJS et Angular Material. Le backend utilise Node.js, Express, Mongoose et MongoDB Atlas. Les métadonnées des morceaux, les utilisateurs, les playlists et les relations d'amitié sont enregistrés dans MongoDB. Les fichiers audio sont stockés sur le serveur dans `backend/data/uploads/` lorsque le backend est lancé depuis son dossier.

## Installation et lancement

Il faut Node.js 22.22.3 minimum (ou une version plus récente compatible avec Angular 22), npm, une base MongoDB Atlas et un navigateur récent.

### 1. Lancer le backend

Depuis la racine du dépôt :

```bash
cd backend
npm install
```

Créer un fichier `.env` à partir de `.env.example` :

```bash
cp .env.example .env
```

Sous PowerShell, utiliser `Copy-Item .env.example .env` à la place de `cp` si nécessaire.

Renseigner les variables dans le fichier local :

```dotenv
MONGODB_URI=<URI MongoDB Atlas>
JWT_SECRET=<secret long et aléatoire>
PORT=3000
```

La configuration d'Atlas est détaillée dans [ATLAS_SETUP.md](ATLAS_SETUP.md). Ne pas publier le fichier `.env` ni les identifiants de connexion.

```bash
npm start
```

L'API est disponible sur `http://localhost:3000`. Pour vérifier qu'elle répond : `http://localhost:3000/api/health`.

### 2. Lancer le frontend

Dans un deuxième terminal, depuis la racine du dépôt :

```bash
cd frontend-starter
npm install
npm start
```

Ouvrir ensuite **http://localhost:4200**. Le proxy Angular redirige les requêtes `/api` vers le backend sur le port 3000.

Sous Windows, si PowerShell bloque `npm.ps1`, utiliser `npm.cmd` pour les mêmes commandes.

## Essayer l'application

Le backend crée au démarrage, s'il n'existe pas déjà, un compte de démonstration local :

- Email : `demo@example.com`
- Mot de passe initial : `Demo1234!`

Ce compte est prévu pour les essais, pas pour un déploiement public. Deux fichiers MP3 sont fournis dans `frontend-starter/fichiers-audio-de-test/`.

Pour tester la partie communautaire, le plus simple est de créer deux comptes différents et d'en ouvrir un dans une fenêtre de navigation privée. Depuis le premier compte, importer un morceau privé, envoyer une invitation au second, puis l'accepter depuis l'autre fenêtre. Partager ensuite le morceau et vérifier qu'il apparaît dans « Partagés avec moi ». Retirer le partage et vérifier après actualisation que le second compte n'y a plus accès. Enfin, rendre un morceau public et le retrouver dans « Découvrir », y compris après déconnexion.

## Quelques choix techniques

- Les Reactive Forms servent à valider les formulaires. Les Signals permettent de suivre l'état de la session, des pages et du lecteur.
- Le JWT est conservé dans `localStorage` et ajouté aux requêtes protégées par un intercepteur. Le guard empêche la navigation vers les pages privées sans session ; le backend reste responsable des contrôles d'accès.
- La pagination et la recherche des morceaux sont effectuées côté serveur. Les paramètres `page` et `limit` permettent de limiter les résultats retournés.
- Pour la lecture authentifiée, le frontend récupère le fichier sous forme de `Blob` et crée une `ObjectURL`, libérée lorsqu'elle n'est plus utilisée. Le service du lecteur centralise la file de lecture pour éviter de perdre la musique lors d'un changement de page.
- Les routes de lecture et de téléchargement vérifient la visibilité, le propriétaire et les partages autorisés. Les modifications et suppressions sont réservées au propriétaire.

## Tests et compilation

Dans `frontend-starter/` :

```bash
npm test
npm run build
```

Dans `backend/` :

```bash
npm test
```

Le frontend contient des tests des composants, services, guard et intercepteur, y compris les pages communautaires et le lecteur. Le backend contient des suites pour l'API, les playlists et la communauté.

Les résultats conservés des TP1 à TP3 sont de 32 tests frontend et 2 tests backend réussis, avec un build Angular réussi. Ils concernent la version initiale et ne constituent pas un bilan de la version étendue. Pour obtenir le bilan actuel, il faut relancer les commandes ci-dessus. Les captures et relevés existants sont expliqués dans [docs/preuves/README.md](docs/preuves/README.md).

## Documents du projet

- [Sujets TP1](SUJET_ETUDIANT_TP1.md), [TP2](SUJET_ETUDIANT_TP2.md) et [TP3](SUJET_ETUDIANT_TP3.md) : consignes de départ.
- [RAPPORT_TP.md](RAPPORT_TP.md) : compte rendu des TP et des fonctionnalités ajoutées ensuite.
- [API_CONTRACT.md](API_CONTRACT.md) : contrat API, comprenant les extensions de playlists et de communauté.
- [ATLAS_SETUP.md](ATLAS_SETUP.md) : configuration de la base.
- [RAPPORT_IA.md](RAPPORT_IA.md) : utilisation de l'assistant IA pendant le projet.
- [docs/preuves/README.md](docs/preuves/README.md) : résultats et captures conservés.

Un assistant IA a été utilisé ponctuellement pour comprendre des erreurs et vérifier certains points techniques, notamment les requêtes HTTP, le JWT, la lecture audio et les tests. Le rapport dédié donne davantage de détails sur cette utilisation.
