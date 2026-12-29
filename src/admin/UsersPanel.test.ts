import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserRecord } from '@/lib/api'
import UsersPanel from './UsersPanel.vue'

const user = (id: number, username: string, role: UserRecord['role'] = 'user', displayName: string | null = null): UserRecord => ({
  id, username, displayName, role, disabled: false, pending: false, createdAt: '2026-01-01T00:00:00Z', approvedAt: null, approvedBy: null,
})
let users: UserRecord[]
let calls: { method: string; url: string; body: unknown }[]

beforeEach(() => {
  users = [user(1, 'root', 'admin'), user(2, 'alice', 'user', 'Alice')]
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      calls.push({ method, url, body })
      if (method === 'PATCH') users = users.map((u) => (url.endsWith(`/${u.id}`) ? { ...u, ...body } : u))
      if (method === 'POST') users = [...users, user(3, body.username, body.role)]
      const res = method === 'POST' ? users.at(-1) : method === 'PATCH' ? users.find((u) => url.endsWith(`/${u.id}`)) : users
      return new Response(JSON.stringify(res), { status: method === 'POST' ? 201 : 200 })
    }),
  )
  // jsdom has no <dialog> methods
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
})

const mountPanel = async () => {
  const w = mount(UsersPanel, { props: { me: user(1, 'root', 'admin') }, attachTo: document.body })
  await flushPromises()
  return w
}

describe('UsersPanel', () => {
  it('edits the selected account and sends only what changed on Enregistrer', async () => {
    const w = await mountPanel()
    expect(w.findAll('.up-item-name').map((n) => n.text())).toEqual(['root (vous)', 'Alice'])
    await w.findAll('.up-item')[1]!.trigger('click')
    const save = () => w.find('.up-head button[type=submit]')
    expect(save().attributes('disabled')).toBeDefined()
    await w.findAll('.up-role')[1]!.trigger('click') // moderator
    await w.find('.up-section input[type=checkbox]').setValue(false)
    expect(save().attributes('disabled')).toBeUndefined()
    await w.find('form.up-detail').trigger('submit')
    await flushPromises()
    expect(calls.find((c) => c.method === 'PATCH')).toEqual({ method: 'PATCH', url: '/api/admin/users/2', body: { role: 'moderator', disabled: true } })
    expect(w.find('.up-head [role=status]').text()).toContain('Enregistré')
    expect(save().attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('locks the own role, status and deletion', async () => {
    const w = await mountPanel()
    await w.findAll('.up-item')[0]!.trigger('click')
    expect(w.findAll('.up-role').map((b) => b.attributes('disabled') !== undefined)).toEqual([true, true, false])
    expect(w.find('.up-section input[type=checkbox]').attributes('disabled')).toBeDefined()
    expect(w.find('.ui-btn--danger').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('creates an account from the pop-over and selects it', async () => {
    const w = await mountPanel()
    await w.find('.up-side .ui-btn--main').trigger('click')
    const fields = w.findAll('.up-create input')
    await fields[0]!.setValue('carl')
    await fields[2]!.setValue('carl-password')
    await w.find('.up-create form').trigger('submit')
    await flushPromises()
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ username: 'carl', password: 'carl-password', role: 'user' })
    expect(w.find('.up-item--on .up-item-name').text()).toBe('carl')
    expect((w.find('.up-detail input').element as HTMLInputElement).value).toBe('carl')
    w.unmount()
  })
})

describe('UsersPanel: sign-ups', () => {
  beforeEach(() => {
    users.push({ ...user(5, 'dora'), disabled: true, pending: true })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push({ method, url, body: undefined })
        if (url.endsWith('/approve')) {
          users = users.map((u) => (u.id === 5 ? { ...u, disabled: false, pending: false, approvedAt: '2026-02-01T10:00:00Z', approvedBy: 'modo' } : u))
          return new Response(JSON.stringify(users.find((u) => u.id === 5)))
        }
        if (method === 'DELETE') {
          users = users.filter((u) => !url.endsWith(`/${u.id}`))
          return new Response(null, { status: 204 })
        }
        return new Response(JSON.stringify(users))
      }),
    )
  })
  const names = (w: Awaited<ReturnType<typeof mountPanel>>) => w.findAll('.up-item-name').map((n) => n.text())

  it('filters the pending accounts and lets a moderator approve them, nothing else', async () => {
    const w = mount(UsersPanel, { props: { me: user(9, 'modo', 'moderator') }, attachTo: document.body })
    await flushPromises()
    // a moderator lands on the pending ones
    expect(names(w)).toEqual(['dora'])
    expect(w.find('.up-filter--on').text()).toBe('En attente (1)')
    expect(w.findAll('.up-side button').some((b) => b.text().includes('Créer un utilisateur'))).toBe(false)
    await w.findAll('.up-filter button')[0]!.trigger('click')
    expect(names(w)).toEqual(['root', 'Alice', 'dora'])
    await w.findAll('.up-item')[2]!.trigger('click')
    expect(w.find('fieldset.up-sections').attributes('disabled')).toBeDefined()
    expect(w.find('.up-pending').text()).toContain('validation manuelle')
    await w.findAll('.up-pending button').find((b) => b.text() === 'Valider le compte')!.trigger('click')
    await flushPromises()
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/admin/users/5/approve')).toBe(true)
    expect(w.find('.up-pending').exists()).toBe(false)
    expect(w.text()).toContain('Demande validée')
    expect(w.findAll('.up-filter button')[1]!.text()).toBe('En attente')
    w.unmount()
  })

  it('refuses a sign-up (the account is deleted)', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const w = await mountPanel()
    await w.findAll('.up-filter button')[1]!.trigger('click')
    await w.find('.up-item').trigger('click')
    await w.findAll('.up-pending button').find((b) => b.text() === 'Refuser')!.trigger('click')
    await flushPromises()
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/admin/users/5')).toBe(true)
    expect(w.text()).toContain('Aucune demande en attente')
    w.unmount()
  })

  it('generates a password in the creation pop-over, shown to be passed on', async () => {
    const w = await mountPanel()
    await w.findAll('button').find((b) => b.text().includes('Créer un utilisateur'))!.trigger('click')
    const field = w.find('.up-create .pf-input')
    expect(field.attributes('type')).toBe('password')
    await w.findAll('.up-create .pf-btn').find((b) => b.text() === 'Générer')!.trigger('click')
    expect(field.attributes('type')).toBe('text')
    expect((field.element as HTMLInputElement).value).toMatch(/^\S{4}(-\S{4}){3}$/)
    w.unmount()
  })
})
