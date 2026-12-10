/** Scoped feature styles are emitted by the Client bundler. */
declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}
