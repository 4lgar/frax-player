import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ClockTransport from './ClockTransport.vue'

const props = { startDate: '2025-08-08T16:30:00+02:00', endDate: '2025-08-10T16:30:00+02:00', intro: false, playPusher: true }

describe('panel pusher', () => {
  it('replaces the play pusher, shows the panel slot, and shares the dial with the tracklist', async () => {
    const w = mount(ClockTransport, {
      props: { ...props, panelPusher: true, panelLabel: 'Compte' },
      slots: { panel: '<p class="mine">compte</p>', tracklist: '<p class="list">liste</p>' },
    })
    expect(w.find('.ct-pusher--play').exists()).toBe(false)
    const pusher = w.find('.ct-pusher--panel')
    expect(pusher.attributes('aria-label')).toBe('Compte')
    await pusher.trigger('click')
    expect(w.find('.mine').exists()).toBe(true)
    expect(w.emitted('update:panelOpen')).toEqual([[true]])
    await w.find('.ct-crown').trigger('click')
    expect(w.find('.list').exists()).toBe(true)
    expect(w.emitted('update:panelOpen')!.at(-1)).toEqual([false])
    await pusher.trigger('click')
    expect(w.emitted('update:tracklistOpen')!.at(-1)).toEqual([false])
  })

  it('is off by default', () => {
    const w = mount(ClockTransport, { props })
    expect(w.find('.ct-pusher--panel').exists()).toBe(false)
    expect(w.find('.ct-pusher--play').exists()).toBe(true)
  })
})
