/** Acquire and verify one offline MP4 without re-encoding video or audio. */
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { createFile, MP4BoxBuffer, type Track } from 'mp4box'
import mux from 'mux.js'
import type { LibraryVideoMetadata } from '@deepseek-ai/dsh-true-north-library/types'
import { readMediaPart, VideoCaptureError, type VideoSource } from './library-video-source.ts'

const MAX_PART_BYTES = 64 * 1024 * 1024
const MAX_MP4_BOXES = 16384
const MAX_MP4_METADATA_BOX_BYTES = 16 * 1024 * 1024
const END_TOLERANCE_SECONDS = 1
const SAMPLE_TOLERANCE_SECONDS = 0.12

async function mediaDataRanges(path: string, signal: AbortSignal): Promise<{ start: number; end: number }[]> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const header = Buffer.alloc(16)
    const data: { start: number; end: number }[] = []
    let position = 0
    let movie = false
    let fileType = false
    let boxes = 0
    while (position < size) {
      signal.throwIfAborted()
      const read = await file.read(header, 0, Math.min(header.length, size - position), position)
      if (read.bytesRead < 8) throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
      const type = header.toString('latin1', 4, 8)
      let width = header.readUInt32BE(0)
      const headerSize = width === 1 ? 16 : 8
      if (width === 1) {
        if (read.bytesRead < 16) throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
        width = Number(header.readBigUInt64BE(8))
      } else if (width === 0) width = size - position
      if (!Number.isSafeInteger(width) || width < headerSize || width > size - position)
        throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
      if (++boxes > MAX_MP4_BOXES || (type !== 'mdat' && width > MAX_MP4_METADATA_BOX_BYTES))
        throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
      if (type === 'ftyp') fileType = true
      if (type === 'moov') movie = true
      if (type === 'mdat') data.push({ start: position + headerSize, end: position + width })
      position += width
    }
    if (!fileType || !movie || !data.length) throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
    return data
  } finally { await file.close() }
}

function trackEnd(
  track: Track, samples: ReturnType<ReturnType<typeof createFile>['getTrackSamplesInfo']>,
  ranges: readonly { start: number; end: number }[],
  fragmentStarts: ReadonlyMap<number, number>,
): number {
  if (!samples.length || !Number.isFinite(track.timescale) || track.timescale <= 0)
    throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
  let previousDecodeEnd: number | undefined
  let first = Infinity
  let last = -Infinity
  let rangeIndex = 0
  for (const sample of samples) {
    if ('type' in sample.description && ['encv', 'enca'].includes(sample.description.type))
      throw new VideoCaptureError('LIBRARY_VIDEO_ENCRYPTED')
    const { offset, size, dts, cts, duration } = sample
    if (![offset, size, dts, cts, duration].every(Number.isSafeInteger) || size <= 0 || duration < 0)
      throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
    let range = ranges[rangeIndex]
    while (range && rangeIndex > 0 && offset < range.start) range = ranges[--rangeIndex]
    while (range && rangeIndex < ranges.length - 1 && offset >= range.end) range = ranges[++rangeIndex]
    if (!range || offset < range.start || offset + size > range.end)
      throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
    if (previousDecodeEnd !== undefined && Math.abs(dts - previousDecodeEnd) / track.timescale > SAMPLE_TOLERANCE_SECONDS)
      throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
    if (sample.moof_number !== undefined && sample.number_in_traf === 0) {
      // MP4Box continues its sample timeline across fragments. Compare with the declared start as well.
      const declared = fragmentStarts.get(sample.moof_number)
      if (declared === undefined || Math.abs(declared - dts) / track.timescale > SAMPLE_TOLERANCE_SECONDS)
        throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
    }
    previousDecodeEnd = dts + duration
    first = Math.min(first, cts / track.timescale)
    last = Math.max(last, (cts + duration) / track.timescale)
  }
  if (Math.abs(first) > END_TOLERANCE_SECONDS || last <= 0)
    throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
  return last
}

async function verifyVideo(path: string, expected: number, requireCombined: boolean, signal: AbortSignal): Promise<number> {
  const ranges = await mediaDataRanges(path, signal)
  const parsed = createFile(false)
  const file = await open(path, 'r')
  try {
    parsed.onError = () => { throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE') }
    let offset = 0
    const content = file.createReadStream({ autoClose: false, highWaterMark: 1024 * 1024, signal }) as AsyncIterable<Buffer>
    for await (const bytes of content) {
      signal.throwIfAborted()
      const block = new Uint8Array(bytes.length)
      block.set(bytes)
      parsed.appendBuffer(MP4BoxBuffer.fromArrayBuffer(block.buffer, offset))
      offset += bytes.length
    }
    parsed.flush()
    const { tracks, videoTracks, audioTracks, hasMoov } = parsed.getInfo()
    if (!hasMoov || videoTracks.length !== 1 || audioTracks.length > 1 || (requireCombined && audioTracks.length !== 1))
      throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
    for (const track of tracks) {
      if (/^enc[av](?:\.|$)/u.test(track.codec)) throw new VideoCaptureError('LIBRARY_VIDEO_ENCRYPTED')
    }
    let end = 0
    for (const track of [...videoTracks, ...audioTracks]) {
      const starts = new Map<number, number>()
      for (const [index, fragment] of parsed.moofs.entries()) {
        for (const part of fragment.trafs) {
          if (part.tfhd.track_id === track.id && Object.hasOwn(part, 'tfdt'))
            starts.set(index + 1, part.tfdt.baseMediaDecodeTime)
        }
      }
      const actual = trackEnd(track, parsed.getTrackSamplesInfo(track.id), ranges, starts)
      if (Math.abs(actual - expected) > END_TOLERANCE_SECONDS)
        throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
      end = Math.max(end, actual)
    }
    return Math.max(1, Math.round(end * 1000))
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof VideoCaptureError) throw error
    throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE', error)
  } finally { await file.close() }
}

/** Report downloaded bytes, or null while validating the finished file. */
export type VideoProgress = (progress: { received: number; total?: number } | null) => void

/**
 * Write a complete, validated MP4 to an exclusively created private path.
 * @param source - Frozen selected source and its session-scoped transport.
 * @param path - Destination in the main process's private staging directory.
 * @param maxBytes - Configured maximum download and output size per video.
 * @param progress - Receives byte counts and the validation phase.
 * @param signal - Stops both network and disk work.
 * @returns Complete file metadata after validation.
 */
export async function acquireVideo(
  source: VideoSource, path: string, maxBytes: number, progress: VideoProgress, signal: AbortSignal,
): Promise<LibraryVideoMetadata> {
  const output = await open(path, 'wx', 0o600)
  const hash = createHash('sha256')
  let byteLength = 0
  async function write(bytes: Uint8Array): Promise<void> {
    signal.throwIfAborted()
    byteLength += bytes.byteLength
    if (byteLength > maxBytes) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
    await output.writeFile(bytes)
    hash.update(bytes)
  }

  try {
    if (source.kind === 'mp4') {
      const { response, length } = await source.fetch(source.part, signal)
      try {
        if (length !== undefined && length > maxBytes) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
        progress({ received: 0, ...(length === undefined ? {} : { total: length }) })
        for await (const bytes of response) {
          await write(bytes)
          progress({ received: byteLength, ...(length === undefined ? {} : { total: length }) })
        }
      } finally { response.destroy() }
      if (byteLength === 0 || (length !== undefined && byteLength !== length))
        throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
    } else {
      let received = 0
      const limit = (): number => {
        if (received >= maxBytes) throw new VideoCaptureError('LIBRARY_VIDEO_LIMIT')
        return Math.min(MAX_PART_BYTES, maxBytes - received)
      }
      if (source.initialization) {
        const { bytes } = await readMediaPart(source.fetch, source.initialization, limit(), signal)
        received += bytes.length
        await write(bytes)
        progress({ received })
        for (const part of source.segments) {
          const { bytes: fragment } = await readMediaPart(source.fetch, part, limit(), signal)
          received += fragment.length
          await write(fragment)
          progress({ received })
        }
      } else {
        const transmuxer = new mux.mp4.Transmuxer({ remux: true })
        type Segment = Parameters<Parameters<typeof transmuxer.on>[1]>[0]
        const fragments: Segment[] = []
        transmuxer.on('data', segment => fragments.push(segment))
        let initialization: Buffer | undefined
        for (const part of source.segments) {
          const { bytes } = await readMediaPart(source.fetch, part, limit(), signal)
          received += bytes.length
          try {
            transmuxer.push(bytes)
            transmuxer.flush()
          } catch (error) {
            throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED', error)
          }
          if (!fragments.length) throw new VideoCaptureError('LIBRARY_VIDEO_INCOMPLETE')
          for (const fragment of fragments) {
            if (fragment.type !== 'combined') throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
            if (!initialization) {
              initialization = Buffer.from(fragment.initSegment)
              await write(initialization)
            } else if (!initialization.equals(fragment.initSegment)) {
              throw new VideoCaptureError('LIBRARY_VIDEO_UNSUPPORTED')
            }
            await write(fragment.data)
          }
          fragments.length = 0
          progress({ received })
        }
      }
    }
    await output.sync()
  } finally { await output.close() }

  progress(null)
  const durationMs = await verifyVideo(path, source.duration, source.kind === 'hls', signal)
  return { byteLength, durationMs, sha256: hash.digest('hex') }
}
