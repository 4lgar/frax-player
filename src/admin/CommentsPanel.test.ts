import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdminComment, PlayerConfig } from '@/lib/api'
import CommentsPanel from './CommentsPanel.vue'

const config = { startDate: '2025-08-08T16:30:00+02:00', utcOffsetMinutes: 120, sampleRate: 48000, duration: 86400, tracks: [] } as unknown as PlayerConfig
const comment = (id: number, at: number, userId: number, username: string, role: AdminComment['role'] = 'user'): AdminComment => ({
  id, at, body: `texte ${id}`, author: username, userId, createdAt: '2026-01-01T10:00:00Z', username, role,
})
let comments: AdminComment[]
let calls: string[]

beforeEach(() => {
  comments = [comment(1, 60, 3, 'alice'), comment(2, 120, 4, 'troll'), comment(3, 180, 4, 'troll'), comment(4, 200, 2, 'modo', 'moderator')]
  calls = []
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${url}`)
      if (method === 'DELETE' && url.startsWith('/api/admin/comments/')) comments = comments.filter((c) => !url.endsWith(`/${c.id}`))
      if (method === 'DELETE' && url.startsWith('/api/admin/users/')) comments = comments.filter((c) => !url.endsWith(`/${c.userId}`))
      return method === 'DELETE' ? new Response(null, { status: 204 }) : new Response(JSON.stringify(comments))
    }),
  )
})

describe('CommentsPanel', () => {
  it('lists, searches, deletes a comment, then an author with their comments', async () => {
    const w = mount(CommentsPanel, { props: { config } })
    await flushPromises()
    expect(w.findAll('.cp-item')).toHaveLength(4)
    await w.find('input[type=search]').setValue('troll')
    expect(w.findAll('.cp-item')).toHaveLength(2)
    await w.find('input[type=search]').setValue('')

    await w.findAll('.cp-item')[0]!.trigger('click')
    await w.findAll('button').find((b) => b.text() === 'Écouter ce moment')!.trigger('click')
    expect(w.emitted('seek')).toEqual([[60]])
    await w.findAll('button').find((b) => b.text() === 'Supprimer le commentaire')!.trigger('click')
    await flushPromises()
    expect(calls).toContain('DELETE /api/admin/comments/1')
    expect(w.emitted('changed')).toEqual([[false]])

    await w.findAll('.cp-item')[0]!.trigger('click') // troll
    expect(w.text()).toContain('2 commentaires')
    await w.findAll('button').find((b) => b.text() === 'Supprimer le compte')!.trigger('click')
    await flushPromises()
    expect(window.confirm).toHaveBeenLastCalledWith(expect.stringContaining('Ses 2 commentaires'))
    expect(calls).toContain('DELETE /api/admin/users/4')
    expect(w.emitted('changed')!.at(-1)).toEqual([true])
    expect(w.findAll('.cp-item')).toHaveLength(1)

    // a moderator's account is not deleted from here
    await w.find('.cp-item').trigger('click')
    expect(w.findAll('button').find((b) => b.text() === 'Supprimer le compte')!.attributes('disabled')).toBeDefined()
  })
})
