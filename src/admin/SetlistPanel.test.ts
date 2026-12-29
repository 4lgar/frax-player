import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminSet, UserRecord } from '@/lib/api'
import SetlistPanel from './SetlistPanel.vue'

const SETS: AdminSet[] = [
  { id: 2, name: 'Brume', start: 60, end: 90, listenScope: 'private', downloadScope: 'private', grants: [] },
  { id: 1, name: 'Mira', start: 0, end: 10, listenScope: 'public', downloadScope: 'public', grants: [] },
]
const user = (id: number, username: string, role: UserRecord['role'] = 'user'): UserRecord => ({
  id, username, displayName: null, role, disabled: false, pending: false, createdAt: '2026-01-01T00:00:00Z', approvedAt: null, approvedBy: null,
})
const USERS = [user(1, 'root', 'admin'), user(2, 'alice'), user(3, 'bob'), user(4, 'modo', 'moderator')]

async function panel() {
  const w = mount(SetlistPanel, {
    props: {
      config: { startDate: '2025-08-08T16:30:00+02:00', utcOffsetMinutes: 120, sampleRate: 44100, frames: 100 * 44100, duration: 100, tracks: [] },
      endDate: '2025-08-08T16:31:40+02:00',
      timestamp: 0,
      playing: false,
      loadSpectrum: null,
      users: USERS,
    },
  })
  await flushPromises()
  return w
}
const draft = (w: Awaited<ReturnType<typeof panel>>) => (w.vm as unknown as { $: { setupState: { draft: AdminSet[] } } }).$.setupState.draft
const isDirty = (w: Awaited<ReturnType<typeof panel>>) => (w.vm as unknown as { dirty: boolean }).dirty

describe('SetlistPanel', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(SETS), { status: 200 })))
  })

  it('lists the sets by start; a click opens the set', async () => {
    const w = await panel()
    expect(w.findAll('.sp-item-name').map((n) => n.text())).toEqual(['Mira', 'Brume'])
    expect(w.find('.sp-detail .ui-input').exists()).toBe(false)
    await w.findAll('.sp-item')[1]!.trigger('click')
    expect((w.find('.sp-detail input[type=text]').element as HTMLInputElement).value).toBe('Brume')
    expect(w.find('.sp-item--on .sp-item-name').text()).toBe('Brume')
  })

  it('changes who may listen / download; download never wider than listen', async () => {
    const w = await panel()
    const scopes = () => {
      const s = draft(w).find((x) => x.name === 'Mira')!
      return [s.listenScope, s.downloadScope]
    }
    await w.findAll('.sp-item')[0]!.trigger('click') // Mira, public / public
    const rows = () => w.findAll('.sp-scopes')
    await rows()[0]!.findAll('.sp-scope')[1]!.trigger('click') // listen: members → download follows
    expect(scopes()).toEqual(['members', 'members'])
    expect(w.find('.sp-item--on .sp-tag').text()).toBe('Connectés')
    await rows()[1]!.findAll('.sp-scope')[2]!.trigger('click') // download: public → listen follows
    expect(scopes()).toEqual(['public', 'public'])
    await rows()[1]!.findAll('.sp-scope')[0]!.trigger('click') // download: private, listen stays
    expect(scopes()).toEqual(['public', 'private'])
    await rows()[0]!.findAll('.sp-scope')[0]!.trigger('click')
    expect(scopes()).toEqual(['private', 'private'])
    expect(w.find('.sp-item--on .sp-tag').text()).toBe('Privé')
    expect(isDirty(w)).toBe(true)
  })

  it('adds several accounts from the picker (plain users only), sets their level, removes one', async () => {
    const w = await panel()
    await w.findAll('.sp-item')[1]!.trigger('click') // Brume
    await w.find('.ge-bar .ui-btn').trigger('click') // + Ajouter
    expect(w.findAll('.ge-candidate').map((c) => c.text())).toEqual(['alice+', 'bob+'])
    await w.findAll('.ge-candidate')[0]!.trigger('click')
    await w.findAll('.ge-candidate')[0]!.trigger('click') // bob, now first
    expect(w.findAll('.ge-candidate')).toHaveLength(0)
    expect(draft(w).find((s) => s.name === 'Brume')!.grants).toEqual([
      { userId: 2, listen: true, download: false },
      { userId: 3, listen: true, download: false },
    ])
    await w.findAll('.ge-row')[1]!.findAll('.ge-level button')[1]!.trigger('click') // bob: + download
    await w.findAll('.ge-row')[0]!.find('.ge-remove').trigger('click') // alice out
    expect(draft(w).find((s) => s.name === 'Brume')!.grants).toEqual([{ userId: 3, listen: true, download: true }])
  })
})
