/** The dependency's export map omits its published types; only the verified consumed functions are declared here. */
declare module 'chinese-holiday-calendar' {
  /** @returns years whose bundled holiday data is available. */
  export function getSupportedYears(): number[]
  /** @param date - Calendar date. @returns workday classification using bundled annual adjustments. */
  export function isWorkday(date: Date | string): boolean
}
