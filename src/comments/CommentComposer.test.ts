import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import CommentComposer from './CommentComposer.vue'

describe('CommentComposer', () => {
  it('posts the text at the moment the panel opened', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) =>
      new Response(JSON.stringify({ id: 9, ...JSON.parse(init!.body as string), author: 'alice', userId: 3, createdAt: '' }), { status: 201 }),
    )
    vi.stubGlobal('fetch', fetch)
    const w = mount(CommentComposer, { props: { timestamp: 100, formatAt: (ts: number) => `t${ts}` } })
    expect(w.find('.cc-at').text()).toContain('t100')
    const send = w.find('button[type=submit]')
    expect(send.attributes('disabled')).toBeDefined()
    await w.setProps({ timestamp: 102 }) // playback goes on while typing
    await w.find('textarea').setValue('  Superbe passage  ')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({ at: 100, body: '  Superbe passage  ' })
    expect(w.emitted('posted')![0]![0]).toMatchObject({ id: 9, at: 100 })
    expect((w.find('textarea').element as HTMLTextAreaElement).value).toBe('')
    // "Maintenant" takes the current moment again
    await w.find('.cc-link').trigger('click')
    expect(w.find('.cc-at').text()).toContain('t102')
  })

  it('follows a dragged hand or a jump, not the playback', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const w = mount(CommentComposer, { props: { timestamp: 100, formatAt: (ts: number) => `t${ts}` } })
    const at = () => w.find('.cc-at strong').text()
    await w.setProps({ timestamp: 101 })
    await w.setProps({ timestamp: 102 })
    expect(at()).toBe('t100') // playback
    await w.setProps({ dragging: true })
    await w.setProps({ timestamp: 103 })
    expect(at()).toBe('t103') // even a small step while dragging
    await w.setProps({ timestamp: 4000 })
    expect(at()).toBe('t4000')
    await w.setProps({ timestamp: 3990, dragging: false })
    expect(at()).toBe('t3990') // released, rounded
    await w.setProps({ timestamp: 90000 })
    expect(at()).toBe('t90000') // a jump (set chosen in the tracklist…)
    await w.setProps({ timestamp: 90001 })
    expect(at()).toBe('t90000')
  })

  it('lists the comments in order, marks the one being heard, seeks on click', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const c = (id: number, at: number) => ({ id, at, body: `texte ${id}`, author: `a${id}`, userId: id, createdAt: '' })
    const w = mount(CommentComposer, {
      props: { timestamp: 150, formatAt: (ts: number) => `t${ts}`, comments: [c(2, 300), c(1, 100), c(3, 140)] },
    })
    const tabs = w.findAll('[role=tab]')
    expect(tabs[1]!.text()).toBe('Liste (3)')
    await tabs[1]!.trigger('click')
    expect(w.find('textarea').exists()).toBe(false)
    const items = w.findAll('.cc-item')
    expect(items.map((i) => i.find('.cc-item-at').text())).toEqual(['t100', 't140', 't300'])
    expect(w.find('.cc-item--on').text()).toContain('texte 3')
    await items[2]!.trigger('click')
    expect(w.emitted('seek')).toEqual([[300]])
    await w.setProps({ comments: [] })
    expect(w.find('.cc-empty').exists()).toBe(true)
  })
})
