/// <reference types="electron-vite/node" />

interface ImportMetaEnv {
  /** the Client ID of Vyse Music's own Spotify app, from .env.local when a release is built */
  readonly MAIN_VITE_SPOTIFY_CLIENT_ID?: string;
  /** Vyse Music's own Google app, for signing in: its client ID and, for a kind of app that has one, its client secret */
  readonly MAIN_VITE_GOOGLE_CLIENT_ID?: string;
  readonly MAIN_VITE_GOOGLE_CLIENT_SECRET?: string;
}
