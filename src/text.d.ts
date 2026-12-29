/** A file imported as its text (`with { type: 'text' }`). */
declare module '*.css' {
  const text: string;
  export default text;
}
declare module '*.svg' {
  const text: string;
  export default text;
}
/** The WordPress plugin that writes a package of WP-Filebase's documents (ADR 0169 d11), handed out as it is. */
declare module '*.php' {
  const text: string;
  export default text;
}
declare module '*.uhlaka-extension' {
  const text: string;
  export default text;
}
/** A file imported as its path (`with { type: 'file' }`); inside the single executable, a path into it. */
declare module '*.woff2' {
  const path: string;
  export default path;
}
