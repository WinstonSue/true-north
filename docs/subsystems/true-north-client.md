# True North client navigation

English | [中文](true-north-client.zh.md)

The product-owned directory opens existing business panels through native layout navigation. The [product reference](../../packages/true-north/true-north-ui/README.md) owns availability, contribution lifetime and return focus.

## Types

### `BuiltinPluginRegistration`

```ts type-equiv
/** Native plugin-directory card text resolved by the contributing domain. */
interface BuiltinPluginRegistration {
  panelId: MainPanelId
  order: number
  title: () => string
  description: () => string
}
```

### `BuiltinPluginEntry`

```ts type-equiv
/** Current localized directory entry; its icon is rendered through the keyed slot. */
interface BuiltinPluginEntry {
  panelId: MainPanelId
  order: number
  title: string
  description: string
}
```

### `TrueNorthPlugins`

```ts type-equiv
/** Domain contributions remain owned by the registering Client plugin. */
interface TrueNorthPlugins {
  /**
   * Add a directory entry, its icon and its sidebar selection ownership.
   * @param entry - Existing main-panel identity and locale-owned presentation.
   * @param icon - Pure glyph component registered through the directory icon slot.
   * @returns idempotent disposer releasing all three registrations.
   * @throws when the panel is missing, duplicated or cannot acquire its launcher ownership.
   */
  register(entry: BuiltinPluginRegistration, icon: SlotComponent<PropsRuntime<'trueNorth.plugins.icon'>>): () => void
  /**
   * Return to the directory and focus the contributing domain's card.
   * @param panelId - Registered domain whose return button was activated.
   */
  openDirectory(panelId: MainPanelId): void
}
```
