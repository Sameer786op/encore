declare module "*.png" {
  const url: string;
  export default url;
}

/** a file's own text */
declare module "*?raw" {
  const text: string;
  export default text;
}

/** an asset built into the script as a data: URL, which a canvas can draw without becoming unreadable */
declare module "*?inline" {
  const url: string;
  export default url;
}

/** the same for files Vite doesn't know as assets */
declare module "*?url&inline" {
  const url: string;
  export default url;
}

/** a script built on its own by Vite, for a worker or an audio worklet */
declare module "*?worker&url" {
  const url: string;
  export default url;
}
