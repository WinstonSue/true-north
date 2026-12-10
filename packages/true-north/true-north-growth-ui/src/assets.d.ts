/** CSS Modules keep organizer styles scoped to their owning package. */
declare module '*.module.css' {
  const styles: Record<string, string>
  export default styles
}

/** The product canvas loads its proprietary text renderer's published stylesheet. */
declare module '@sue/board-react-text/style.css' {}
