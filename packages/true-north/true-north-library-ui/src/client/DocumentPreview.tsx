/** Preview-owned raster Blob URLs expire when the opened document changes or closes. */
import { useEffect, useMemo, useState, type ReactNode, type SyntheticEvent } from 'react'
import {
  Button,
  MarkdownText,
  type MarkdownLabels,
  type MarkdownPathImages,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { LibraryDocumentContent } from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryActions } from './types.ts'

type ReadyDocument = Extract<LibraryDocumentContent, { status: 'ready' }>
type ImageState =
  | { status: 'loading' }
  | { status: 'error' | 'changed' }
  | { status: 'ready'; urls: ReadonlyMap<string, string>; failed: number; omitted: number }

/**
 * Render the exact opened Markdown and resolve only image bytes vouched for by its Library identity.
 * @param props - Current document identity and content hash, native read callback, localized labels and explicit whole-document reload.
 * @returns Markdown with bounded offline images and visible loading, omission and failure counts.
 */
export function DocumentPreview({
  content,
  documentImages,
  labels,
  t,
  onReload,
}: {
  content: ReadyDocument
  documentImages: LibraryActions['documentImages']
  labels: MarkdownLabels
  t: PropsLocale<'trueNorthLibrary'>['t']
  onReload: () => void
}): ReactNode {
  const [images, setImages] = useState<ImageState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0),
    [decodeFailures, setDecodeFailures] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const lifetime = new AbortController(),
      owned: string[] = []
    void (async () => {
      try {
        const response = await documentImages(
          content.item.id,
          content.item.revision,
          content.contentHash,
          lifetime.signal,
        )
        if (lifetime.signal.aborted) return
        if (!response.ok) {
          setImages({ status: 'error' })
          return
        }
        const value = response.value
        if (value.status !== 'ready') {
          setImages({
            status:
              value.status === 'conflict' || value.status === 'notFound' || value.reason === 'changed'
                ? 'changed'
                : 'error',
          })
          return
        }
        const urls = new Map<string, string>()
        let failed = 0
        for (const image of value.images) {
          if (image.status !== 'ready') {
            failed++
            continue
          }
          try {
            const url = URL.createObjectURL(new Blob([new Uint8Array(image.data)], { type: image.mediaType }))
            owned.push(url)
            urls.set(image.path, url)
          } catch (_error) {
            failed++
          }
        }
        setImages({ status: 'ready', urls, failed, omitted: value.omitted })
      } catch (_error) {
        if (!lifetime.signal.aborted) setImages({ status: 'error' })
      }
    })()
    return () => {
      lifetime.abort()
      for (const url of owned) URL.revokeObjectURL(url)
    }
  }, [content.item.id, content.item.revision, content.contentHash, documentImages, attempt])
  const pathImages = useMemo<MarkdownPathImages>(
    () => ({ resolve: path => (images.status === 'ready' ? images.urls.get(path) : undefined) }),
    [images],
  )
  const onImageError = (event: SyntheticEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof HTMLImageElement)) return
    const source = event.target.getAttribute('src')
    if (source) setDecodeFailures(previous => new Set([...previous, source]))
  }
  const failed = (images.status === 'ready' ? images.failed : 0) + decodeFailures.size
  const retryImages = (): void => {
    setImages({ status: 'loading' })
    setDecodeFailures(new Set())
    setAttempt(value => value + 1)
  }
  return (
    <div onErrorCapture={onImageError}>
      {images.status === 'loading' && <p role="status">{t('imagesLoading')}</p>}
      {(images.status === 'error' || images.status === 'changed') && (
        <p role="alert">
          {t(images.status === 'changed' ? 'documentChanged' : 'imagesFailed')}{' '}
          <Button
            size="sm"
            onClick={() => {
              if (images.status === 'changed') onReload()
              else retryImages()
            }}
          >
            {t(images.status === 'changed' ? 'reload' : 'retryImages')}
          </Button>
        </p>
      )}
      {failed > 0 && (
        <p role="alert">
          <span>{t('imagesFailed')}: {failed}</span>{' '}
          <Button size="sm" onClick={retryImages}>{t('retryImages')}</Button>
        </p>
      )}
      {images.status === 'ready' && images.omitted > 0 && (
        <p role="alert">
          {t('imagesOmitted')}: {images.omitted}
        </p>
      )}
      <MarkdownText text={content.markdown} labels={labels} pathImages={pathImages} />
    </div>
  )
}
