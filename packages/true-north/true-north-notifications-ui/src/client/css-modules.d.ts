/** Scoped CSS modules resolve to immutable class-name maps. */
declare module '*.module.css' { const classes: Readonly<Record<string, string>>; export default classes }
