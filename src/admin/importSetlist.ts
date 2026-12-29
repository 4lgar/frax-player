/**
 * Reads a setlist JSON file for the admin portal. Accepted (another instance, older versions):
 * - the old setlist.json: [{ name, start, end, color? }] with ISO datetimes or seconds;
 * - GET /api/setlist of any version (seconds, extra fields ignored);
 * - GET /api/admin/setlist (scopes kept, or the older public flags; grants dropped: account ids
 *   differ between instances).
 * Seconds are counted from START_DATE, as on the instance they come from (same recording).
 */
import { SCOPES, widest, type AdminSet, type Scope } from '@/lib/api'

/** Listen and download scopes given to the imported sets whose file says nothing about access. */
export interface Access {
  listenScope: Scope
  downloadScope: Scope
}
const isScope = (v: unknown): v is Scope => typeof v === 'string' && (SCOPES as string[]).includes(v)

export interface ImportResult {
  sets: AdminSet[]
  /** The file says who may listen / download: then the access chosen at import does not apply. */
  hasAccess: boolean
  /** Problems that do not prevent the import (sets past the end of the recording…). */
  warnings: string[]
}

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** Throws an Error with a message for the admin when the file cannot be used. */
export function parseSetlistFile(text: string, startDate: string, duration: number): ImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error("Ce fichier n'est pas du JSON valide")
  }
  // { sets: [...] } or { setlist: [...] } wrappers are accepted too
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>
    raw = Array.isArray(o.sets) ? o.sets : Array.isArray(o.setlist) ? o.setlist : raw
  }
  if (!Array.isArray(raw)) throw new Error('Le fichier doit contenir un tableau de sets')
  if (!raw.length) throw new Error('Le fichier ne contient aucun set')
  const origin = Date.parse(startDate)
  const seconds = (v: unknown, label: string): number => {
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v)
    if (typeof v === 'string' && Number.isFinite(Date.parse(v))) return (Date.parse(v) - origin) / 1000
    throw new Error(`${label} : heure illisible (${JSON.stringify(v)})`)
  }
  const warnings: string[] = []
  let hasAccess = false
  const sets = raw.map((e: unknown, i): AdminSet => {
    const label = `Set ${i + 1}`
    if (!e || typeof e !== 'object') throw new Error(`${label} : ce n'est pas un objet`)
    const o = e as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.trim() : ''
    if (!name) throw new Error(`${label} : nom manquant`)
    const start = seconds(o.start, `${label} (${name}), début`)
    const end = seconds(o.end, `${label} (${name}), fin`)
    if (end <= start) throw new Error(`${label} (${name}) : finit avant de commencer`)
    if (end <= 0 || start >= duration) warnings.push(`« ${name} » est hors de l'enregistrement`)
    else if (start < 0 || end > duration) warnings.push(`« ${name} » dépasse de l'enregistrement`)
    const set: AdminSet = { name: name.slice(0, 200), start, end, listenScope: 'private', downloadScope: 'private', grants: [] }
    if (typeof o.color === 'string' && COLOR.test(o.color)) set.color = o.color.toLowerCase()
    if (isScope(o.listenScope) || isScope(o.downloadScope)) {
      hasAccess = true
      set.downloadScope = isScope(o.downloadScope) ? o.downloadScope : 'private'
      set.listenScope = widest(isScope(o.listenScope) ? o.listenScope : 'private', set.downloadScope)
    } else if ('publicListen' in o || 'publicDownload' in o) {
      hasAccess = true
      set.downloadScope = o.publicDownload === true ? 'public' : 'private'
      set.listenScope = o.publicListen === true || o.publicDownload === true ? 'public' : 'private'
    }
    if (Array.isArray(o.grants) && o.grants.length) {
      warnings.push(`« ${name} » : les accès par compte ne sont pas importés (comptes d'une autre instance)`)
    }
    return set
  })
  return { sets: sets.sort((a, b) => a.start - b.start), hasAccess, warnings }
}

/** Applies the access chosen at import to sets whose file did not say. */
export function withAccess(sets: AdminSet[], access: Access): AdminSet[] {
  const listenScope = widest(access.listenScope, access.downloadScope)
  return sets.map((s) => ({ ...s, listenScope, downloadScope: access.downloadScope }))
}
