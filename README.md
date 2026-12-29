# FRAX · player

Page web de réécoute de la captation FRAX : un `ClockTransport` pilote la lecture de **deux gros fichiers FLAC** (ambiance et line, rendus par `timeline-editor` dans le repo [frax-player-playground](https://github.com/4lgar/frax-player-playground)), streamés par un serveur Node.

- **Fastify** sert l'API et le client buildé, dans **un seul process** : prêt à être containerisé.
- **MariaDB** garde les comptes, la setlist, les accès aux sets et les caviardages de l'ambiance.
- **Vue 3 + Vite** côté client. Les composants viennent de `component-draft`, dans le playground (copiés, voir plus bas).

```bash
npm install
cp .env.example .env   # puis y mettre des mots de passe
docker compose up -d db   # MariaDB 10.11.19 locale (développement uniquement)
npm run dev     # API sur :3000 (node --watch) + vite sur http://localhost:5190 (proxy /api)
npm run build   # type-check + build du client dans dist/
npm start       # production : API + dist/ sur :3000
npm test        # Vitest (serveur ; ffmpeg requis)
```

Prérequis : Node ≥ 22.18 (le serveur est en TypeScript, exécuté tel quel par Node), et pour le développement un runtime Docker (Docker Desktop, ou `brew install colima docker docker-compose && colima start`). `npm run dev`, `npm start` et `npm test` lisent `.env` s'il existe (`node --env-file-if-exists`) ; les vraies variables d'environnement passent avant. **ffmpeg / ffprobe** : `npm install` installe des binaires statiques (`ffmpeg-static`, `@ffprobe-installer/ffprobe`, autorisés dans `allowScripts` du `package.json`), utilisés quand `FFMPEG` / `FFPROBE` ne sont pas définis. `.npmrc` (`include=dev`) garde les devDependencies nécessaires au build même avec `NODE_ENV=production`.

## Déploiement (Infomaniak, Node.js managé)

| Réglage | Valeur |
| --- | --- |
| Commande de build | `npm install && npm run build` |
| Commande d'exécution | `npm start` |
| Port d'écoute | `3000` |
| Variables | `DATABASE_URL` (la base MariaDB hébergée chez Infomaniak), `TRUST_PROXY=1`, et pour le premier démarrage `ADMIN_USERNAME` / `ADMIN_PASSWORD` |

Le container MariaDB de `compose.yaml` ne sert qu'au développement local : en production, `DATABASE_URL` pointe sur la base d'Infomaniak (`mariadb://utilisateur:motdepasse@hôte:3306/base`, mot de passe encodé pour une URL). Le serveur crée et met à jour ses tables lui-même au démarrage (`server/migrations/*.sql`, suivies dans `schema_migrations`) : l'utilisateur de la base a seulement besoin des droits sur sa base (CREATE, ALTER, INDEX, REFERENCES, SELECT, INSERT, UPDATE, DELETE). Au premier démarrage, `data/setlist.json` (s'il existe) est importé une fois dans la base, ses sets en public (écoute + téléchargement), comme avant.

Mise à jour : `git pull` sur le serveur, puis rebuild et redémarrage. `audio/` et `data/` (cache des spectres, ancien `setlist.json`) ne sont pas versionnés et restent en place.

## La page

| Contrôle | Effet |
| --- | --- |
| Aiguilles (drag), flèches du clavier | Déplacer la position de lecture |
| Bouton du tiroir, barre d'espace | Lecture / pause (le bouton s'inverse en lecture et pulse pendant le chargement) |
| Couronne (3 h) | Setlist dans le cadran (composant `Tracklist`) ; un clic sur un set y va. Les sets que l'auditeur ne peut pas écouter sont estompés, avec un cadenas. |
| Flèche au bout d'un set (line-up) | Sur les sets téléchargeables par l'auditeur : popup « Télécharger le set » : **Line** (la line telle qu'enregistrée) ou **Mix d'écoute** (ambiance + line aux volumes actuels du tiroir, si l'auditeur a l'ambiance), en FLAC stéréo |
| Poussoir à 2 h | Tiroir : bouton lecture / pause et les réglettes de volume (`VolumeControl`) |
| Poussoir à 4 h | Le compte, dans le cadran (à la place de la setlist) : formulaire de connexion ; une fois connecté, onglets « Compte » (nom, rôle, « Portail admin » pour les modérateurs et les admins, « Se déconnecter ») et « Mot de passe » |

Les volumes sont mémorisés dans le navigateur (localStorage).

## Comptes et accès

Trois rôles, emboîtés : un **admin** est aussi modérateur et utilisateur, un **modérateur** est aussi utilisateur. Les visiteurs sans compte sont « public ».

Chaque set a deux portées, une pour l'**écoute** et une pour le **téléchargement** : **Privé** (seulement les comptes choisis), **Utilisateurs connectés** (tout compte, une fois connecté) ou **Public** (tout le monde, même sans compte). S'y ajoutent les comptes choisis, chacun en écoute ou en écoute + téléchargement. Télécharger permet aussi d'écouter : le téléchargement n'est jamais plus ouvert que l'écoute.

| | Line | Ambiance | Téléchargement | Portail admin |
| --- | --- | --- | --- | --- |
| Public (sans compte) | sets en écoute publique | — (réglette cachée) | sets en téléchargement public | — |
| Utilisateur | sets en écoute publique ou « connectés » + sets ouverts à son compte | caviardée, et coupée pendant les sets qui ne lui sont pas ouverts | idem pour le téléchargement | — |
| Modérateur | tout | entière | tout | Caviardages, Commentaires, Utilisateurs (validation des inscriptions) |
| Admin | tout | entière | tout | Setlist & accès, Caviardages, Commentaires, Utilisateurs |

C'est le **serveur** qui l'applique (`server/access.ts`) : hors des sets permis, la line est du silence ; l'ambiance aussi pendant les sets non permis (entre les sets, elle joue), ainsi que ses parties caviardées (à l'échantillon près, avec un fondu de 30 ms pris hors de la partie cachée), à l'écoute comme dans les exports. L'interface ne fait que s'adapter. Un droit de téléchargement donne aussi l'écoute.

**Inscription** : depuis la montre (bouton « Compte », onglet « Créer un compte »), un visiteur choisit un identifiant et un mot de passe (bouton « Générer » pour en tirer un au hasard). Le compte naît **désactivé et en attente** : la validation est manuelle. Dans le portail, onglet « Utilisateurs » (pastille = nombre de demandes), le filtre « En attente » de la colonne de gauche les liste ; un modérateur ou un admin les **valide** (le compte peut se connecter, qui et quand sont notés) ou les **refuse** (le compte est supprimé). Les modérateurs voient les comptes mais ne modifient rien d'autre. Tant qu'il attend, une connexion avec le bon mot de passe répond « en attente de validation ». 5 inscriptions par adresse et par heure au plus.

**Commentaires** (comptes connectés) : le poussoir à 8 h (côté gauche de la montre) ouvre dans le cadran un champ de texte et « Envoyer » ; le commentaire est épinglé au moment écouté à l'ouverture (« Maintenant » reprend le moment courant). Chaque commentaire est un trait blanc de 1 px sur l'anneau des jours. Quand la lecture passe dessus, un tiroir sort en haut de la montre avec le texte et son auteur, 5 s, puis se referme ; s'il y en a plusieurs, ils défilent à la suite (« 2 / 3 », un clic passe au suivant). Un saut (recherche, glisser une aiguille) n'en affiche aucun. Un compte ne voit pas les commentaires tombant dans un set qui lui est fermé. Les modérateurs les gèrent dans le portail, onglet « Commentaires » : suppression d'un commentaire, ou du compte de son auteur (comptes « utilisateur » seulement), ce qui supprime aussi tous ses commentaires.

Le premier admin est créé au démarrage depuis `ADMIN_USERNAME` / `ADMIN_PASSWORD` quand la base n'a aucun admin actif ; ensuite, les comptes se gèrent dans le portail. Mots de passe : scrypt ; sessions : cookie httpOnly (30 jours), seul son SHA-256 est en base. 10 échecs de connexion par adresse en 15 min bloquent la suivante.

### Portail admin

- **Setlist & accès** (admins) : en haut la timeline (`SetlistEditor` : spectres, sets en blocs à tracer et à déplacer). Dessous, à gauche, la liste des sets (« + Nouveau set », « Importer JSON… », recherche) : un clic sélectionne le set et zoome la timeline dessus (la sélection est partagée avec la timeline). À droite, le set sélectionné, en sections : **Set** (nom, couleur), **Horaires** (début, fin, « ← lecture », écoute), **Qui a accès** (écoute et téléchargement : privé, utilisateurs connectés ou public), **Comptes** (liste des comptes à qui le set est ouvert, « + Ajouter » ouvre une recherche parmi les comptes utilisateurs ; écoute ou écoute + téléchargement par compte), et la suppression. Un seul « Enregistrer » (barre de la timeline) pour le tout.
  « Importer JSON… » charge une setlist dans le brouillon : l'ancien `setlist.json` (datetimes ISO ou secondes), le `GET /api/setlist` d'une autre instance (`[{ name, start, end, color? }]`, secondes depuis `START_DATE`), ou le `GET /api/admin/setlist` (portées d'accès reprises ; les accès par compte non, les comptes diffèrent d'une instance à l'autre). Au choix : remplacer la setlist (un set de même nom garde son id et ses accès) ou ajouter ; l'accès (écoute, téléchargement) des sets sans accès dans le fichier est choisi à l'import (privé par défaut). Rien n'est écrit avant « Enregistrer ».
- **Caviardages** (modérateurs) : la même timeline, l'ambiance en haut ; chaque bloc est une partie cachée aux utilisateurs, son nom est une note interne.
- **Utilisateurs** (admins) : à gauche la liste des comptes (recherche) et « + Créer un utilisateur » (pop-up : identifiant, nom affiché, mot de passe, rôle). Un clic sur un compte ouvre sa fiche à droite, en sections : identité, rôle, statut (actif / désactivé : ses sessions sont fermées), nouveau mot de passe, suppression. « Enregistrer » envoie ce qui a changé. Un admin ne peut ni se rétrograder, ni se désactiver, ni se supprimer.

Les timelines pilotent le lecteur de la page : on vérifie à l'oreille ce qu'on édite.

## Base de données

Schéma : `server/migrations/001_init.sql`. Les heures sont en `DATETIME(3)` UTC, absolues (elles survivent à un changement de `START_DATE`).

| Table | Contenu |
| --- | --- |
| `users` | identifiant, nom affiché, hash du mot de passe, `role` (`user` < `moderator` < `admin`), `disabled`, `pending` (inscription à valider), `approved_at` / `approved_by` |
| `sessions` | SHA-256 du jeton du cookie, compte, expiration |
| `sets` | nom, début, fin, couleur, `listen_scope` et `download_scope` (`private` < `members` < `public`, le téléchargement jamais plus large que l'écoute) |
| `set_access` | (set, compte) → `can_listen`, `can_download` |
| `redactions` | début, fin, note, auteur (création / dernière modification) |
| `comments` | auteur (`user_id`, supprimé avec le compte : `ON DELETE CASCADE`), moment (`at`), texte (1000 caractères au plus), date d'écriture |
| `schema_migrations` | migrations appliquées (et l'import unique de `setlist.json`) |

Nouvelle migration : un fichier `server/migrations/002_….sql` (instructions séparées par `;` en fin de ligne), appliqué au démarrage suivant.

## Configuration (variables d'environnement)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `AUDIO_DIR` | `./audio` | Dossier des deux fichiers audio (un volume, en container) |
| `AMBIANCE_FILE` | `ambiance.flac` | Nom du fichier ambiance dans `AUDIO_DIR` |
| `LINE_FILE` | `line.flac` | Nom du fichier line dans `AUDIO_DIR` |
| `DATABASE_URL` | *(requis)* | MariaDB : `mariadb://utilisateur:motdepasse@hôte:3306/base` (`?connectionLimit=5` par défaut) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | *(vides)* | Premier admin, créé au démarrage si la base n'a aucun admin actif |
| `TRUST_PROXY` | *(non)* | `1` derrière un reverse proxy (Infomaniak) : adresse du client et https lus dans `X-Forwarded-*` (cookie `Secure`, limite des connexions par adresse) |
| `SETLIST_FILE` | `./data/setlist.json` | Ancienne setlist, importée **une fois** dans la base (sets publics) |
| `TEST_DATABASE_URL` | *(vide)* | Base vidée par `npm test` ; sans elle, les tests de l'API sont sautés |
| `START_DATE` | `2025-08-08T16:30:00+02:00` | Datetime du premier échantillon des deux fichiers (origine de la timeline de timeline-editor) |
| `UTC_OFFSET_MINUTES` | décalage de `START_DATE` | Fuseau de l'heure affichée par le cadran (120 = CEST) |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Écoute HTTP |
| `CACHE_DIR` | `./data/cache` | Analyses de spectre (quelques Mo par piste), gardées entre deux démarrages |
| `STATIC_DIR` | `./dist` | Client buildé (pas servi s'il manque, par ex. en dev) |
| `FFMPEG` / `FFPROBE` | binaires npm, sinon `ffmpeg` / `ffprobe` | Binaires |
| `MAX_SLICERS` | `8` | Process ffmpeg simultanés au maximum |

Les deux fichiers doivent avoir la même fréquence d'échantillonnage et commencer à `START_DATE` (c'est le cas des exports de `npm run render` dans timeline-editor : même longueur, 16 bits / 44.1 kHz). Remplacer un fichier dans le volume est pris en compte sans redémarrage (sondage relancé au changement de date de modification).

## Setlist

Dans la base (`sets`, `set_access`), éditée dans le portail admin. Le client la recharge toutes les 5 minutes et quand l'onglet redevient visible, avec la session (ce que l'auditeur entend peut avoir changé). `color` est facultatif (`#rgb` ou `#rrggbb`) : le set prend cette couleur sur la bande du cadran.

Le spectre des timelines vient d'une analyse faite **une fois par fichier** en tâche de fond au démarrage du serveur : environ 1 min par piste sur la machine de dev pour 50 h de test, sans doute quelques minutes pour de la vraie musique. Pendant l'analyse, l'éditeur affiche sa progression. Le résultat (une ligne par seconde : crête + 32 bandes) est gardé dans `CACHE_DIR`. Quand on zoome en dessous d'une ligne par seconde (fenêtres de 20 min au plus), le serveur analyse directement la fenêtre affichée.

## API

| Route | Réponse |
| --- | --- |
Temps en secondes depuis `START_DATE` (les entrées acceptent aussi des datetimes ISO). 401 sans session là où il en faut une, 403 si le rôle ne suffit pas.

| Route | Réponse |
| --- | --- |
| `GET /api/config` | `{ startDate, utcOffsetMinutes, sampleRate, frames, duration, tracks: [{ name, frames, version }] }`. 503 si un fichier audio manque |
| `GET /api/session` | `{ user: { id, username, displayName, role } \| null, tracks: [{ name, access: 'none'\|'partial'\|'full', key }] }` |
| `POST /api/auth/login` | `{ username, password }` → la session, et le cookie `frax_session`. 401 si refusé, 403 si le compte attend sa validation, 429 après 10 échecs |
| `POST /api/auth/logout` | Ferme la session |
| `POST /api/account/password` | `{ current, password }` : le compte change son mot de passe |
| `GET /api/setlist` | `[{ id, name, start, end, color?, canListen, canDownload }]`, triés : tous les sets, avec les droits de l'auditeur |
| `GET /api/audio/:track?from=&frames=&format=&v=&k=` | `frames` échantillons de `ambiance` ou `line` à partir de l'échantillon `from` (max 60 s), en FLAC (défaut) ou `wav`, en silence là où l'auditeur n'a pas accès (401 / 403 sans aucun accès à la piste). Avec `v` (= `version`) et `k` (= la `key` de la session), la réponse est cachable indéfiniment par le navigateur (`private`) |
| `GET /api/export?set=&mode=&ambiance=&line=` | Le set `set` en un seul FLAC stéréo 16 bits, en pièce jointe (`FRAX <date> <name> (line\|mix).flac`), si l'auditeur peut le télécharger. `mode=line` : la line telle quelle ; `mode=mix` : somme des deux pistes avec les gains linéaires `ambiance` / `line` (0–4, 1 par défaut), l'ambiance caviardée pour les utilisateurs et absente pour le public. Encodé par ffmpeg pendant l'envoi (2 exports à la fois, les suivants attendent) ; la durée est réécrite dans l'en-tête FLAC à la volée |
| `GET /api/spectrum/:track?from=&to=&buckets=` | Modérateurs. `buckets` lignes de 33 octets (crête puis 32 bandes, 0–255 en dB ; en-tête `X-Spectrum-Bands`). 202 `{ status: 'pending', progress }` pendant l'analyse initiale |
| `GET` / `PUT /api/admin/setlist` | Admins. `[{ id?, name, start, end, color?, listenScope, downloadScope, grants: [{ userId, listen, download }] }]` (portées : `private`, `members`, `public` ; les anciens `publicListen` / `publicDownload` sont encore acceptés) ; le `PUT` remplace toute la setlist (sans `id` = nouveau set, set absent = supprimé) |
| `GET` / `PUT /api/admin/redactions` | Modérateurs. `[{ id?, start, end, note? }]`, même principe |
| `POST /api/auth/signup` | `{ username, password }` → 201 `{ status: 'pending' }` : compte désactivé jusqu'à sa validation. 429 après 5 inscriptions par heure et par adresse |
| `GET /api/admin/users` | Modérateurs. Comptes `{ id, username, displayName, role, disabled, pending, createdAt, approvedAt, approvedBy }` |
| `POST /api/admin/users/:id/approve` | Modérateurs. Valide une inscription (400 si le compte n'est pas en attente) |
| `POST /api/admin/users`, `PATCH /api/admin/users/:id` | Admins. Prennent aussi `password` ; activer (`disabled: false`) un compte en attente le valide |
| `DELETE /api/admin/users/:id` | Admins : supprime un compte. Modérateurs : seulement les comptes « utilisateur » (refus d'une inscription, auteur de commentaires) |
| `GET /api/comments` | Comptes connectés. `[{ id, at, body, author, userId, createdAt }]`, sauf ceux tombant dans un set que le compte ne peut pas écouter (les modérateurs voient tout) |
| `POST /api/comments` | Comptes connectés. `{ at, body }` (secondes depuis le début, texte non vide de 1000 caractères au plus) → 201 le commentaire |
| `GET /api/admin/comments`, `DELETE /api/admin/comments/:id` | Modérateurs. Tous les commentaires, avec `username` et `role` de l'auteur ; suppression |
| `GET /*` | Le client (`dist/`) |

## Streaming

Les fichiers font plusieurs Go (~2 jours de stéréo), on ne les envoie donc pas tels quels :

1. le serveur découpe à la demande une **tranche exacte à l'échantillon près** avec ffmpeg (seek dans le FLAC, décodage, `atrim`), réencodée en petit FLAC autonome (sans perte ; ~20 ms par tranche de 5 s sur un fichier de 50 h) ;
2. le client (`src/lib/player.ts`, adapté du `Player` de timeline-editor) demande les tranches des deux pistes ~15 s en avance et les **programme sur une seule horloge Web Audio**, qui tourne à la fréquence des fichiers. Ambiance et line restent donc synchronisées à l'échantillon près, et les tranches se raccordent sans clic (le FLAC n'ajoute pas de padding d'encodeur) ;
3. chaque piste passe par un `GainNode` réglé par les réglettes ; si le navigateur ne sait pas décoder le FLAC, le client passe en WAV ;
4. un seek ou une pause annule les téléchargements en cours, et le serveur tue alors les ffmpeg correspondants.

Débit : environ 2 × 0.7 Mbit/s pour de la musique (FLAC), moins pour du silence.

## Composants

`src/components/{ClockTransport,Tracklist,VolumeControl,SetlistEditor}` et `src/theme.ts` sont des **copies** de `component-draft/src` du repo playground (leur banc d'essai, avec tests et playgrounds). Elles sont versionnées pour que l'app se builde seule (en container par exemple). Après une modification dans component-draft :

```bash
npm run sync-components   # playground cloné à côté, en ../frax-player
COMPONENT_DRAFT=/chemin/vers/component-draft npm run sync-components
```

**À reporter dans component-draft** avant le prochain `sync-components` (sinon écrasé) : `ClockTransport` a gagné un poussoir de panneau à 4 h (`panelPusher`, `v-model:panelOpen`, `panelLabel`, slot `panel`), un poussoir de notes à 8 h (`notePusher`, `v-model:noteOpen`, `noteLabel`, slot `note`), des repères sur l'anneau des jours (`marks`, `markColor`) et un tiroir du haut (`topDrawerOpen`, slot `top`) ; `Tracklist` a gagné `downloadable` en fonction et `locked` / `lockedLabel` ; `SetlistEditor` a gagné `title`, `itemLabel`, `v-model:selected` et `inspector` (voir leurs README).

## Docker

`compose.yaml` décrit la base de **développement** (`db` : MariaDB 10.11.19, port `DB_PORT` sur 127.0.0.1, données dans le volume `db-data`, base de test `frax_test` créée au premier démarrage par `docker/mariadb/init.sql`), et en option le player containerisé (profil `app`) :

```bash
docker compose up -d db                 # la base seule, pour npm run dev / npm test
docker compose --profile app up -d      # base + player sur http://localhost:3000 (adapter le chemin du volume audio)
docker compose down                     # arrêt (les données restent dans le volume db-data ; -v pour les effacer)
```

Le `Dockerfile` (client + serveur, ffmpeg d'Alpine via `FFMPEG` / `FFPROBE`) prend les mêmes variables :

- Volume `/audio` : les deux FLAC (lecture seule suffit), noms via `AMBIANCE_FILE` / `LINE_FILE`.
- Volume `/data` : le cache des spectres (`CACHE_DIR=/data/cache`), et l'ancien `setlist.json` à importer. Accessible en écriture à l'utilisateur `node` (uid 1000).
- `DATABASE_URL` requis. Le serveur s'arrête proprement sur SIGTERM.

## Limites connues

- Le mix exporté est une somme sans limiteur, comme dans le navigateur : deux pistes fortes à 0 dB peuvent saturer. Baisser un volume dans le tiroir avant d'exporter.
- Web Audio : sur mobile, la lecture s'arrête quand l'écran se verrouille (pas de lecture en arrière-plan comme avec un `<audio>`).
- Un réseau trop lent pour tenir ~1.4 Mbit/s produit des trous (la tranche en retard est jouée à partir du point courant), pas de re-buffering.
