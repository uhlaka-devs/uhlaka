/** A WebAssembly file beside the Worker, compiled by Cloudflare when it loads it (ADR 0116 d1). */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
