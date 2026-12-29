# SetlistEditor

Éditeur de setlist sur une **timeline horizontale** : règle en heure murale, bande des sets, une piste de **spectre** par fichier audio (spectrogramme en niveaux de gris, basses en bas, avec l'enveloppe de crête), et une vue d'ensemble de tout l'enregistrement. Chaque set est un bloc **coloré** avec un nom et des marqueurs **IN / OUT** déplaçables. Prévu pour être affiché dans un **pop-over** (par ex. un `<dialog>` de la page hôte) : il prend toute la largeur de son conteneur.

> Exception à la charte : la demande est un outil d'édition dans un pop-over, avec des boutons libellés et des couleurs par set. Le reste du lecteur reste noir et blanc et « objet ».

```vue
<dialog ref="dialog">
  <SetlistEditor
    v-model="draft"
    v-model:playing="playing"
    :start-date="startDate"
    :end-date="endDate"
    :timestamp="timestamp"
    :load-spectrum="loader"
    :dirty="JSON.stringify(draft) !== JSON.stringify(saved)"
    @seek="(ts) => player.seek(ts)"
    @save="(list) => api.save(list)"
    @cancel="dialog.close()"
  />
</dialog>
```

Le composant est **contrôlé** : il édite le brouillon `modelValue` et c'est le parent qui l'enregistre sur `save`.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `SetlistEditor.vue` | Composant |
| `types.ts` | `TimeView`, `SpectrumLane`, `SpectrumRequest`, `SpectrumResult`, `SpectrumLoader`, `SetlistEditorColors`, `DEFAULT_COLORS`, `SET_PALETTE`, `DEFAULT_LANES` |
| `timelineLogic.ts` | Fonctions pures : temps ↔ px, zoom / pan, graduations, opérations sur les sets, aimantation, hit-test, champs horaires |
| `spectrumLogic.ts` | Fonctions pures : octets du spectre → pixels, enveloppe de crête |
| `*.test.ts` | Tests Vitest |

## Props

| Prop | Type | Défaut | Description |
| --- | --- | --- | --- |
| `modelValue` | `Artist[]` (`{ name, start, end, color? }`) | `[]` | Brouillon édité (`v-model`). L'ordre est conservé ; le serveur trie à l'enregistrement |
| `startDate` / `endDate` | `Date \| string \| number` | **requis** | Bornes de l'enregistrement |
| `utcOffsetMinutes` | `number \| null` | `null` | Fuseau de l'heure affichée |
| `locale` | `string` | `'fr-CH'` | Locale des heures et des jours |
| `timestamp` | `number` | `0` | Position de lecture (s) : tête de lecture, cible de I / O et de « + Set » |
| `playing` | `boolean` | `false` | Lecture (`v-model:playing`) : bouton de la barre et barre d'espace |
| `lanes` | `{ id, label }[]` | line, ambiance | Pistes de spectre, de haut en bas (l'`id` est passé au loader) |
| `loadSpectrum` | `SpectrumLoader \| null` | `null` | Fournit le spectre d'une plage (voir plus bas). `null` = pistes vides |
| `palette` | `string[]` | `SET_PALETTE` | Couleurs proposées ; un nouveau set prend la moins utilisée |
| `laneHeight` | `number` | `84` | Hauteur d'une piste de spectre, en px |
| `dirty` | `boolean` | `false` | Active « Enregistrer » |
| `saving` | `boolean` | `false` | « Enregistrement… » |
| `message` | `string` | `''` | Ligne d'état de la barre (« Enregistré », erreur…) |
| `fontFamily` | `string` | `FRAX_THEME.fontFamily` | Police CSS |
| `colors` | `Partial<SetlistEditorColors>` | `{}` | `face`, `surface`, `ink`, `muted`, `line` |
| `disabled` | `boolean` | `false` | Lecture seule : on peut explorer et écouter, pas éditer |
| `title` | `string` | `'Setlist'` | Titre de la barre d'outils |
| `selected` | `number \| null` | `null` | Index du set sélectionné dans `modelValue` (`v-model:selected`) : le parent peut sélectionner un set et suivre la sélection |
| `inspector` | `boolean` | `true` | Affiche l'inspecteur sous la timeline ; `false` quand le parent édite lui-même le set sélectionné |
| `itemLabel` | `string` | `'Set'` | Nom d'un élément : bouton « + Set » et noms par défaut (« Set 3 ») ; par ex. « Caviardage » |

## Events

| Event | Payload | Quand |
| --- | --- | --- |
| `update:modelValue` | `setlist: Artist[]` | En continu pendant un drag ou la saisie du nom |
| `change` | `setlist: Artist[]` | Édition terminée (drag relâché, champ validé, suppression, annuler / rétablir) |
| `seek` | `timestamp: number` | Clic sur la règle ou un spectre, boutons ▶ de l'inspecteur |
| `update:playing` | `playing: boolean` | Bouton lecture, barre d'espace |
| `save` | `setlist: Artist[]` | Bouton « Enregistrer » |
| `cancel` | — | Bouton « Fermer » |
| `update:selected` | `index: number \| null` | Sélection changée (clic sur un set, nouveau set, suppression, Échap…) |

## Spectre (`loadSpectrum`)

```ts
type SpectrumLoader = (req: { lane: string; from: number; to: number; buckets: number; signal: AbortSignal }) =>
  Promise<{ status: 'ready'; bands: number; data: Uint8Array } | { status: 'pending'; progress: number }>
```

`data` contient `buckets` lignes de `1 + bands` octets : la crête, puis les bandes des basses vers les aigus, sur 0–255 en dB (0 = silence). Le composant demande une colonne par pixel pour la vue courante, 120 ms après le dernier zoom / pan (la requête précédente est annulée). En attendant, l'image précédente est étirée à la nouvelle vue. `pending` affiche « Analyse du spectre… n % » et le composant redemande toutes les 3 s.

## Méthodes exposées

| Méthode | Description |
| --- | --- |
| `zoomTo(start, end)` | Affiche la plage (s) |
| `centerOn(t)` | Centre la vue sur `t` sans changer le zoom |
| `showAll()` | Tout l'enregistrement |
| `addSetAt(t)` | Nouveau set à `t` (jusqu'au set suivant, 1 h max) |
| `undo()` / `redo()` | Historique des éditions (200 pas) |

## Interactions

- **Bande des sets** : glisser dans le vide crée un set, glisser un set le déplace, glisser un bord le redimensionne. Un clic sélectionne.
- **Marqueurs IN / OUT** du set sélectionné : ils traversent toutes les pistes, on les attrape aussi sur le spectre.
- **Aimantation** aux bords des autres sets et à la tête de lecture (8 px). Alt la désactive. Les temps sont arrondis à 1 s, ou à 0.1 s quand on a assez zoomé.
- **Spectre et règle** : glisser pour faire défiler, clic pour écouter à cet endroit (`seek`).
- **Molette** : zoom autour du pointeur. Défilement horizontal du trackpad ou Maj + molette : panoramique. Pincement : zoom.
- **Vue d'ensemble** : clic ou glisser pour déplacer la vue.
- **Clavier** (le composant doit avoir le focus, il le prend au clic) : Espace lecture, **I** / **O** in / out à la position de lecture (I sans sélection crée un set), Suppr supprime, Ctrl+Z / Ctrl+Maj+Z, +/− zoom, ←/→ défilement, Échap désélectionne (sans fermer le pop-over).
- **Inspecteur** du set sélectionné : nom, couleur (palette ou sélecteur), heures IN / OUT éditables (`22:14`, `22:14:05`, `22:14:05.5`, même jour), « ← lecture », ▶ (écoute depuis l'in, ou les 10 s avant l'out), durée, suppression.
