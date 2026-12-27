import {
  PROTOCOL_VERSION,
  type HostToWebEvent,
  type WebToHostAction,
} from './protocol'

type ActionListener = (action: WebToHostAction) => void

let previewActionListener: ActionListener | null = null

export function isEmbeddedHost(): boolean {
  if (typeof window === 'undefined') return false
  if (window.NovenAndroid) return true
  const params = new URLSearchParams(window.location.search)
  return params.get('embedded') === '1'
}

export function setPreviewActionHandler(listener: ActionListener | null): void {
  previewActionListener = listener
}

export function postToHost(action: WebToHostAction): void {
  if (typeof window !== 'undefined' && window.NovenAndroid?.postMessage) {
    window.NovenAndroid.postMessage(JSON.stringify(action))
    return
  }
  previewActionListener?.(action)
}

export function installWindowBridge(
  onEvent: (event: HostToWebEvent) => void,
): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }

  const dispatch = (input: HostToWebEvent | HostToWebEvent[]): void => {
    if (Array.isArray(input)) {
      for (const item of input) {
        onEvent(item)
      }
      return
    }
    onEvent(input)
  }

  window.NovenChat = {
    protocolVersion: PROTOCOL_VERSION,
    dispatch,
  }

  postToHost({
    type: 'ready',
    protocolVersion: PROTOCOL_VERSION,
  })

  return () => {
    if (window.NovenChat?.dispatch === dispatch) {
      delete window.NovenChat
    }
  }
}
