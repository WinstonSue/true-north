/** Import a completed native stage through the private parent-process control channel. */
import { lstat, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId, LibraryFolderId } from '@deepseek-ai/dsh-true-north-library/types'
import { z } from 'zod'

const save = z.object({
  directory: z.string().min(1),
  staged: z.object({
    path: z.string().min(1),
    byteLength: z.number().int().positive(),
    durationMs: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    sourceUrl: z.url().max(2048),
    capturedAt: z.iso.datetime(),
  }).strict(),
  submission: z.object({
    commandId: z.uuid().transform(brandString<LibraryCommandId>),
    review: z.object({
      title: z.string().trim().min(1).max(255),
      folderId: z.string().min(1).max(4096).transform(brandString<LibraryFolderId>).nullable(),
    }).strict(),
  }).strict(),
}).strict()

/**
 * Admit only the authorized product control and a regular file under the native staging directory.
 * @param ctx - Bound desktop profile.
 * @param input - Parent-owned stage and exact user confirmation.
 * @returns URI of a committed video or an explicit rejection without a write.
 */
export async function importDesktopVideo(ctx: Context, input: unknown): Promise<
  { status: 'saved'; uri: string } | { status: 'rejected'; code: string }
> {
  const { directory, staged, submission } = save.parse(input)
  const name = basename(directory)
  if (!/^dsh-library-video-[a-zA-Z0-9]{6}$/u.test(name)
    || directory !== join(await realpath(tmpdir()), name)
    || staged.path !== join(directory, 'video.mp4')
    || !(await lstat(directory)).isDirectory() || await realpath(directory) !== directory)
    throw new Error('Invalid Desktop video staging directory')
  const result = await ctx.trueNorthLibrary.saveCapturedVideo(staged, submission.review, submission.commandId)
  if (result.status === 'applied' || result.status === 'noop') return { status: 'saved', uri: result.resource.uri }
  return { status: 'rejected', code: result.status === 'rejected' ? result.code : result.status }
}
