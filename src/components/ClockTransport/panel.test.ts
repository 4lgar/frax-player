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

describe('note pusher, marks and top drawer', () => {
  it('opens the note slot from the left pusher, one panel at a time', async () => {
    const w = mount(ClockTransport, {
      props: { ...props, panelPusher: true, notePusher: true, noteLabel: 'Commenter', modelValue: 120 },
      slots: { panel: '<p class="mine">compte</p>', note: '<template #note="n"><p class="note">{{ n.timestamp }}</p></template>' },
    })
    const note = w.find('.ct-pusher--note')
    expect(note.attributes('aria-label')).toBe('Commenter')
    await note.trigger('click')
    expect(w.find('.note').text()).toBe('120')
    expect(w.emitted('update:noteOpen')).toEqual([[true]])
    await w.find('.ct-pusher--panel').trigger('click')
    expect(w.find('.note').exists()).toBe(false)
    expect(w.find('.mine').exists()).toBe(true)
    expect(w.emitted('update:noteOpen')!.at(-1)).toEqual([false])
  })

  it('draws a 1px tick per mark inside the recording', () => {
    const w = mount(ClockTransport, { props: { ...props, marks: [60, 3600, -5, 1e9] } })
    const lines = w.findAll('.ct-marks line')
    expect(lines).toHaveLength(2)
    expect(lines[0]!.attributes('vector-effect')).toBe('non-scaling-stroke')
    expect(w.find('.ct-marks').attributes('stroke')).toBe('#ffffff')
  })

  it('shows the top drawer when asked', async () => {
    const w = mount(ClockTransport, { props, slots: { top: '<p class="toast">hello</p>' } })
    expect(w.find('.ct-topdrawer').classes()).not.toContain('ct-topdrawer--open')
    expect(w.find('.ct-topdrawer').attributes('aria-hidden')).toBe('true')
    await w.setProps({ topDrawerOpen: true })
    expect(w.find('.ct-topdrawer').classes()).toContain('ct-topdrawer--open')
    expect(mount(ClockTransport, { props }).find('.ct-topdrawer').exists()).toBe(false)
  })
})
