# FRAX · player

Page web de réécoute de la captation FRAX : un `ClockTransport` pilote la lecture de **deux gros fichiers FLAC** (ambiance et line, rendus par `timeline-editor` dans le repo [frax-player-playground](https://github.com/4lgar/frax-player-playground)), streamés par un serveur Node.

- **Fastify** sert l'API et le client buildé, dans **un seul process** : prêt à être containerisé.
- **Vue 3 + Vite** côté client. Les composants viennent de `component-draft`, dans le playground (copiés, voir plus bas).

```bash
npm install
npm run dev     # API sur :3000 (node --watch) + vite sur http://localhost:5190 (proxy /api)
npm run build   # type-check + build du client dans dist/
npm start       # production : API + dist/ sur :3000
npm test        # Vitest (serveur ; ffmpeg requis)
```

Prérequis : Node ≥ 22.18 (le serveur est en TypeScript, exécuté tel quel par Node). **ffmpeg / ffprobe** : `npm install` installe des binaires statiques (`ffmpeg-static`, `@ffprobe-installer/ffprobe`, autorisés dans `allowScripts` du `package.json`), utilisés quand `FFMPEG` / `FFPROBE` ne sont pas définis. `.npmrc` (`include=dev`) garde les devDependencies nécessaires au build même avec `NODE_ENV=production`.

## Déploiement (Infomaniak, Node.js managé)

| Réglage | Valeur |
| --- | --- |
| Commande de build | `npm install && npm run build` |
| Commande d'exécution | `npm start` |
| Port d'écoute | `3000` |

Mise à jour : `git pull` sur le serveur, puis rebuild et redémarrage. `audio/` et `data/` (setlist, historique, cache des spectres) ne sont pas versionnés et restent en place. Définir `SETLIST_TOKEN` en production.

## La page

| Contrôle | Effet |
| --- | --- |
| Aiguilles (drag), flèches du clavier | Déplacer la position de lecture |
| Bouton du tiroir, barre d'espace | Lecture / pause (le bouton s'inverse en lecture et pulse pendant le chargement) |
| Couronne (3 h) | Setlist dans le cadran (composant `Tracklist`) ; un clic sur un set y va. Le bouton « Éditer la setlist » ouvre l'éditeur |
| Flèche au bout d'un set (line-up) | Popup « Télécharger le set » : **Line** (la line telle qu'enregistrée) ou **Mix d'écoute** (ambiance + line aux volumes actuels du tiroir), en FLAC stéréo |
| Poussoir à 2 h | Tiroir : bouton lecture / pause et les deux réglettes de volume (`VolumeControl`), ambiance et line |

Les volumes sont mémorisés dans le navigateur (localStorage).

## Configuration (variables d'environnement)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `AUDIO_DIR` | `./audio` | Dossier des deux fichiers audio (un volume, en container) |
| `AMBIANCE_FILE` | `ambiance.flac` | Nom du fichier ambiance dans `AUDIO_DIR` |
| `LINE_FILE` | `line.flac` | Nom du fichier line dans `AUDIO_DIR` |
| `SETLIST_FILE` | `./data/setlist.json` | Setlist (un volume aussi). Absent ou vide = setlist vide |
| `START_DATE` | `2025-08-08T16:30:00+02:00` | Datetime du premier échantillon des deux fichiers (origine de la timeline de timeline-editor) |
| `UTC_OFFSET_MINUTES` | décalage de `START_DATE` | Fuseau de l'heure affichée par le cadran (120 = CEST) |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Écoute HTTP |
| `SETLIST_TOKEN` | *(vide)* | Si défini, enregistrer la setlist exige ce jeton (saisi une fois dans l'éditeur, gardé par le navigateur). **À définir en production** : sans lui, tout visiteur peut modifier la setlist |
| `CACHE_DIR` | `./data/cache` | Analyses de spectre (quelques Mo par piste), gardées entre deux démarrages |
| `STATIC_DIR` | `./dist` | Client buildé (pas servi s'il manque, par ex. en dev) |
| `FFMPEG` / `FFPROBE` | binaires npm, sinon `ffmpeg` / `ffprobe` | Binaires |
| `MAX_SLICERS` | `8` | Process ffmpeg simultanés au maximum |

Les deux fichiers doivent avoir la même fréquence d'échantillonnage et commencer à `START_DATE` (c'est le cas des exports de `npm run render` dans timeline-editor : même longueur, 16 bits / 44.1 kHz). Remplacer un fichier dans le volume est pris en compte sans redémarrage (sondage relancé au changement de date de modification).

## Setlist

`SETLIST_FILE` contient un tableau JSON, vide pour le moment (`data/setlist.json` = `[]`). Il est relu à chaque modification, et le client le recharge toutes les 5 minutes et quand l'onglet redevient visible. `start` / `end` sont des secondes depuis `START_DATE` **ou** des datetimes ISO :

```json
[
  { "name": "Mira Solenne", "start": "2025-08-08T22:00:00+02:00", "end": "2025-08-09T00:00:00+02:00" },
  { "name": "Kollektiv Brume", "start": 27000, "end": 34200 }
]
```

Un fichier invalide renvoie une erreur 500 explicite sur `/api/setlist` (et la page reste utilisable, sans setlist). `color` est facultatif (`#rgb` ou `#rrggbb`) : le set prend cette couleur sur la bande du cadran.

### Éditeur

« Éditer la setlist » (sous la line-up) ouvre le `SetlistEditor` dans un pop-over : spectre des deux pistes sur une timeline horizontale, sets en blocs colorés aux marqueurs in / out déplaçables, zoom à la molette, I / O à la position de lecture (la lecture continue pendant l'édition). « Enregistrer » écrit le fichier (`PUT /api/setlist`) avec des datetimes ISO, de façon atomique. La version précédente est gardée dans `setlist-history/` à côté du fichier (30 dernières).

Le spectre vient d'une analyse faite **une fois par fichier** en tâche de fond au démarrage du serveur : environ 1 min par piste sur la machine de dev pour 50 h de test, sans doute quelques minutes pour de la vraie musique. Pendant l'analyse, l'éditeur affiche sa progression. Le résultat (une ligne par seconde : crête + 32 bandes) est gardé dans `CACHE_DIR`. Quand on zoome en dessous d'une ligne par seconde (fenêtres de 20 min au plus), le serveur analyse directement la fenêtre affichée.

## API

| Route | Réponse |
| --- | --- |
| `GET /api/config` | `{ startDate, utcOffsetMinutes, sampleRate, frames, duration, tracks: [{ name, frames, version }] }`. 503 si un fichier audio manque |
| `GET /api/setlist` | `[{ name, start, end, color? }]` en secondes, triés |
| `PUT /api/setlist` | Enregistre la setlist (même format, secondes ou ISO). `Authorization: Bearer <SETLIST_TOKEN>` si le jeton est défini |
| `GET /api/spectrum/:track?from=&to=&buckets=` | `buckets` lignes de 33 octets (crête puis 32 bandes, 0–255 en dB ; en-tête `X-Spectrum-Bands`). 202 `{ status: 'pending', progress }` pendant l'analyse initiale |
| `GET /api/audio/:track?from=&frames=&format=&v=` | `frames` échantillons de `ambiance` ou `line` à partir de l'échantillon `from` (max 60 s), en FLAC (défaut) ou `wav`. Avec `v` (= `version`), la réponse est cachable indéfiniment |
| `GET /api/export?from=&to=&mode=&ambiance=&line=&name=` | Le passage `from`–`to` (s, 12 h max) en un seul FLAC stéréo 16 bits, en pièce jointe (`FRAX <date> <name> (line\|mix).flac`). `mode=line` : la line telle quelle ; `mode=mix` : somme des deux pistes avec les gains linéaires `ambiance` / `line` (0–4, 1 par défaut). Encodé par ffmpeg pendant l'envoi (2 exports à la fois, les suivants attendent) ; la durée est réécrite dans l'en-tête FLAC à la volée |
| `GET /*` | Le client (`dist/`) |

## Streaming

Les fichiers font plusieurs Go (~2 jours de stéréo), on ne les envoie donc pas tels quels :

1. le serveur découpe à la demande une **tranche exacte à l'échantillon près** avec ffmpeg (seek dans le FLAC, décodage, `atrim`), réencodée en petit FLAC autonome (sans perte ; ~20 ms par tranche de 5 s sur un fichier de 50 h) ;
2. le client (`src/lib/player.ts`, adapté du `Player` de timeline-editor) demande les tranches des deux pistes ~15 s en avance et les **programme sur une seule horloge Web Audio**, qui tourne à la fréquence des fichiers. Ambiance et line restent donc synchronisées à l'échantillon près, et les tranches se raccordent sans clic (le FLAC n'ajoute pas de padding d'encodeur) ;
3. chaque piste passe par un `GainNode` réglé par les réglettes ; si le navigateur ne sait pas décoder le FLAC, le client passe en WAV ;
4. un seek ou une pause annule les téléchargements en cours, et le serveur tue alors les ffmpeg correspondants.

Débit : environ 2 × 0.7 Mbit/s pour de la musique (FLAC), moins pour du silence.

## Composants

`src/components/{ClockTransport,Tracklist,VolumeControl}` et `src/theme.ts` sont des **copies** de `component-draft/src` du repo playground (leur banc d'essai, avec tests et playgrounds). Elles sont versionnées pour que l'app se builde seule (en container par exemple). Après une modification dans component-draft :

```bash
npm run sync-components   # playground cloné à côté, en ../frax-player
COMPONENT_DRAFT=/chemin/vers/component-draft npm run sync-components
```

## Docker

`Dockerfile` (client + serveur, ffmpeg d'Alpine via `FFMPEG` / `FFPROBE`) — jamais construit pour l'instant et `compose.yaml` (exemple) :

```bash
docker build -t frax-player .
docker run -p 3000:3000 \
  -v "/chemin/vers/les/flac:/audio:ro" \
  -v "$PWD/data:/data" \
  -e AMBIANCE_FILE=ambiance.flac -e LINE_FILE=line.flac \
  frax-player
# ou : docker compose up -d   (adapter le chemin du volume audio dans compose.yaml)
```

- Volume `/audio` : les deux FLAC (lecture seule suffit), noms via `AMBIANCE_FILE` / `LINE_FILE`.
- Volume `/data` : `setlist.json`, `setlist-history/` et le cache des spectres (`CACHE_DIR=/data/cache`). Sans volume monté, la setlist part vide. Le dossier monté doit être **accessible en écriture** à l'utilisateur `node` (uid 1000), pour l'éditeur et le cache.
- Toutes les autres variables du tableau ci-dessus s'appliquent. Le serveur s'arrête proprement sur SIGTERM.

## Limites connues

- Le mix exporté est une somme sans limiteur, comme dans le navigateur : deux pistes fortes à 0 dB peuvent saturer. Baisser un volume dans le tiroir avant d'exporter.
- Web Audio : sur mobile, la lecture s'arrête quand l'écran se verrouille (pas de lecture en arrière-plan comme avec un `<audio>`).
- Un réseau trop lent pour tenir ~1.4 Mbit/s produit des trous (la tranche en retard est jouée à partir du point courant), pas de re-buffering.
