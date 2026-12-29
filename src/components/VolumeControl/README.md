# VolumeControl

Une **réglette** par piste (par défaut : ambiance et line), façon règle graduée d'horlogerie : rainure, partie pleine jusqu'au curseur, curseur rectangulaire à une rainure (comme les poussoirs du ClockTransport), graduations tous les 6 dB et repère long à 0 dB. Les volumes sont en **dB** ; le bas de la réglette est le silence. Le composant **remplit la largeur de son conteneur** : tiroir du `ClockTransport` (slot `drawer`), cadran (slot `tracklist`) ou n'importe quelle boîte.

```vue
<ClockTransport …>
  <template #drawer="s">
    <ClockReadout v-bind="s" />
    <VolumeControl v-model="volumes" />
  </template>
</ClockTransport>
```

```ts
const volumes = ref<Volumes>({ ambiance: -6, line: 0 })
watch(volumes, (v) => player.setGain('line', dbToGain(v.line ?? 0)))
```

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `VolumeControl.vue` | Composant |
| `types.ts` | `VolumeChannel`, `Volumes`, `VolumeControlColors`, `DEFAULT_COLORS`, `DEFAULT_CHANNELS` |
| `volumeControlLogic.ts` | Fonctions pures : bornes et pas, `dbToGain`, `formatDb`, position, graduations, drag relatif et cran à 0 dB |
| `volumeControlLogic.test.ts` / `VolumeControl.test.ts` | Tests Vitest |

## Props

| Prop | Type | Défaut | Description |
| --- | --- | --- | --- |
| `modelValue` | `Record<string, number>` | `{}` | Volumes en dB par id de piste (`v-model`). Un id absent vaut 0 dB |
| `channels` | `{ id, label }[]` | ambiance, line | Réglettes, de haut en bas |
| `min` | `number` | `-40` | Bas de la réglette, en dB : **silence** (`dbToGain(min) = 0`) |
| `max` | `number` | `6` | Haut de la réglette, en dB |
| `step` | `number` | `0.5` | Pas des valeurs, en dB |
| `tickEvery` | `number` | `6` | Espacement des graduations, en dB, depuis 0 dB |
| `showValues` | `boolean` | `true` | Affiche la valeur (`−6.0 dB`, `−∞`) à droite du nom |
| `width` | `number \| null` | `null` | Largeur en px ; `null` = largeur du conteneur |
| `fontFamily` | `string` | `FRAX_THEME.fontFamily` | Police CSS |
| `colors` | `Partial<VolumeControlColors>` | `{}` | `face`, `surface` (rainure), `ink`, `muted` |
| `disabled` | `boolean` | `false` | Désactive les interactions |

## Events

| Event | Payload | Quand |
| --- | --- | --- |
| `update:modelValue` | `volumes: Record<string, number>` | Tout l'objet, en continu pendant le drag et à chaque pas clavier |
| `change` | `id: string, db: number` | Valeur finale d'une piste : au relâchement, à chaque pas clavier, au reset |

## Slots

| Slot | Scope | Description |
| --- | --- | --- |
| `label` | `{ channel, db, text }` | Remplace la ligne nom + valeur au-dessus d'une réglette |

## Méthodes exposées

| Méthode | Description |
| --- | --- |
| `reset(id?: string)` | Remet une piste (ou toutes) à 0 dB |

## Comportement

- **Drag relatif** (pointer events, `setPointerCapture`) : on saisit la réglette n'importe où, le curseur suit le déplacement sans sauter sous le pointeur. Toute la largeur correspond à `max − min`. Un **cran à 0 dB** retient le curseur à ±0.75 dB.
- **Double-clic** : 0 dB.
- **Clavier** (`role="slider"` par réglette) : ←/↓ et →/↑ ±1 dB, Maj ×10, PageUp/PageDown ±6 dB, Home = silence, End = max, `0` = 0 dB.
- `dbToGain(db, min)` (exporté) convertit pour un `GainNode`.
