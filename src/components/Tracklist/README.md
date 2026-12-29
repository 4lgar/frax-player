# Tracklist

Line-up des artistes groupée par jour : heure de début, nom, et l'artiste courant **inversé** (noir sur blanc) avec une barre de progression. Le composant **remplit son conteneur** (largeur et hauteur 100 %, défilement interne) : il se pose dans le cadran du `ClockTransport` (slot `tracklist`, c'est son contenu par défaut), dans son tiroir (slot `drawer`, avec `maxHeight`) ou dans n'importe quelle boîte.

```vue
<!-- dans le cadran : le scope du slot contient tout (props + listeners) -->
<ClockTransport …>
  <template #tracklist="s"><Tracklist v-bind="s.bind" /></template>
</ClockTransport>

<!-- seul -->
<Tracklist :artists="artists" :timestamp="ts" start-date="2025-08-08T16:30:00+02:00" @select="(a) => player.seek(a.start)" />
```

Le timestamp est exprimé en **secondes depuis `startDate`**.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `Tracklist.vue` | Composant |
| `types.ts` | `TracklistColors`, `DEFAULT_COLORS` ; réexporte `Artist` et `DateInput` de ClockTransport |
| `tracklistLogic.ts` | Fonctions pures : tri, groupement par jour calendaire, heures, progression. Les conversions d'heure murale réutilisent `ClockTransport/clockMath.ts`, pour afficher les mêmes heures que le cadran |
| `tracklistLogic.test.ts` / `Tracklist.test.ts` | Tests Vitest |

## Props

| Prop | Type | Défaut | Description |
| --- | --- | --- | --- |
| `artists` | `Artist[]` | `[]` | Sets à lister (`start` / `end` en s). Triés par début |
| `timestamp` | `number` | `0` | Position de lecture (s) : désigne l'artiste courant et sa progression |
| `startDate` | `Date \| string \| number` | **requis** | Datetime du timestamp 0 (heures et jours) |
| `utcOffsetMinutes` | `number \| null` | `null` | Décalage UTC des heures affichées. `null` = décalage du navigateur à `startDate` |
| `locale` | `string` | `'fr-CH'` | Locale des heures et des jours |
| `title` | `string` | `'Line-up'` | Titre de l'en-tête |
| `header` | `boolean` | `true` | Affiche l'en-tête (titre + heure courante) |
| `emptyLabel` | `string` | `'Aucun artiste'` | Texte quand la liste est vide |
| `maxHeight` | `number \| null` | `null` | Hauteur max en px ; `null` = hauteur du conteneur |
| `autoScroll` | `boolean` | `true` | Centre l'artiste courant au montage |
| `editable` | `boolean` | `false` | Affiche le bouton d'édition sous la liste |
| `editLabel` | `string` | `'Éditer la setlist'` | Libellé de ce bouton |
| `downloadable` | `boolean \| (artist) => boolean` | `false` | Affiche un bouton de téléchargement (flèche) au bout de chaque ligne ; une fonction choisit les lignes (les autres gardent la place du bouton) |
| `locked` | `(artist) => boolean \| null` | `null` | Lignes verrouillées (nom estompé + cadenas), par ex. les sets auxquels l'auditeur n'a pas accès. Elles restent cliquables |
| `lockedLabel` | `string` | `'Accès restreint'` | Libellé accessible du cadenas |
| `downloadLabel` | `string` | `'Télécharger'` | Libellé accessible de ces boutons (suivi du nom de l'artiste) et infobulle |
| `fontFamily` | `string` | `FRAX_THEME.fontFamily` | Police CSS (la page hôte charge Josefin Slab) |
| `colors` | `Partial<TracklistColors>` | `{}` | `face`, `surface` (survol), `ink`, `muted` |
| `disabled` | `boolean` | `false` | Désactive la sélection |

## Events

| Event | Payload | Quand |
| --- | --- | --- |
| `select` | `artist: Artist` | Clic sur un artiste. Le parent décide quoi faire (dans le ClockTransport : animation des aiguilles puis `seek`) |
| `edit` | — | Clic sur le bouton d'édition (`editable`) : le parent ouvre son éditeur (par ex. `SetlistEditor` dans un pop-over) |
| `download` | `artist: Artist` | Clic sur le bouton de téléchargement d'une ligne (`downloadable`) : le parent propose l'export du set. Ne sélectionne pas l'artiste |
| `highlight` | `artist: Artist \| null` | Survol / focus d'un artiste, `null` à la sortie (dans le ClockTransport : segment mis en relief sur la couronne des jours) |

Pas de `v-model` : la liste ne modifie pas la position, elle propose un artiste.

## Slots

| Slot | Scope | Description |
| --- | --- | --- |
| `artist` | `{ artist, active, range, progress }` | Contenu d'une ligne (`range` = `"22:00–23:30"`, `progress` dans `[0, 1]`) |

## Méthodes exposées

| Méthode | Description |
| --- | --- |
| `scrollToActive()` | Centre la liste sur l'artiste courant |

## Comportement

- Un set est rangé sous le jour calendaire de son **début** (un set de 23:00 à 01:00 reste sous vendredi).
- Les lignes sont des `<button>` : Tab pour naviguer, Entrée / Espace pour choisir. Avec `downloadable`, le bouton de téléchargement suit chaque ligne dans l'ordre de tabulation.
- En-têtes de jour collants pendant le défilement.
- Un set avec une `color` montre une pastille de sa couleur devant son nom.
