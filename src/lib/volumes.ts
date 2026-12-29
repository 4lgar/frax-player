/** Track volumes (dB) remembered in this browser. Storage may be unavailable: then everything is 0 dB. */
import type { Volumes } from '@/components/VolumeControl/types'

const STORAGE_KEY = 'frax-player:volumes'

export function loadVolumes(): Volumes {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (typeof parsed !== 'object' || parsed === null) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'number' && Number.isFinite(v)))
  } catch {
    return {}
  }
}

export function saveVolumes(volumes: Volumes): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(volumes))
  } catch {
    // Not persisted: a listening convenience only.
  }
}
