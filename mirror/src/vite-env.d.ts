/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_DEFAULT_MODE?: 'demo' | 'live'
  readonly VITE_API_BASE?: string
}
