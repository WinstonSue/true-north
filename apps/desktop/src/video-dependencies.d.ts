/** Media operations used by the fixed Desktop capture reader. */
declare module 'm3u8-parser' {
  export class Parser {
    push(text: string): void
    end(): void
    manifest: {
      endList?: boolean
      playlistType?: string
      playlists?: { uri: string; attributes: { AUDIO?: string; RESOLUTION?: { width: number; height: number } } }[]
      mediaGroups?: { AUDIO?: Record<string, Record<string, { uri?: string }>> }
      segments?: {
        uri: string
        duration: number
        discontinuity?: boolean
        gap?: boolean
        key?: { method: string }
        map?: { uri: string; byterange?: { offset?: number; length: number } }
        byterange?: { offset?: number; length: number }
      }[]
    }
  }
}

declare module 'mux.js' {
  interface TransmuxedSegment {
    type: 'audio' | 'video' | 'combined'
    initSegment: Uint8Array
    data: Uint8Array
  }
  class Transmuxer {
    constructor(options: { remux: boolean })
    on(event: 'data', listener: (segment: TransmuxedSegment) => void): void
    push(bytes: Uint8Array): void
    flush(): void
  }
  const mux: { mp4: { Transmuxer: typeof Transmuxer } }
  export default mux
}
