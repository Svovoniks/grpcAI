import type { GrpcAiApi } from '../shared/types'

declare global {
  interface Window {
    api: GrpcAiApi
  }
}

export {}
