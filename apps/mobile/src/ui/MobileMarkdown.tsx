/** Pure mobile Markdown renderer over mdast + GFM without raw HTML injection. */
import { Fragment, useMemo, type ReactNode } from 'react'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { useMobileApp } from '../runtime/app-controller.tsx'

interface MdNode {
  readonly type: string
  readonly value?: string
  readonly depth?: number
  readonly ordered?: boolean
  readonly checked?: boolean | null
  readonly lang?: string | null
  readonly url?: string
  readonly alt?: string
  readonly children?: readonly MdNode[]
}

function renderNode(
  node: MdNode,
  key: string,
  openUrl: (url: string) => void,
): ReactNode {
  const kids = (node.children ?? []).map((child, idx) =>
    renderNode(child, `${key}-${String(idx)}`, openUrl),
  )

  switch (node.type) {
    case 'root':
      return <Fragment key={key}>{kids}</Fragment>
    case 'paragraph':
      return <p key={key}>{kids}</p>
    case 'heading':
      if (node.depth === 1) return <h1 key={key}>{kids}</h1>
      if (node.depth === 2) return <h2 key={key}>{kids}</h2>
      return <h3 key={key}>{kids}</h3>
    case 'text':
      return <Fragment key={key}>{node.value ?? ''}</Fragment>
    case 'strong':
      return <strong key={key} style={{ fontWeight: 500 }}>{kids}</strong>
    case 'emphasis':
      return <em key={key}>{kids}</em>
    case 'delete':
      return <del key={key}>{kids}</del>
    case 'inlineCode':
      return <code key={key}>{node.value ?? ''}</code>
    case 'code':
      return (
        <pre key={key}>
          <code>{node.value ?? ''}</code>
        </pre>
      )
    case 'blockquote':
      return <blockquote key={key}>{kids}</blockquote>
    case 'thematicBreak':
      return <hr key={key} style={{ border: 0, borderTop: '1px solid var(--tnm-border)' }} />
    case 'break':
      return <br key={key} />
    case 'list':
      return node.ordered ? <ol key={key}>{kids}</ol> : <ul key={key}>{kids}</ul>
    case 'listItem':
      return (
        <li key={key}>
          {typeof node.checked === 'boolean' ? (
            <input type="checkbox" checked={node.checked} readOnly style={{ marginRight: 6 }} />
          ) : null}
          {kids}
        </li>
      )
    case 'link': {
      const href = node.url ?? ''
      return (
        <a
          key={key}
          href={href}
          onClick={(event) => {
            event.preventDefault()
            if (href) openUrl(href)
          }}
        >
          {kids}
        </a>
      )
    }
    case 'image':
      return (
        <span key={key} className="tnm-meta">
          [{node.alt || node.url || 'image'}]
        </span>
      )
    case 'table':
      return (
        <div key={key} style={{ overflowX: 'auto' }}>
          <table>
            <tbody>{kids}</tbody>
          </table>
        </div>
      )
    case 'tableRow':
      return <tr key={key}>{kids}</tr>
    case 'tableCell':
      return <td key={key}>{kids}</td>
    default:
      return kids.length > 0 ? <Fragment key={key}>{kids}</Fragment> : (node.value ?? null)
  }
}

function toMdNode(value: object): MdNode {
  return value as MdNode
}

/**
 * Render Markdown safely for chat messages and offline library documents.
 * @param props - Raw Markdown content string.
 * @returns Rendered mobile typography container.
 */
export function MobileMarkdown({ content }: { readonly content: string }) {
  const { bridge } = useMobileApp()
  const tree = useMemo(() => {
    const parsed: object = fromMarkdown(content, {
      extensions: [gfm()],
      mdastExtensions: [gfmFromMarkdown()],
    })
    return toMdNode(parsed)
  }, [content])

  return (
    <div className="tnm-md">
      {renderNode(tree, 'root', (url) => { bridge.openExternalUrl(url) })}
    </div>
  )
}
