import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserRecord } from '@/lib/api'
import UsersPanel from './UsersPanel.vue'

const user = (id: number, username: string, role: UserRecord['role'] = 'user', displayName: string | null = null): UserRecord => ({
  id, username, displayName, role, disabled: false, createdAt: '2026-01-01T00:00:00Z',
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
