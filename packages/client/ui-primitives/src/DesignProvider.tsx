/** Theme- and locale-synced provider bridging `@w-sue/design-web-react` into the DSH client. */
import { useMemo, type ReactNode } from 'react'
import { ConfigProvider, StyleProvider, theme, type ThemeConfig } from '@w-sue/design-web-react'
import enUS from '@w-sue/design-web-react/locale/en_US'
import zhCN from '@w-sue/design-web-react/locale/zh_CN'
import dayjs from 'dayjs'
import 'dayjs/locale/en'
import 'dayjs/locale/zh-cn'

/** Props for the root Sue Design theme and locale bridge. */
export interface DesignProviderProps {
  /** Resolved client color scheme ('light' or 'dark'). */
  readonly colorScheme: 'light' | 'dark'
  /** Active BCP-47 language tag (e.g. 'zh-CN' or 'en-US'). */
  readonly language: string
  /** Application subtree consuming Sue Design controls. */
  readonly children: ReactNode
}

const PALETTE = {
  light: {
    ink: '#0f1115',
    inkSecondary: '#61666b',
    inkTertiary: '#81858c',
  },
  dark: {
    ink: '#f9fafb',
    inkSecondary: '#cfd3d6',
    inkTertiary: '#979da6',
  },
} as const

const LIGHT_TOKENS: NonNullable<ThemeConfig['token']> = {
  colorPrimary: '#4176e6',
  colorBgContainer: '#ffffff',
  colorBgElevated: '#ffffff',
  colorBgLayout: '#ffffff',
  colorBorder: 'rgba(0, 0, 0, 0.16)',
  colorBorderSecondary: 'rgba(0, 0, 0, 0.1)',
  colorText: PALETTE.light.ink,
  colorTextSecondary: PALETTE.light.inkSecondary,
  colorTextPlaceholder: PALETTE.light.inkTertiary,
}

const DARK_TOKENS: NonNullable<ThemeConfig['token']> = {
  colorPrimary: '#7aaaff',
  colorBgContainer: '#232324',
  colorBgElevated: '#2c2c2e',
  colorBgLayout: '#151517',
  colorBorder: 'rgba(255, 255, 255, 0.2)',
  colorBorderSecondary: 'rgba(255, 255, 255, 0.12)',
  colorText: PALETTE.dark.ink,
  colorTextSecondary: PALETTE.dark.inkSecondary,
  colorTextPlaceholder: PALETTE.dark.inkTertiary,
}

/**
 * Wrap a React subtree with `@w-sue/design-web-react` CSS-layer isolation,
 * synchronized light/dark palette tokens, popup z-index clearance above DSH modals,
 * and localized component & dayjs strings.
 * @param props - Active color scheme, language tag, and rendered children.
 * @returns Layered Sue Design provider subtree.
 */
export function DesignProvider({ colorScheme, language, children }: DesignProviderProps): ReactNode {
  const isZh = language.toLowerCase().startsWith('zh')
  dayjs.locale(isZh ? 'zh-cn' : 'en')

  const themeConfig = useMemo<ThemeConfig>(() => ({
    algorithm: colorScheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      ...(colorScheme === 'dark' ? DARK_TOKENS : LIGHT_TOKENS),
      borderRadius: 8,
      borderRadiusSM: 6,
      controlHeight: 32,
      controlHeightSM: 28,
      fontSize: 13,
      fontSizeSM: 12,
      zIndexPopupBase: 1100,
      fontFamily: 'var(--dsw-font-family)',
    },
  }), [colorScheme])

  return (
    <StyleProvider layer>
      <ConfigProvider locale={isZh ? zhCN : enUS} theme={themeConfig}>
        {children}
      </ConfigProvider>
    </StyleProvider>
  )
}
