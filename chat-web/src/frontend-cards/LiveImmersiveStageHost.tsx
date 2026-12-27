import { lazy, Suspense, useMemo, type ComponentProps } from 'react'
import type { ImmersiveStageFrame as ImmersiveStageFrameType } from './ImmersiveStageFrame'
import { useChatStore, type ChatStore } from '../state/chatStore'
import { resolveActivePath } from '../state/messageTree'
import { resolveActiveStageState } from './stageProtocol'

const LazyImmersiveStageFrame = lazy(() =>
  import('./ImmersiveStageFrame').then((m) => ({ default: m.ImmersiveStageFrame })),
)

type StageFrameRestProps = Omit<ComponentProps<typeof ImmersiveStageFrameType>, 'messages' | 'stageState'>

export function LiveImmersiveStageHost({
  store,
  initialState,
  activeStageOverrides,
  ...rest
}: StageFrameRestProps & {
  store: ChatStore
  initialState?: Record<string, unknown>
  activeStageOverrides?: Record<string, unknown>
}) {
  const s = useChatStore(store)
  const activePath = useMemo(
    () => resolveActivePath(s.messages, s.activeLeafId, s.preferredChildByParent),
    [s.messages, s.activeLeafId, s.preferredChildByParent],
  )
  const resolvedStageState = useMemo(
    () => resolveActiveStageState(initialState, activePath, activeStageOverrides),
    [initialState, activePath, activeStageOverrides],
  )
  return (
    <Suspense fallback={null}>
      <LazyImmersiveStageFrame {...rest} messages={activePath} stageState={resolvedStageState} />
    </Suspense>
  )
}
