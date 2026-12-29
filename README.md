# FRAX player

Version « hello world » pour valider le déploiement (Infomaniak, Node.js managé) : même structure que le lecteur (Vue 3 + Vite côté client, Fastify côté serveur, TypeScript exécuté directement par Node), sans l'application.

## Déploiement

| Réglage | Valeur |
| --- | --- |
| Commande de build | `npm install && npm run build` |
| Commande d'exécution | `npm start` |
| Port d'écoute | `3000` (ou `PORT`) |
| Node | ≥ 22.18 (exécute `server/*.ts` sans compilation) |

`npm run build` vérifie les types puis construit le client dans `dist/`; `npm start` lance le serveur, qui sert l'API et `dist/`. `.npmrc` (`include=dev`) garde les devDependencies (vite, vue-tsc) même si l'hébergeur définit `NODE_ENV=production`.

## Vérifier

La page d'accueil affiche le résultat de `GET /api/health`, c'est-à-dire ce dont le vrai lecteur aura besoin sur l'hébergeur :

- **ffmpeg / ffprobe** (découpe et analyse des FLAC) : `FFMPEG` / `FFPROBE` s'ils sont définis, sinon les binaires statiques installés par npm (`ffmpeg-static`, `@ffprobe-installer/ffprobe`, autorisés dans `allowScripts`), car l'hébergement n'a pas ffmpeg ;
- **audioDir** (`AUDIO_DIR`, défaut `./audio`) : dossier des deux fichiers FLAC ;
- **dataDir** (`DATA_DIR`, défaut `./data`) : dossier inscriptible (setlist, cache des spectres).

## Développement

```sh
npm install
npm run dev    # API sur :3000 + vite sur :5190
npm test
```
