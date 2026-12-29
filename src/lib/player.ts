/**
 * Streams the tracks (ambiance, line) in sync with Web Audio, adapted from timeline-editor's Player.
 * Slices are fetched a few seconds ahead and scheduled sample-accurately on one AudioContext clock,
 * which runs at the files' rate so slices join without resampling. FLAC slices are lossless with no
 * encoder padding, so they join seamlessly; if the browser cannot decode FLAC, WAV slices are used.
 * The mix goes out through an <audio> element rather than straight to the speakers: mobile browsers
 * treat it as media playback and keep it running with the screen locked.
 */
import { sliceUrl, type SliceFormat, type StreamTrack } from './api'

const FIRST_CHUNK_SEC = 2
const CHUNK_SEC = 6
const LOOKAHEAD_SEC = 15
const MAX_IN_FLIGHT = 2
/** Margin between the first slices being decoded and the first sample played. */
const START_LEAD_SEC = 0.1
const RETRIES = 2

interface TrackState {
  track: StreamTrack
  gain: GainNode
  /** Next sample to request. */
  cursor: number
  inFlight: number
  sources: Set<AudioBufferSourceNode>
}

export class StreamPlayer {
  private ctx: AudioContext | undefined
  private media: HTMLAudioElement | undefined
  /** The <audio> element was refused playback (autoplay policy). */
  private mediaBlocked = false
  private states = new Map<string, TrackState>()
  private gains = new Map<string, number>()
  private format: SliceFormat = 'flac'
  private generation = 0
  private abort = new AbortController()
  private timer: number | undefined
  /** Position (s) where playback (re)started, and the context time it maps to (undefined while buffering). */
  private startPos = 0
  private startCtx: number | undefined
  private readonly sampleRate: number
  private readonly tracks: StreamTrack[]
  playing = false
  /** Called when `playing` or `buffering` change. */
  onChange: (() => void) | undefined

  /** `tracks`: the ones this listener may hear (with their access keys). */
  constructor(sampleRate: number, tracks: StreamTrack[]) {
    this.sampleRate = sampleRate
    this.tracks = tracks
  }

  /** Names of the streamed tracks. */
  get trackNames(): string[] {
    return this.tracks.map((t) => t.name)
  }

  /**
   * New access keys (what the listener hears changed: setlist, grants, redactions). Slices
   * already scheduled keep playing; the next ones are fetched under the new key.
   */
  setKeys(keys: Record<string, string>): void {
    for (const t of this.tracks) if (keys[t.name] !== undefined) t.key = keys[t.name]!
  }

  /** True between play/seek and the first sample, and while the browser holds the audio back. */
  get buffering(): boolean {
    return this.playing && (this.startCtx === undefined || this.suspended)
  }

  /** The browser holds the audio back (autoplay policy, interruption): it waits for `resume`. */
  get suspended(): boolean {
    return this.ctx !== undefined && (this.ctx.state !== 'running' || this.mediaBlocked)
  }

  /** Playback position, in seconds since the start of the recording. */
  currentTime(): number {
    if (!this.playing || !this.ctx || this.startCtx === undefined) return this.startPos
    return this.startPos + Math.max(0, this.ctx.currentTime - this.startCtx)
  }

  /** Linear gain of a track (0 = muted). */
  setGain(track: string, gain: number): void {
    this.gains.set(track, gain)
    const state = this.states.get(track)
    if (state && this.ctx) state.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02)
  }

  /** Without a prior user gesture, the browser may keep the context suspended until `resume`. */
  play(from = this.currentTime()): void {
    this.context()
    this.resume()
    this.halt()
    this.playing = true
    this.startPos = from
    this.startCtx = undefined
    this.onChange?.()
    void this.start(this.generation)
  }

  /** Lets suspended audio run: from a user gesture when autoplay was blocked. */
  resume(): void {
    if (!this.ctx || !this.media) return
    void this.ctx.resume()
    this.media.play().then(
      () => this.setMediaBlocked(false),
      () => this.setMediaBlocked(true),
    )
  }

  pause(): void {
    this.startPos = this.currentTime()
    this.halt()
    this.playing = false
    this.startCtx = undefined
    this.media?.pause()
    this.onChange?.()
  }

  seek(to: number): void {
    if (this.playing) this.play(to)
    else this.startPos = to
  }

  dispose(): void {
    this.halt()
    this.media?.pause()
    void this.ctx?.close()
  }

  private setMediaBlocked(blocked: boolean): void {
    if (blocked === this.mediaBlocked) return
    this.mediaBlocked = blocked
    this.onChange?.()
  }

  private context(): AudioContext {
    if (!this.ctx) {
      const ctx = new AudioContext({ sampleRate: this.sampleRate, latencyHint: 'playback' })
      ctx.onstatechange = () => this.onChange?.()
      const out = ctx.createMediaStreamDestination()
      this.media = new Audio()
      this.media.srcObject = out.stream
      for (const track of this.tracks) {
        const gain = ctx.createGain()
        gain.gain.value = this.gains.get(track.name) ?? 1
        gain.connect(out)
        this.states.set(track.name, { track, gain, cursor: 0, inFlight: 0, sources: new Set() })
      }
      this.ctx = ctx
    }
    return this.ctx
  }

  /** Stops every scheduled slice and cancels the ones still downloading. */
  private halt(): void {
    this.generation++
    this.abort.abort()
    this.abort = new AbortController()
    window.clearInterval(this.timer)
    for (const state of this.states.values()) {
      for (const source of state.sources) source.stop()
      state.sources.clear()
      state.inFlight = 0
    }
  }

  /** Buffers a short first slice of every track, then starts them together. */
  private async start(generation: number): Promise<void> {
    const sr = this.sampleRate
    const from = Math.round(this.startPos * sr)
    const first = [...this.states.values()].map(async (state) => {
      state.cursor = from
      const frames = Math.min(FIRST_CHUNK_SEC * sr, state.track.frames - from)
      if (frames <= 0) return undefined
      state.cursor = from + frames
      return { state, at: from, buffer: await this.load(state.track, from, frames) }
    })
    const loaded = await Promise.all(first).catch((err) => {
      if (generation === this.generation) console.error('[player] start', err)
      return undefined
    })
    if (generation !== this.generation) return
    if (!loaded) return this.pause()
    this.startCtx = this.ctx!.currentTime + START_LEAD_SEC
    for (const item of loaded) if (item?.buffer) this.startSource(item.state, item.buffer, item.at)
    this.onChange?.()
    this.timer = window.setInterval(() => this.pump(), 250)
    this.pump()
  }

  private pump(): void {
    const sr = this.sampleRate
    const horizon = Math.round((this.currentTime() + LOOKAHEAD_SEC) * sr)
    for (const state of this.states.values()) {
      const end = Math.min(horizon, state.track.frames)
      while (state.inFlight < MAX_IN_FLIGHT && state.cursor < end) {
        const frames = Math.min(CHUNK_SEC * sr, state.track.frames - state.cursor)
        void this.schedule(state, state.cursor, frames)
        state.cursor += frames
      }
    }
  }

  private async schedule(state: TrackState, at: number, frames: number): Promise<void> {
    const generation = this.generation
    state.inFlight++
    try {
      const buffer = await this.load(state.track, at, frames)
      if (generation === this.generation && buffer) this.startSource(state, buffer, at)
    } catch (err) {
      if (generation === this.generation) console.error(`[player] ${state.track.name} @${at}`, err)
    } finally {
      if (generation === this.generation) state.inFlight--
    }
  }

  /** Starts a decoded slice at its place on the clock (or the part still ahead, if late). */
  private startSource(state: TrackState, buffer: AudioBuffer, at: number): void {
    const ctx = this.ctx!
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(state.gain)
    const when = this.startCtx! + at / this.sampleRate - this.startPos
    const late = ctx.currentTime - when
    if (late <= 0) source.start(when)
    else if (late < buffer.duration) source.start(ctx.currentTime, late)
    else return
    state.sources.add(source)
    source.onended = () => state.sources.delete(source)
  }

  /** Fetches and decodes a slice; falls back to WAV once if FLAC cannot be decoded. Undefined if cancelled. */
  private async load(track: StreamTrack, from: number, frames: number): Promise<AudioBuffer | undefined> {
    const signal = this.abort.signal
    for (let attempt = 0; ; attempt++) {
      const format = this.format
      try {
        const res = await fetch(sliceUrl(track, from, frames, format), { signal })
        if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`)
        const data = await res.arrayBuffer()
        try {
          return await this.ctx!.decodeAudioData(data)
        } catch (err) {
          if (format !== 'flac') throw err
          console.warn('[player] FLAC decoding unsupported, switching to WAV', err)
          this.format = 'wav'
        }
      } catch (err) {
        if (signal.aborted) return undefined
        if (attempt >= RETRIES) throw err
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)))
      }
    }
  }
}
