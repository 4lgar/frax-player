# ClockTransport

Cadran d'horloge SVG servant de contrôle de transport du lecteur FRAX. Il est carré, en noir et blanc, avec la police Josefin Slab. Quatre aiguilles draggables (jour, heure, minute, seconde) déplacent la position de lecture. Tirer la **couronne** (bord droit, à 3 h) affiche le slot `tracklist` **dans le cadran**, à l'intérieur de la couronne des jours (par défaut : le composant [`Tracklist`](../Tracklist/README.md)). Le **poussoir** à 2 h fait sortir de sous le boîtier un **tiroir**, le slot `drawer` (par défaut : `ClockReadout`, avec la date, le temps écoulé et l'artiste en cours). Le **poussoir** à 4 h lance ou arrête la lecture (`v-model:playing`), comme le start/stop d'un chronographe.

> **Police** : le composant ne charge pas de police. La page hôte doit charger Josefin Slab 700, par exemple :
> `<link href="https://fonts.googleapis.com/css2?family=Josefin+Slab:wght@400;700&display=swap" rel="stylesheet">`

```vue
<ClockTransport
  v-model="timestamp"
  v-model:playing="playing"
  start-date="2026-06-12T18:00:00+02:00"
  end-date="2026-06-15T06:00:00+02:00"
  :artists="artists"
  @seek="(ts) => player.seek(ts)"
>
  <template #tracklist="s"><Tracklist v-bind="s.bind" /></template>
  <template #drawer="s">
    <ClockReadout v-bind="s" />
    <VolumeControl v-model="volumes" />
  </template>
</ClockTransport>
```

Le composant n'émet aucun son : le parent joue l'audio, écoute `update:playing` et `seek`, et renvoie la position dans `v-model`.

Le timestamp est exprimé en **secondes depuis `startDate`**. Il est toujours borné à `[0, endDate − startDate]`.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `ClockTransport.vue` | Composant |
| `ClockReadout.vue` | Fenêtre par défaut du tiroir (datetime, T+, artiste). Réutilisable dans un slot `drawer` personnalisé : `<ClockReadout v-bind="scope" />` |
| `types.ts` | `Artist`, `HandName`, `ClockColors`, `DEFAULT_COLORS`, `DateInput` |
| `clockMath.ts` | Fonctions pures : config, timestamp ↔ angles, rotation avec report, easing, formatage |
| `dialGeometry.ts` | Fonctions pures : géométrie SVG du cadran carré (contours, segments, graduations, libellés) |
| `dayNight.ts` | Fonctions pures : `isDaytime` et les tracés SVG du soleil (rayons alternés longs/courts, façon soleil vénitien), de la lune en croissant et de l'étoile |
| `xGlyph.ts` | Contour du « X » de Josefin Slab Bold (police SIL OFL), utilisé par l'intro |
| `clockMath.test.ts` / `dialGeometry.test.ts` / `ClockTransport.test.ts` | Tests Vitest |

## Props

| Prop | Type | Défaut | Description |
| --- | --- | --- | --- |
| `modelValue` | `number` | `0` | Timestamp courant en secondes (`v-model`) |
| `startDate` | `Date \| string \| number` | **requis** | Datetime du timestamp 0 |
| `endDate` | `Date \| string \| number` | **requis** | Datetime max. Fixe la borne haute et le nombre de jours calendaires du cercle extérieur (aiguille des jours) |
| `artists` | `Artist[]` (`{ name, start, end, color? }`, en s) | `[]` | Sets affichés en arcs sur le cercle des jours, et passés au slot `tracklist`. Avec une `color`, l'arc prend la couleur du set |
| `size` | `number` | `360` | Taille du cadran en px. Le slot `tracklist` s'affiche dans ce même carré |
| `intro` | `boolean` | `true` | Joue l'intro « X » au montage |
| `introDuration` | `number` | `3600` | Durée de l'intro en ms |
| `seekDuration` | `number` | `1200` | Durée de l'animation (easing) vers un artiste, en ms |
| `hourCycle` | `12 \| 24` | `12` | Nombre d'heures par tour de l'aiguille des heures |
| `utcOffsetMinutes` | `number \| null` | `null` | Décalage UTC de l'heure affichée. `null` = décalage du navigateur à `startDate` |
| `locale` | `string` | `'fr-CH'` | Locale des dates et des noms de jours |
| `fontFamily` | `string` | `"'Josefin Slab', 'Rockwell', serif"` | Police (CSS `font-family`) des chiffres, des libellés et de la line-up |
| `daylight` | `[number, number]` | `[6, 21]` | Heures de lever et de coucher (heure locale affichée, fractions permises : `5.5` = 05:30). Elles pilotent le soleil ou la lune dans le losange de l'aiguille des jours. Une plage qui passe minuit est acceptée |
| `colors` | `Partial<ClockColors>` | `{}` | Surcharges fusionnées avec `DEFAULT_COLORS` (noir et blanc) |
| `tracklistOpen` | `boolean` | `false` | Ouverture du slot `tracklist`, qui remplace le cadran (`v-model:tracklistOpen`, basculé par la couronne) |
| `closeOnSelect` | `boolean` | `true` | Referme la tracklist quand un artiste est choisi (`select` du scope), pour que l'animation des aiguilles soit visible |
| `drawerOpen` | `boolean` | `true` | Tiroir sorti sous le boîtier (`v-model:drawerOpen`, basculé par le poussoir à 2 h) |
| `drawerPusher` | `boolean` | `true` | Affiche le poussoir à 2 h |
| `playing` | `boolean` | `false` | État de lecture (`v-model:playing`), basculé par le poussoir à 4 h et la barre d'espace |
| `playPusher` | `boolean` | `true` | Affiche le poussoir à 4 h |
| `playIndicator` | `boolean` | `true` | Grave l'état de lecture (▶ / ❚❚) sous « FRAX » sur le cadran |
| `panelPusher` | `boolean` | `false` | Affiche à 4 h, **à la place** du poussoir lecture, un poussoir qui montre le slot `panel` dans le cadran |
| `panelOpen` | `boolean` | `false` | Panneau affiché (`v-model:panelOpen`). Le panneau et la tracklist partagent la place : ouvrir l'un ferme l'autre |
| `notePusher` | `boolean` | `false` | Affiche à 8 h (côté gauche) un poussoir qui montre le slot `note` dans le cadran |
| `noteOpen` | `boolean` | `false` | Panneau de notes affiché (`v-model:noteOpen`). Tracklist, panneau et notes : un seul à la fois |
| `noteLabel` | `string` | `'Ouvrir les notes'` | `aria-label` du poussoir de notes |
| `marks` | `number[]` | `[]` | Timestamps marqués d'un trait de 1 px (quelle que soit la taille) en travers de l'anneau des jours, par ex. des commentaires |
| `markColor` | `string` | `'#ffffff'` | Couleur des repères |
| `topDrawerOpen` | `boolean` | `false` | Sort le tiroir du haut (slot `top`) : il glisse de derrière le bord haut du boîtier, par-dessus ce qui est au-dessus (sans décaler la montre) |
| `panelLabel` | `string` | `'Ouvrir le panneau'` | `aria-label` du poussoir du panneau |
| `disabled` | `boolean` | `false` | Désactive le drag, le clavier, la lecture et la sélection d'artiste |

## Events

| Event | Payload | Quand |
| --- | --- | --- |
| `update:modelValue` | `timestamp: number` | En continu pendant le drag (secondes entières), à chaque pas clavier, et une fois à la fin d'une animation de seek |
| `seek` | `timestamp: number` | Position finale : au relâchement du drag, à chaque pas clavier, à la fin de l'animation vers un artiste ou d'un `seekTo()` |
| `drag-start` | `hand: HandName` | Début du drag d'une aiguille |
| `drag-end` | `hand: HandName, timestamp: number` | Fin du drag |
| `artist-select` | `artist: Artist` | Artiste choisi dans la tracklist, avant l'animation |
| `update:tracklistOpen` | `open: boolean` | Clic sur la couronne, ou sélection d'un artiste si `closeOnSelect` |
| `update:drawerOpen` | `open: boolean` | Clic sur le poussoir à 2 h |
| `update:panelOpen` | `open: boolean` | Clic sur le poussoir du panneau (`panelPusher`), ou fermeture par la couronne |
| `update:noteOpen` | `open: boolean` | Clic sur le poussoir de notes (`notePusher`), ou fermeture par un autre panneau |
| `update:playing` | `playing: boolean` | Clic sur le poussoir à 4 h, ou barre d'espace sur le cadran. Émis dans le handler du clic : le parent peut y démarrer l'audio (politique d'autoplay) |
| `intro-end` | — | Fin de l'intro |

Pour le lecteur audio : écouter `seek` pour déplacer la lecture, `update:playing` pour lancer / arrêter, et `update:modelValue` (via `v-model`) pour l'affichage.

## Slots

| Slot | Scope | Description |
| --- | --- | --- |
| `tracklist` | `TracklistSlotScope` : `{ artists, timestamp, currentArtist, startDate, utcOffsetMinutes, locale, disabled, select(artist), highlight(artist \| null), close(), bind }` | Contenu affiché dans le cadran quand la couronne est tirée. Défaut : `<Tracklist v-bind="bind" />`. `select` anime les aiguilles jusqu'au set puis émet `seek` ; `highlight` fait ressortir son segment sur la couronne des jours ; `bind` regroupe les props et listeners prêts pour un `Tracklist` |
| `note` | `{ close, timestamp, label, seek }` | Contenu du cadran quand le poussoir de notes est enfoncé (`notePusher`). `seek(ts)` y amène les aiguilles (animé, puis `seek` émis) |
| `top` | — | Contenu du tiroir du haut (`topDrawerOpen`) |
| `panel` | `{ close }` | Contenu du cadran quand le poussoir du panneau est enfoncé (`panelPusher`), au même endroit que la tracklist. Par ex. un compte (connexion, déconnexion) |
| `drawer` | `DrawerSlotScope` : `{ timestamp, label, elapsed, total, artist, playing }` | Contenu du tiroir. Défaut : `<ClockReadout v-bind="scope" />`. Par ex. `ClockReadout` + `VolumeControl` |

Les deux slots acceptent n'importe quel contenu : `Tracklist` et `VolumeControl` remplissent leur conteneur et fonctionnent dans l'un comme dans l'autre (voir le playground, groupe « Slots »).

## Méthodes exposées (`ref`)

| Méthode | Description |
| --- | --- |
| `playIntro()` | Rejoue l'intro |
| `seekTo(ts: number)` | Anime les aiguilles jusqu'à `ts`, puis émet `update:modelValue` et `seek` |
| `togglePlaying()` | Comme un appui sur le poussoir à 4 h |

## Comportement

- **Drag** (pointer events : souris, tactile, stylet) : chaque mouvement est converti en delta d'angle, puis en secondes selon la période de l'aiguille (seconde 60 s, minute 1 h, heure 12/24 h, jour = nombre de jours × 24 h). Le report est donc naturel : tourner la minute de 59 à 0 incrémente l'heure. On peut saisir une aiguille n'importe où sur sa longueur. Les aiguilles du dessus (seconde, puis minute, puis heure) ont la priorité quand elles se superposent. La pointe de l'aiguille des jours dépasse sur le cercle extérieur pour qu'on puisse toujours l'attraper.
- **Composant contrôlé** : pendant un drag, le cadran suit une valeur locale, même sans `v-model`. Au repos, il affiche `modelValue`.
- **Clavier** (le SVG a `role="slider"`) : ←/→ ±1 min, ↑/↓ ±1 h, PageUp/PageDown ±1 jour, Maj ×10, Home/End pour les bornes, Espace = lecture / pause.
- **Couronne des jours** (le bord du cadran) : un secteur par jour calendaire couvert par `[startDate, endDate]`. Les zones hors enregistrement sont hachurées, les sets sont dessinés en segments gris, l'artiste courant en couleur `accent`. Un set qui a une `color` peint son segment de la bande dans sa couleur (plus large, et encore plus pour le set en cours). L'aiguille des jours (fine, terminée par un losange) s'arrête au milieu de la couronne, y compris dans les coins. Le losange contient un indicateur jour/nuit (soleil ou lune selon `daylight`), qui reste toujours droit et passe de l'un à l'autre en fondu.
- **Aiguilles en noir et blanc** : on les distingue par leur forme. Heure : courte et épaisse. Minute : longue et moyenne. Seconde : fil avec contrepoids et anneau. Jour : fil avec un losange sur la couronne, qui contient le soleil ou la lune.
- **Couronne et poussoirs** : rien n'indique visuellement leur rôle, c'est volontaire (la DA invite à chercher par soi-même). Seuls des `aria-label` le décrivent. La couronne est crantée et reste tirée tant que la tracklist est ouverte. Le poussoir à 2 h est lisse, avec une rainure, et reste enfoncé tant que le tiroir est rentré. Le poussoir du panneau (`panelPusher`, à 4 h à la place du poussoir lecture) a une tête pleine et reste enfoncé tant que le panneau est affiché. Le poussoir lecture à 4 h a deux rainures et reste enfoncé pendant la lecture ; l'état est aussi gravé sous « FRAX » (▶ à l'arrêt, ❚❚ en lecture, `playIndicator`).
- **Tiroir** : il fait partie du boîtier (même gris `ring`, rails latéraux, fenêtres noires). Il glisse depuis l'arrière du bord inférieur et prend la hauteur de son contenu. Seul le poussoir l'ouvre et le ferme. Il est toujours présent dans le DOM, avec `aria-hidden` et `inert` quand il est fermé, pour que l'animation fonctionne dans les deux sens sans que ses contrôles restent focalisables.
- **Tracklist** : la couronne affiche le slot `tracklist` dans la zone du cadran. La couronne des jours, ses segments et l'aiguille des jours restent visibles autour. On peut toujours faire tourner l'aiguille des jours, et la liste suit. Avec le `Tracklist` par défaut : survoler ou focaliser un artiste fait ressortir son segment sur la couronne, la liste se centre sur l'artiste courant (inversé, avec sa progression), et au clic la liste se referme si `closeOnSelect`, les aiguilles s'animent jusqu'au début du set, puis `seek` est émis.
- **Migration** depuis la version précédente : `timelineOpen` → `tracklistOpen`, `showReadout` → `drawerOpen`, `readoutPusher` → `drawerPusher` (et leurs events `update:*`) ; slot `readout` → `drawer` ; slot `artist` → slot `artist` du `Tracklist` (`<template #tracklist="s"><Tracklist v-bind="s.bind"><template #artist="…">…</template></Tracklist></template>`).
- **Intro** :
  1. le contour du « X » de Josefin Slab Bold se trace ;
  2. il se remplit ;
  3. les 4 aiguilles se posent exactement sur ses diagonales (mêmes angles, même épaisseur) et les empattements s'effacent ;
  4. les aiguilles s'affinent et tournent jusqu'à la position courante, pendant que le cadran apparaît.
