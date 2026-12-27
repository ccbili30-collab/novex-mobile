import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type MouseEvent,
  type PointerEvent,
  type TouchEvent,
} from 'react'
import { groupSessions } from './sessionList'
import type { ComposerDraft } from '../state/composerDraft'
import { nativeNotifyFirstFrameReady, registerNativeBackHandler } from '../bridge/nativeHost'
import { ActionMenu, type ActionMenuItem } from '../components/ActionMenu'
import { ChatStreamView } from '../components/ChatStreamView'
import { CreateHero } from '../components/CreateHero'
import type { StageSessionContext } from '../frontend-cards/ImmersiveStageFrame'
import { StageExitHandle } from '../frontend-cards/StageExitHandle'
import { useStageAndImmersiveView } from '../hooks/useStageAndImmersiveView'
import { LiveImmersiveStageHost } from '../frontend-cards/LiveImmersiveStageHost'
import {
  ArrowUpIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronIcon,
  ChevronLeftIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  ExpandIcon,
  FileIcon,
  ImageIcon,
  LayersIcon,
  MoreIcon,
  PlusIcon,
  SearchIcon,
  SendIcon,
  SidebarIcon,
  SlidersIcon,
  SparkIcon,
  StopIcon,
  TrashIcon,
  UserIcon,
} from '../components/Icons'
import { getCopy, type LocaleCopy } from '../i18n/locales'
import { useChatStoreSelector, type ChatStore, type ChatStoreState, type ShellStoreState } from '../state/chatStore'
import { getLastStorageError, subscribeStorageErrors } from '../storage/localDb'
import { NvButton, NvNotice, NvSegmented } from '../ui/Primitives'
import { formatFileSize, isSafeImageUrl, readFileAsAttachment } from '../utils/attachments'
import type { ImportedConversation } from '../utils/chatImporter'
import { bookCopy } from '../i18n/book'
import { coverDestination } from '../folio/shelf'
import { ContextRingPopover } from './ContextRingPopover'
import { ModelSwitchPopover } from './ModelSwitchPopover'
import type { PreviewController } from './mockHost'

const LazyOpening = lazy(() => import('../folio/Opening'))
const WorkTitle = lazy(() => import('../folio/Opening').then(m => ({ default: m.WorkTitle })))
const LazyReader = lazy(() => import('../folio/Reader'))
const LazyCardBookView = lazy(() => import('./CardBookView').then((m) => ({ default: m.CardBookView })))
const LazyMeProfileView = lazy(() => import('./MeProfileView').then((m) => ({ default: m.MeProfileView })))
const LazySessionSettingsDrawer = lazy(() =>
  import('./SessionSettingsDrawer').then((m) => ({ default: m.SessionSettingsDrawer })),
)
const LazyConversationImportPicker = lazy(() =>
  import('../components/ConversationImportPicker').then((m) => ({ default: m.ConversationImportPicker })),
)
const PREMISE_KEYS: readonly (keyof LocaleCopy)[] = [
  'heroPremise0',
  'heroPremise1',
  'heroPremise2',
  'heroPremise3',
  'heroPremise4',
  'heroPremise5',
  'heroPremise6',
  'heroPremise7',
]

const BLANK_TAP_IGNORE =
  'button, a, input, textarea, label, select, [role="menuitem"], [role="dialog"], .nv-hero-ribbon, .nv-msg-bubble, .nv-msg-actions, .nv-inline-editor, .nv-search-bar, .nv-md'

interface ShellStoreSlice extends ShellStoreState {
  isBlankSession: boolean
}

function selectShellSlice(s: ChatStoreState): ShellStoreSlice {
  return {
    locale: s.locale,
    theme: s.theme,
    sessionId: s.sessionId,
    sessionTitle: s.sessionTitle,
    config: s.config,
    display: s.display,
    isBlankSession: s.messages.length === 0,
  }
}

function isShellSliceEqual(a: ShellStoreSlice, b: ShellStoreSlice): boolean {
  return (
    a.locale === b.locale &&
    a.theme === b.theme &&
    a.sessionId === b.sessionId &&
    a.sessionTitle === b.sessionTitle &&
    a.config === b.config &&
    a.display === b.display &&
    a.isBlankSession === b.isBlankSession
  )
}

export function PreviewShell({
  store,
  controller,
  freshInstall,
}: {
  freshInstall: boolean
  store: ChatStore
  controller: PreviewController
}) {
  const state = useChatStoreSelector(store, selectShellSlice, isShellSliceEqual)
  const sim = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const copy = getCopy(state.locale)

  const [cover] = useState(() => coverDestination(window.location.hash, sim.cards))
  const [stageTab, setStageTab] = useState<'chat' | 'studio' | 'me'>(freshInstall || cover || window.location.hash === '#cards' ? 'studio' : 'chat')
  const [visitedTabs, setVisitedTabs] = useState<{ studio: boolean; me: boolean }>({ studio: false, me: false })
  const [drawerMounted, setDrawerMounted] = useState(false)
  useEffect(() => {
    if (stageTab === 'studio' || stageTab === 'me') {
      setVisitedTabs((prev) => (prev[stageTab] ? prev : { ...prev, [stageTab]: true }))
    }
  }, [stageTab])
  const [cardOpen, setCardOpen] = useState(false)
  const [studioInitialKind, setStudioInitialKind] = useState<'world' | 'character'>()
  const [stageRuntimeErrors, setStageRuntimeErrors] = useState<string[]>([])
  const draft = controller.currentDraft()
  const { text: inputText, files: pendingAttachments, quote: quoteDraft } = useSyncExternalStore(draft.subscribe, draft.get, draft.get)
  const setInputText = draft.edit
  const picking = useRef<ComposerDraft>()
  const [composerExpanded, setComposerExpanded] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false)
  const [storageWarning, setStorageWarning] = useState(() => !!getLastStorageError())
  useEffect(() => subscribeStorageErrors(() => setStorageWarning(true)), [])
  useEffect(() => {
    if (sessionDrawerOpen) setDrawerMounted(true)
  }, [sessionDrawerOpen])
  const [reading, setReading] = useState<string>()
  const [searchOpen, setSearchOpen] = useState(false)
  const [scrollToTopSignal, setScrollToTopSignal] = useState(0)
  const [wideMode, setWideMode] = useState(false)
  const [sessionFilter, setSessionFilter] = useState('')
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [importFailed, setImportFailed] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const [multiSelectMode, setMultiSelectMode] = useState(false)
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([])
  const [showArchived, setShowArchived] = useState(false)
  const [premiseIdx, setPremiseIdx] = useState(0)
  const [pendingImportChats, setPendingImportChats] = useState<ImportedConversation[] | null>(null)

  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const isComposingRef = useRef(false)
  const sidebarRef = useRef<HTMLElement | null>(null)
  const chatPaneRef = useRef<HTMLDivElement | null>(null)
  const studioPaneRef = useRef<HTMLDivElement | null>(null)
  const mePaneRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    isComposingRef.current = false
    setComposerExpanded(false)
  }, [draft])

  const syncComposerHeight = useCallback(() => {
    const ta = composerTextareaRef.current
    if (!ta || isComposingRef.current) return
    const nextScroll = ta.scrollHeight
    const target = `${Math.min(132, Math.max(28, nextScroll))}px`
    if (!inputText) {
      if (ta.style.height !== '28px') ta.style.height = '28px'
      return
    }
    ta.style.height = 'auto'
    const measured = Math.min(132, Math.max(28, ta.scrollHeight))
    if (`${measured}px` !== target || ta.style.height !== `${measured}px`) {
      ta.style.height = `${measured}px`
    }
  }, [inputText])

  useEffect(() => {
    syncComposerHeight()
  }, [syncComposerHeight])

  useEffect(() => {
    const syncInert = (el: HTMLElement | null, disabled: boolean) => {
      if (!el) return
      ;(el as HTMLElement & { inert: boolean }).inert = disabled
      if (disabled && typeof document !== 'undefined') {
        const active = document.activeElement
        if (active instanceof HTMLElement && el.contains(active)) {
          active.blur()
        }
      }
    }
    syncInert(sidebarRef.current, !sidebarOpen)
    syncInert(chatPaneRef.current, stageTab !== 'chat')
    syncInert(studioPaneRef.current, stageTab !== 'studio')
    syncInert(mePaneRef.current, stageTab !== 'me')
  }, [sidebarOpen, stageTab])
  const chatImportInputRef = useRef<HTMLInputElement | null>(null)
  const phoneFrameRef = useRef<HTMLDivElement | null>(null)
  const edgeSwipeRef = useRef({ startX: 0, startY: 0, active: false })
  const attachSeqRef = useRef(0)
  const stageCanGoBackRef = useRef(false)
  const stageBackTriggerRef = useRef<(() => void) | null>(null)
  const handleStageCanGoBack = useCallback((canGoBack: boolean) => {
    stageCanGoBackRef.current = canGoBack
  }, [])
  const handleRegisterStageBack = useCallback((trigger: (() => void) | null) => {
    stageBackTriggerRef.current = trigger
  }, [])

  const activeCompatRenderRules = useMemo(() => {
    const mounted = new Set(sim.activeMountedCardIds)
    return sim.activeSessionCards.flatMap(c =>
      mounted.has(c.id) && c.compatRenderEnabled !== false ? c.compatRenderRules ?? [] : [])
  }, [sim.activeSessionCards, sim.activeMountedCardIds])

  const handleSandboxSendAction = useCallback(
    (
      text: string,
      patch?: Record<string, unknown>,
      options?: import('../bridge/protocol').StageSendOptions,
    ) => {
      const trimmed = text.trim()
      if (!trimmed) return
      controller.sendUserMessage(trimmed, undefined, undefined, patch, true, options)
    },
    [controller],
  )

  const handleStageRuntimeError = useCallback((errText: string) => {
    setStageRuntimeErrors((prev) => {
      if (prev.includes(errText)) return prev
      return [...prev.slice(-4), errText]
    })
  }, [])

  const activeImmersiveStage = useMemo(() => {
    const owner = sim.activeSessionCards.find((c) => c.immersiveStage?.html)
    return owner?.immersiveStage
      ? { cardId: owner.id, cardName: owner.name, stage: owner.immersiveStage }
      : null
  }, [sim.activeSessionCards])

  const activeStageSessionContext = useMemo<StageSessionContext>(() => {
    const charCard =
      sim.activeSessionCards.find((c) => c.kind === 'character' && c.id !== activeImmersiveStage?.cardId)
      ?? sim.activeSessionCards.find((c) => c.kind === 'character')
    const worldCards = sim.activeSessionCards.filter((c) => c.kind === 'world' && c.id !== activeImmersiveStage?.cardId)
    const personaParts = [
      charCard?.content?.trim(),
      charCard ? '' : state.config.systemPrompt?.trim(),
      ...worldCards.map((w) => (w.content?.trim() ? `【${w.name}】\n${w.content.trim()}` : '')),
    ].filter(Boolean)
    const charName = sim.activeRoles.assistantName?.trim() || charCard?.name?.trim() || state.sessionTitle || 'AI'
    const charAvatar = sim.activeRoles.assistantAvatarUrl || charCard?.coverUrl
    return {
      sessionId: sim.activeSessionId,
      sessionTitle: sim.sessions.find((s) => s.id === sim.activeSessionId)?.title ?? state.sessionTitle,
      character: {
        id: charCard?.id ?? `session_${sim.activeSessionId}`,
        name: charName,
        ...(charAvatar ? { avatarUrl: charAvatar } : {}),
        persona: personaParts.join('\n\n'),
        ...(charCard?.summary ? { summary: charCard.summary } : {}),
      },
      user: {
        name: sim.activeRoles.userName?.trim() || sim.profile.nickname || copy.meTabLabel,
        ...(sim.activeRoles.userAvatarUrl ? { avatarUrl: sim.activeRoles.userAvatarUrl } : {}),
        ...(sim.activePersonaBio ? { persona: sim.activePersonaBio } : {}),
      },
    }
  }, [
    sim.activeSessionId,
    sim.activeSessionCards,
    sim.sessions,
    sim.profile.nickname,
    sim.activeRoles,
    sim.activePersonaBio,
    activeImmersiveStage?.cardId,
    state.config.systemPrompt,
    state.sessionTitle,
  ])

  const isBlankSession = state.isBlankSession
  const sessionMode = sim.activeStorySettings.sessionMode === 'work' ? 'work' : 'chat'
  const editingId = sessionMode === 'work' ? sim.activeEditingCardId : undefined
  const editing = editingId ? sim.activeSessionCards.find(card => card.id === editingId) : undefined
  const opening = !isBlankSession ? undefined : sessionMode === 'work' ? editing
    : sim.activeSessionCards.find(card => sim.activeMountedCardIds.includes(card.id))

  useEffect(() => {
    if (!isBlankSession || opening || inputText.length > 0) return
    const timer = window.setInterval(() => setPremiseIdx((i) => (i + 1) % PREMISE_KEYS.length), 6500)
    return () => window.clearInterval(timer)
  }, [isBlankSession, opening, inputText.length])

  const hasActiveStage = Boolean(activeImmersiveStage)
  const closeShellDrawers = useCallback(() => {
    setSidebarOpen(false)
    setSessionDrawerOpen(false)
  }, [])
  const {
    stageViewActive,
    immersive,
    stageExitConfirmOpen,
    setStageExitConfirmOpen,
    enterImmersive,
    exitImmersive,
    toggleStageView,
    requestExitImmersive,
  } = useStageAndImmersiveView({
    sessionId: sim.activeSessionId,
    hasActiveStage,
    onBeforeEnter: closeShellDrawers,
    onStopActiveRun: controller.stopActiveRun,
  })

  useEffect(() => {
    if (!stageViewActive) {
      const id1 = window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => nativeNotifyFirstFrameReady())
      })
      return () => window.cancelAnimationFrame(id1)
    }
    const fallbackTimer = window.setTimeout(() => nativeNotifyFirstFrameReady(), 900)
    return () => window.clearTimeout(fallbackTimer)
  }, [stageViewActive])

  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (stageExitConfirmOpen) {
        setStageExitConfirmOpen(false)
        return true
      }
      if (sidebarOpen) {
        setSidebarOpen(false)
        return true
      }
      if (sessionDrawerOpen) {
        setSessionDrawerOpen(false)
        return true
      }
      if (immersive) {
        if (stageViewActive && stageCanGoBackRef.current && stageBackTriggerRef.current) {
          stageBackTriggerRef.current()
          return true
        }
        if (hasActiveStage) {
          setStageExitConfirmOpen(true)
          return true
        }
        exitImmersive()
        return true
      }
      if (searchOpen) {
        setSearchOpen(false)
        return true
      }
      return false
    }, 30)
  }, [stageExitConfirmOpen, sidebarOpen, sessionDrawerOpen, stageViewActive, hasActiveStage, immersive, exitImmersive, setStageExitConfirmOpen, searchOpen])

  useEffect(() => {
    return registerNativeBackHandler(() => {
      if (stageTab !== 'chat') {
        setStageTab('chat')
        return true
      }
      return false
    }, 0)
  }, [stageTab])

  useEffect(() => {
    if (!immersive) return
    const onPop = () => {
      if (hasActiveStage) setStageExitConfirmOpen(true)
      else exitImmersive()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (stageExitConfirmOpen) setStageExitConfirmOpen(false)
        else if (hasActiveStage) setStageExitConfirmOpen(true)
        else exitImmersive()
      }
    }
    window.addEventListener('popstate', onPop)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('popstate', onPop)
      window.removeEventListener('keydown', onKey)
    }
  }, [immersive, hasActiveStage, stageExitConfirmOpen, exitImmersive, setStageExitConfirmOpen])

  const handleBlankTap = (event: MouseEvent<HTMLDivElement>) => {
    if (immersive || stageViewActive) return
    const target = event.target as HTMLElement | null
    if (!target || target.closest(BLANK_TAP_IGNORE)) return
    if (window.getSelection()?.toString()) return
    enterImmersive()
  }

  const beginEdge = (x: number, y: number) => {
    // Disable web edge-swipe exit inside interactive immersive stages so it never
    // conflicts with Android system back gestures or internal stage swipes.
    if (!immersive || hasActiveStage || !phoneFrameRef.current) return
    const rect = phoneFrameRef.current.getBoundingClientRect()
    edgeSwipeRef.current = { startX: x, startY: y, active: x - rect.left >= 0 && x - rect.left <= 28 }
  }
  const endEdge = (x: number, y: number) => {
    if (!edgeSwipeRef.current.active) return
    edgeSwipeRef.current.active = false
    if (x - edgeSwipeRef.current.startX >= 54 && Math.abs(y - edgeSwipeRef.current.startY) <= 48) exitImmersive()
  }

  const drafts = sidebarOpen ? controller.draftIds() : undefined
  const previewLine = (item: { id: string; preview: string }) => drafts?.has(item.id)
    ? <div className="nv-session-preview"><strong>{copy.sessionDraft}</strong>{item.preview}</div>
    : item.preview && <div className="nv-session-preview">{item.preview}</div>

  const sessionGroups = useMemo(() => groupSessions(sim.sessions, sessionFilter, copy), [sim.sessions, sessionFilter, copy])

  const toggleSelectSession = (sid: string) => {
    setSelectedSessionIds((prev) => (prev.includes(sid) ? prev.filter((id) => id !== sid) : [...prev, sid]))
  }

  const exitMultiSelect = () => {
    setMultiSelectMode(false)
    setSelectedSessionIds([])
  }

  const removeStories = async (ids: string[]) => {
    setDeleteFailed(false)
    const ok = await controller.deleteSessions(ids)
    if (ok) exitMultiSelect()
    else setDeleteFailed(true)
  }

  const activeSessionTitle =
    sim.sessions.find((s) => s.id === sim.activeSessionId)?.title ?? state.sessionTitle
  const activeModelName = sim.liveEndpoint.modelId.trim() || state.config.modelName

  const addFiles = async (fileList: FileList | null) => {
    const owner = picking.current ?? draft
    picking.current = undefined
    if (!fileList || fileList.length === 0) return
    await owner.read(Promise.all(
      Array.from(fileList).map((file) =>
        readFileAsAttachment(file, `att-${Date.now()}-${++attachSeqRef.current}`),
      ),
    ))
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = event.clipboardData?.files
    if (!files || files.length === 0) return
    const images = Array.from(files).filter((f) => f.type.startsWith('image/') && !f.type.includes('svg'))
    if (images.length === 0) return
    if (!event.clipboardData.getData('text/plain')) event.preventDefault()
    void draft.read(Promise.all(
      images.map((file) => readFileAsAttachment(file, `att-${Date.now()}-${++attachSeqRef.current}`)),
    ))
  }

  const preparing = useRef(new WeakSet<typeof draft>())
  const [workIssue, setWorkIssue] = useState<{ id: string; text: string }>()
  const submit = async () => {
    if (draft !== controller.currentDraft()) return
    if (sim.isStreaming) {
      controller.stopActiveRun()
      return
    }
    const trimmed = inputText.trim()
    if (!trimmed && pendingAttachments.length === 0) return
    const outgoing = pendingAttachments
    let finalText = trimmed
    const images = outgoing.flatMap(file => file.kind === 'image' && file.previewUrl?.startsWith('data:')
      ? [{ name: file.name, mimeType: file.mimeType, dataUrl: file.previewUrl }] : [])
    setWorkIssue(undefined)
    if (sessionMode === 'work' && !immersive && images.length) {
      const before = draft.get()
      if (preparing.current.has(draft)) return
      preparing.current.add(draft)
      const paths = await controller.addSessionStageAssets(images).catch(() => undefined)
      preparing.current.delete(draft)
      if (draft !== controller.currentDraft() || draft.get() !== before || controller.getSnapshot().isStreaming) return
      if (!paths) { setWorkIssue({ id: sim.activeSessionId, text: bookCopy(copy).assetError }); return }
      if (paths.length) {
        const note = `[${copy.stageAssetsSavedNote}: ${paths.join(', ')}]`
        finalText = finalText ? `${finalText}\n${note}` : note
      }
    }
    controller.sendUserMessage(finalText, undefined, outgoing.length > 0 ? outgoing : undefined)
    draft.sent()
  }

  const openMe = () => {
    setSidebarOpen(false)
    setSessionDrawerOpen(false)
    exitImmersive()
    setStageTab('me')
  }

  const hasStaleCards = sim.staleMountedCardIds.length > 0

  const showReader = sessionMode === 'chat' && !stageViewActive && (!isBlankSession || !!opening)
  const topbarMoreItems: ActionMenuItem[] = [
    ...(showReader && !isBlankSession ? [{ id: 'top', label: copy.actionScrollToTop, icon: <ArrowUpIcon size={13} />,
      onSelect: () => setScrollToTopSignal(n => n + 1) }] : []),
    {
      id: 'session-settings',
      label: hasStaleCards
        ? `${copy.topSessionSettings} · ${copy.cardUpdateAvailableBadge}`
        : copy.topSessionSettings,
      icon: <SlidersIcon size={13} />,
      onSelect: () => {
        setSidebarOpen(false)
        setSessionDrawerOpen((v) => !v)
      },
    },
    {
      id: 'search',
      label: copy.previewTopbarSearch,
      icon: <SearchIcon size={13} />,
      onSelect: () => setSearchOpen((v) => !v),
    },
    {
      id: 'export-md',
      label: copy.previewExportMd,
      icon: <DownloadIcon size={13} />,
      onSelect: () => controller.exportCurrentChat('markdown'),
    },
    {
      id: 'export-json',
      label: copy.previewExportJson,
      icon: <DownloadIcon size={13} />,
      onSelect: () => controller.exportCurrentChat('json'),
    },
  ]

  const attachMenuItems: ActionMenuItem[] = [
    {
      id: 'upload-image',
      label: copy.composerUploadImage,
      icon: <ImageIcon size={14} />,
      onSelect: () => { picking.current = draft; imageInputRef.current?.click() },
    },
    {
      id: 'upload-file',
      label: copy.composerUploadFile,
      icon: <FileIcon size={14} />,
      onSelect: () => { picking.current = draft; fileInputRef.current?.click() },
    },
  ]

  const showQuote = isBlankSession && !editingId && !opening && inputText.length === 0 && pendingAttachments.length === 0
  const premiseKey = PREMISE_KEYS[premiseIdx % PREMISE_KEYS.length] ?? PREMISE_KEYS[0]

  const hideTabs = (immersive && stageTab === 'chat') || (cardOpen && stageTab === 'studio')
  const bottomNav = (
    <nav className="nv-bottom-nav" data-tab={stageTab}>
      <span className="nv-bottom-nav-pill" aria-hidden="true" />
      <button
        type="button"
        className={`nv-bottom-nav-item ${stageTab === 'chat' ? 'nv-bottom-nav-item--active' : ''}`}
        onClick={() => setStageTab('chat')}
      >
        <SidebarIcon size={16} />
        <span>{copy.navStories}</span>
      </button>
      <button
        type="button"
        className={`nv-bottom-nav-item ${stageTab === 'studio' ? 'nv-bottom-nav-item--active' : ''}`}
        onClick={() => setStageTab('studio')}
      >
        <BookOpenIcon size={17} />
        <span>{cardOpen && stageTab === 'chat' ? bookCopy(copy).toCard : copy.navStudio}</span>
      </button>
      <button
        type="button"
        className={`nv-bottom-nav-item ${stageTab === 'me' ? 'nv-bottom-nav-item--active' : ''}`}
        onClick={() => setStageTab('me')}
      >
        <UserIcon size={16} />
        <span>{copy.meTabLabel}</span>
      </button>
    </nav>
  )

  return (
    <div className="nv-preview-layout">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".docx,.pdf,.txt,.md,.markdown,.json,.csv,.ts,.tsx,.js,.py,.kt,.java,.xml,.yaml,.yml,.html,.css,.log,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*"
        multiple
        hidden
        onChange={(e) => {
          void addFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <input
        ref={chatImportInputRef}
        type="file"
        accept=".zip,.json,.jsonl,.md,.txt,application/zip,application/json,text/markdown,text/plain"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          void controller.parseLegacyConversationFile(file).then((res) => {
            if (res.ok && res.conversations.length > 0) {
              setPendingImportChats(res.conversations)
            }
          })
        }}
      />
      {pendingImportChats && (
        <Suspense fallback={null}>
          <LazyConversationImportPicker
            conversations={pendingImportChats}
            copy={copy}
            onCancel={() => setPendingImportChats(null)}
            onConfirm={(selected) => {
              setPendingImportChats(null)
              setImportFailed(false)
              void controller.commitImportedConversations(selected).then((res) => {
                setImportFailed(!res.ok)
                if (res.ok) setSidebarOpen(false)
              })
            }}
          />
        </Suspense>
      )}
      <main className="nv-preview-stage">
        <div className="nv-stage-toolbar">
          <div className="nv-stage-actions" />
          <div className="nv-stage-actions">
            <button
              type="button"
              className={`nv-stage-btn ${wideMode ? 'nv-stage-btn--active' : ''}`}
              onClick={() => setWideMode((v) => !v)}
            >
              <span>{copy.previewWidthToggle}</span>
            </button>
            <button
              type="button"
              className="nv-stage-btn"
              onClick={() => controller.toggleLocale(state.locale === 'zh' ? 'en' : 'zh')}
            >
              <span>{copy.previewLocaleButton}</span>
            </button>
          </div>
        </div>

        <div ref={phoneFrameRef} className={`nv-phone-frame ${wideMode ? 'nv-phone-frame--wide' : ''}`}>
          {storageWarning && <div className="nv-storage-warning">
            <NvNotice error><div className="nv-console-row">
              <span>{copy.storageWarning}</span>
              <NvButton variant="icon" aria-label={copy.searchClose} onClick={() => setStorageWarning(false)}>
                <CloseIcon size={14} />
              </NvButton>
            </div></NvNotice>
          </div>}
          <div
            className="nv-sheet-backdrop"
            data-open={sidebarOpen || sessionDrawerOpen ? 'true' : 'false'}
            aria-hidden="true"
            onClick={() => {
              setSidebarOpen(false)
              setSessionDrawerOpen(false)
            }}
          />

          <aside
            ref={sidebarRef}
            className="nv-sidebar"
            data-open={sidebarOpen ? 'true' : 'false'}
            aria-hidden={!sidebarOpen}
          >
              <div className="nv-sidebar-head">
                {multiSelectMode ? (
                  <>
                    <div className="nv-console-row">
                      <button
                        type="button"
                        className="nv-icon-btn"
                        aria-label={copy.searchClose}
                        onClick={exitMultiSelect}
                      >
                        <CloseIcon size={14} />
                      </button>
                      <span className="nv-sidebar-title">
                        {`${copy.sessionSelectTitle} (${selectedSessionIds.length})`}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="nv-sidebar-text-btn"
                      onClick={() => {
                        const visibleIds = [
                          ...sessionGroups.groups.flatMap((g) => g.items.map((i) => i.id)),
                          ...(showArchived ? sessionGroups.archived.map((i) => i.id) : []),
                        ]
                        setSelectedSessionIds((prev) => (prev.length === visibleIds.length ? [] : visibleIds))
                      }}
                    >
                      {copy.sessionSelectAll}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="nv-sidebar-title">{copy.previewSessionsTitle}</span>
                    <div className="nv-console-row">
                      <NvButton
                        variant="secondary"
                        onClick={() => chatImportInputRef.current?.click()}
                      >
                        <span>{copy.sidebarImportChatBtn}</span>
                      </NvButton>
                      <NvButton
                        variant="primary"
                        onClick={() => {
                          controller.createSession()
                          setSidebarOpen(false)
                        }}
                      >
                        <PlusIcon size={13} />
                        <span>{copy.previewNewSessionBtn}</span>
                      </NvButton>
                      <button
                        type="button"
                        className="nv-icon-btn"
                        aria-label={copy.searchClose}
                        onClick={() => {
                          exitMultiSelect()
                          setSidebarOpen(false)
                        }}
                      >
                        <CloseIcon size={14} />
                      </button>
                    </div>
                  </>
                )}
              </div>
              {!multiSelectMode && (
                <div className="nv-sidebar-search">
                  <input
                    type="text"
                    className="nv-field-input"
                    value={sessionFilter}
                    placeholder={copy.previewSearchSessionsPlaceholder}
                    onChange={(e) => setSessionFilter(e.target.value)}
                  />
                </div>
              )}
              {importFailed && <div className="nv-sidebar-search nv-inline-error" role="alert">{copy.chatImportStorageFailure}</div>}
              {deleteFailed && <div className="nv-sidebar-search nv-inline-error" role="alert">{copy.sessionDeleteFailed}</div>}
              <div className="nv-sidebar-list">
                {sessionGroups.groups.map((group, groupIdx) => (
                  <div key={group.id} className="nv-sidebar-group">
                    <div className="nv-sidebar-group-head">
                      <span className="nv-sidebar-group-title">{group.title}</span>
                      {groupIdx === 0 && !multiSelectMode && (
                        <button
                          type="button"
                          className="nv-icon-btn"
                          title={copy.sessionMultiSelectAction}
                          aria-label={copy.sessionMultiSelectAction}
                          onClick={() => {
                            setMultiSelectMode(true)
                            setSelectedSessionIds([])
                          }}
                        >
                          <CheckIcon size={13} />
                        </button>
                      )}
                    </div>
                    {group.items.map((item) => {
                      const isActive = item.id === sim.activeSessionId
                      const isRenaming = renamingSessionId === item.id
                      const isChecked = selectedSessionIds.includes(item.id)
                      const rowMenuItems: ActionMenuItem[] = [
                        {
                          id: 'rename',
                          label: copy.previewRenameSession,
                          icon: <EditIcon size={13} />,
                          onSelect: () => {
                            setRenamingSessionId(item.id)
                            setRenameText(item.title)
                          },
                        },
                        {
                          id: 'pin',
                          label: item.pinned ? copy.sessionUnpinAction : copy.sessionPinAction,
                          icon: <SparkIcon size={13} />,
                          onSelect: () => controller.togglePinSessions([item.id]),
                        },
                        {
                          id: 'archive',
                          label: copy.sessionArchiveAction,
                          icon: <LayersIcon size={13} />,
                          onSelect: () => controller.toggleArchiveSessions([item.id], true),
                        },
                        {
                          id: 'select',
                          label: copy.sessionMultiSelectAction,
                          icon: <CheckIcon size={13} />,
                          onSelect: () => {
                            setMultiSelectMode(true)
                            setSelectedSessionIds([item.id])
                          },
                        },
                        {
                          id: 'delete',
                          label: copy.previewDeleteSession,
                          icon: <TrashIcon size={13} />,
                          danger: true,
                          onSelect: () => void removeStories([item.id]),
                        },
                      ]
                      return (
                        <div
                          key={item.id}
                          className={`nv-session-item ${isActive && !multiSelectMode ? 'nv-session-item--active' : ''}`}
                          onClick={() => {
                            if (isRenaming) return
                            if (multiSelectMode) {
                              toggleSelectSession(item.id)
                              return
                            }
                            controller.selectSession(item.id)
                            setSidebarOpen(false)
                          }}
                        >
                          {multiSelectMode && (
                            <span
                              className={`nv-session-check ${isChecked ? 'nv-session-check--checked' : ''}`}
                              aria-hidden="true"
                            >
                              {isChecked && <CheckIcon size={10} />}
                            </span>
                          )}
                          <div className="nv-session-main">
                            {isRenaming ? (
                              <input
                                type="text"
                                className="nv-session-rename-input"
                                value={renameText}
                                autoFocus
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => setRenameText(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    controller.renameSession(item.id, renameText)
                                    setRenamingSessionId(null)
                                  } else if (e.key === 'Escape') {
                                    setRenamingSessionId(null)
                                  }
                                }}
                                onBlur={() => {
                                  controller.renameSession(item.id, renameText)
                                  setRenamingSessionId(null)
                                }}
                              />
                            ) : (
                              <div className="nv-session-name">{item.title}</div>
                            )}
                            {previewLine(item)}
                          </div>
                          {!multiSelectMode && !isRenaming && (
                            <div className="nv-session-row-actions" onClick={(e) => e.stopPropagation()}>
                              <ActionMenu
                                trigger={<MoreIcon size={14} />}
                                triggerLabel={copy.previewTopbarMore}
                                items={rowMenuItems}
                                direction="down"
                                align="right"
                              />
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ))}

                {sessionGroups.archived.length > 0 && (
                  <div className="nv-sidebar-group">
                    <button
                      type="button"
                      className="nv-sidebar-archived-toggle"
                      onClick={() => setShowArchived((v) => !v)}
                    >
                      <span>{`${copy.sessionGroupArchived} (${sessionGroups.archived.length})`}</span>
                      <ChevronIcon size={12} rotated={showArchived} />
                    </button>
                    {showArchived &&
                      sessionGroups.archived.map((item) => {
                        const isChecked = selectedSessionIds.includes(item.id)
                        const archivedMenuItems: ActionMenuItem[] = [
                          {
                            id: 'unarchive',
                            label: copy.sessionUnarchiveAction,
                            icon: <LayersIcon size={13} />,
                            onSelect: () => controller.toggleArchiveSessions([item.id], false),
                          },
                          {
                            id: 'delete',
                            label: copy.previewDeleteSession,
                            icon: <TrashIcon size={13} />,
                            danger: true,
                            onSelect: () => void removeStories([item.id]),
                          },
                        ]
                        return (
                          <div
                            key={item.id}
                            className="nv-session-item"
                            onClick={() => {
                              if (multiSelectMode) {
                                toggleSelectSession(item.id)
                                return
                              }
                              controller.selectSession(item.id)
                              setSidebarOpen(false)
                            }}
                          >
                            {multiSelectMode && (
                              <span
                                className={`nv-session-check ${isChecked ? 'nv-session-check--checked' : ''}`}
                                aria-hidden="true"
                              >
                                {isChecked && <CheckIcon size={10} />}
                              </span>
                            )}
                            <div className="nv-session-main">
                              <div className="nv-session-name">{item.title}</div>
                              {previewLine(item)}
                            </div>
                            {!multiSelectMode && (
                              <div className="nv-session-row-actions" onClick={(e) => e.stopPropagation()}>
                                <ActionMenu
                                  trigger={<MoreIcon size={14} />}
                                  triggerLabel={copy.previewTopbarMore}
                                  items={archivedMenuItems}
                                  direction="up"
                                  align="right"
                                />
                              </div>
                            )}
                          </div>
                        )
                      })}
                  </div>
                )}
              </div>

              {multiSelectMode && (
                <div className="nv-sidebar-batch-bar">
                  <button
                    type="button"
                    className="nv-sidebar-batch-btn"
                    disabled={selectedSessionIds.length === 0}
                    onClick={() => {
                      controller.togglePinSessions(selectedSessionIds)
                      exitMultiSelect()
                    }}
                  >
                    <SparkIcon size={14} />
                    <span>{copy.sessionBatchPin}</span>
                  </button>
                  <button
                    type="button"
                    className="nv-sidebar-batch-btn"
                    disabled={selectedSessionIds.length === 0}
                    onClick={() => {
                      controller.toggleArchiveSessions(selectedSessionIds, true)
                      exitMultiSelect()
                    }}
                  >
                    <LayersIcon size={14} />
                    <span>{copy.sessionBatchArchive}</span>
                  </button>
                  <button
                    type="button"
                    className="nv-sidebar-batch-btn nv-sidebar-batch-btn--danger"
                    disabled={selectedSessionIds.length === 0}
                    onClick={() => void removeStories(selectedSessionIds)}
                  >
                    <TrashIcon size={14} />
                    <span>{copy.sessionBatchDelete}</span>
                  </button>
                </div>
              )}
            </aside>

          {(drawerMounted || sessionDrawerOpen) && (
            <Suspense fallback={null}>
              <LazySessionSettingsDrawer
                key={sim.activeSessionId}
                open={sessionDrawerOpen}
                state={state}
                sim={sim}
                copy={copy}
                controller={controller}
                onClose={() => setSessionDrawerOpen(false)}
              />
            </Suspense>
          )}

          <div
            className="nv-world-shell"
            data-recess={sidebarOpen ? 'left' : sessionDrawerOpen ? 'right' : 'none'}
            data-immersive={hideTabs ? 'true' : 'false'}
          >
            <div className="nv-world-viewport">
              <div className="nv-world-track" data-tab={stageTab}>
                <div ref={chatPaneRef} className="nv-world-pane" data-pos={stageTab === 'chat' ? 'active' : 'left'} aria-hidden={stageTab !== 'chat'}>
                  <div
                    className={`nv-cabin-wrap ${immersive ? 'nv-cabin-wrap--immersive' : ''}`}
                    onTouchStart={(e: TouchEvent<HTMLDivElement>) => {
                const t = e.touches[0]
                if (t) beginEdge(t.clientX, t.clientY)
              }}
              onTouchEnd={(e: TouchEvent<HTMLDivElement>) => {
                const t = e.changedTouches[0]
                if (t) endEdge(t.clientX, t.clientY)
              }}
              onPointerDown={(e: PointerEvent<HTMLDivElement>) => beginEdge(e.clientX, e.clientY)}
              onPointerUp={(e: PointerEvent<HTMLDivElement>) => endEdge(e.clientX, e.clientY)}
            >
              {stageViewActive && activeImmersiveStage && (
                <LiveImmersiveStageHost
                  key={`${sim.activeSessionId}::${activeImmersiveStage.cardId}::${activeImmersiveStage.stage.bundleId ?? 'inline'}`}
                  store={store}
                  stageHtml={activeImmersiveStage.stage.html}
                  bundleId={activeImmersiveStage.stage.bundleId}
                  stageAssets={activeImmersiveStage.stage.assets}
                  initialState={activeImmersiveStage.stage.initialState}
                  activeStageOverrides={sim.activeStageOverrides}
                  title={activeImmersiveStage.cardName}
                  isStreaming={sim.isStreaming}
                  onSend={handleSandboxSendAction}
                  onPatchState={controller.patchStageState}
                  onStop={() => controller.stopActiveRun()}
                  onExit={requestExitImmersive}
                  onCanGoBackChange={handleStageCanGoBack}
                  registerBackTrigger={handleRegisterStageBack}
                  onStageError={handleStageRuntimeError}
                  visible={stageTab === 'chat'}
                  storageScope={`${sim.activeSessionId}::${activeImmersiveStage.cardId}`}
                  sessionId={sim.activeSessionId}
                  sessionContext={activeStageSessionContext}
                  onFirstPaintReady={nativeNotifyFirstFrameReady}
                />
              )}

              {stageViewActive && activeImmersiveStage && (
                <StageExitHandle
                  label={immersive ? copy.immersiveBackLabel : copy.immersiveEnterLabel}
                  onExit={immersive ? exitImmersive : enterImmersive}
                />
              )}

              {hasActiveStage && immersive && stageExitConfirmOpen && (
                <div
                  className="nv-stage-exit-backdrop"
                  role="dialog"
                  aria-modal="true"
                  onClick={() => setStageExitConfirmOpen(false)}
                >
                  <div className="nv-stage-exit-card" onClick={(e) => e.stopPropagation()}>
                    <div className="nv-stage-exit-title">{copy.stageExitConfirmTitle}</div>
                    <div className="nv-stage-exit-desc">{copy.stageExitConfirmDesc}</div>
                    <div className="nv-stage-exit-actions">
                      <NvButton variant="secondary" onClick={() => setStageExitConfirmOpen(false)}>
                        <span>{copy.stageExitConfirmStay}</span>
                      </NvButton>
                      <NvButton variant="primary" onClick={exitImmersive}>
                        <span>{copy.stageExitConfirmLeave}</span>
                      </NvButton>
                    </div>
                  </div>
                </div>
              )}

              {immersive && !stageViewActive && (
                <button
                  type="button"
                  className="nv-immersive-back-btn"
                  aria-label={copy.immersiveBackLabel}
                  onClick={requestExitImmersive}
                >
                  <ChevronLeftIcon size={16} />
                </button>
              )}

              <header className="nv-mock-topbar" aria-hidden={immersive}>
                  <div className="nv-mock-topbar-left">
                    <button
                      type="button"
                      className="nv-icon-btn"
                      title={copy.previewSessionsTitle}
                      onClick={() => {
                        setSessionDrawerOpen(false)
                        setSidebarOpen((v) => !v)
                      }}
                    >
                      <SidebarIcon size={16} />
                    </button>
                    {editingId ? <Suspense fallback={<span className="nv-mock-title">{activeSessionTitle}</span>}>
                      <WorkTitle card={editing} get={controller.storyBook} copy={copy} stale={hasStaleCards}
                        open={() => { setSidebarOpen(false); setSessionDrawerOpen(true) }} />
                    </Suspense> : <span className="nv-mock-title" title={activeSessionTitle}>{activeSessionTitle}</span>}
                  </div>
                  <div className="nv-topbar-mode-wrap">
                    <NvSegmented
                      options={[
                        { id: 'chat', label: copy.modeTalk },
                        { id: 'work', label: copy.modeWork },
                      ]}
                      value={sessionMode}
                      onChange={(next) =>
                        controller.updateSessionStorySettings({
                          sessionMode: next === 'work' ? 'work' : 'chat',
                        })
                      }
                    />
                  </div>
                  <div className="nv-mock-topbar-actions">
                    {activeImmersiveStage && (
                      <button
                        type="button"
                        className={`nv-icon-btn nv-stage-enter-btn ${stageViewActive ? 'nv-stage-enter-btn--active' : ''}`}
                        title={stageViewActive ? copy.stageSwitchToChatBtn : copy.stageEnterBtn}
                        aria-label={stageViewActive ? copy.stageSwitchToChatBtn : copy.stageEnterBtn}
                        aria-pressed={stageViewActive}
                        onClick={toggleStageView}
                      >
                        {copy.stageTabLabel}
                      </button>
                    )}
                    {showReader ? (
                      <NvButton variant="icon" aria-label={copy.readerTitle} title={copy.readerTitle}
                        onClick={() => setReading(sim.activeSessionId)}><BookOpenIcon size={17} /></NvButton>
                    ) : !isBlankSession && (
                      <button
                        type="button"
                        className="nv-icon-btn"
                        title={copy.actionScrollToTop}
                        aria-label={copy.actionScrollToTop}
                        onClick={() => setScrollToTopSignal((n) => n + 1)}
                      >
                        <ArrowUpIcon size={15} />
                      </button>
                    )}
                    <ActionMenu
                      trigger={
                        <span className="nv-more-trigger-wrap">
                          <MoreIcon size={15} />
                          {hasStaleCards && <span className="nv-more-badge-dot" aria-hidden="true" />}
                        </span>
                      }
                      triggerLabel={copy.previewTopbarMore}
                      items={topbarMoreItems}
                      direction="down"
                      align="right"
                    />
                  </div>
                </header>

              <div className="nv-mock-canvas-slot" data-opening={!!opening} onClick={handleBlankTap}>
                {opening ? (
                  <Suspense fallback={null}>
                    <LazyOpening key={opening.id} card={opening} get={controller.storyBook} copy={copy} />
                  </Suspense>
                ) : isBlankSession && editingId ? (
                  <NvButton className="nv-missing-work" variant="ghost" onClick={() => setSessionDrawerOpen(true)}>{bookCopy(copy).chooseAgain}</NvButton>
                ) : isBlankSession ? (
                  <div className="nv-hero-slot">
                    <CreateHero
                      copy={copy}
                      sessionId={state.sessionId}
                      onSyncGreeting={controller.syncHeroGreeting}
                    />
                  </div>
                ) : (
                  <ChatStreamView
                    store={store}
                    roleDisplay={sim.resolvedRoleDisplay}
                    searchOpen={searchOpen}
                    scrollToTopSignal={scrollToTopSignal}
                    compatRenderRules={activeCompatRenderRules}
                    onSendAction={handleSandboxSendAction}
                    onSearchOpenChange={setSearchOpen}
                  />
                )}
              </div>

              <div className="nv-mock-composer-shell">
                {workIssue?.id === sim.activeSessionId && <p role="alert" className="nv-art-error">{workIssue.text}</p>}
                {!immersive && (stageRuntimeErrors.length > 0 || sim.canUndoStageEdit) && (
                  <div className="nv-stage-builder-bar">
                    {stageRuntimeErrors.length > 0 && (
                      <>
                        <span className="nv-stage-builder-err">
                          {copy.stageRuntimeErrorCount.replace(
                            '{count}',
                            String(stageRuntimeErrors.length),
                          )}
                        </span>
                        <NvButton
                          variant="primary"
                          onClick={() => {
                            const prompt = `${copy.stageFixErrorPrompt}\n${stageRuntimeErrors.join('\n')}`
                            setStageRuntimeErrors([])
                            controller.sendUserMessage(prompt)
                          }}
                        >
                          <span>{copy.stageFixErrorBtn}</span>
                        </NvButton>
                      </>
                    )}
                    {sim.canUndoStageEdit && (
                      <NvButton
                        variant="secondary"
                        onClick={async () => {
                          const ok = await controller.undoSessionStageEdit()
                          if (sim.activeSessionId !== controller.getSnapshot().activeSessionId) return
                          if (!ok) { setWorkIssue({ id: sim.activeSessionId, text: bookCopy(copy).stageUndoError }); return }
                          setWorkIssue(undefined)
                          setStageRuntimeErrors([])
                        }}
                      >
                        <span>{copy.stageUndoEditBtn}</span>
                      </NvButton>
                    )}
                  </div>
                )}
                {quoteDraft && (
                  <div className="nv-composer-quote">
                    <span className="nv-composer-quote-text">
                      {copy.previewQuotingLabel}: {quoteDraft.text}
                    </span>
                    <button
                      type="button"
                      className="nv-icon-btn"
                      aria-label={copy.previewClearQuote}
                      onClick={() => draft.quote(null)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                )}
                <div className="nv-mock-composer-pill" data-popover-dock="">
                  {pendingAttachments.length > 0 && (
                    <div className="nv-pending-attachments">
                      {pendingAttachments.map((att) => {
                        const isImg = att.kind === 'image' && isSafeImageUrl(att.previewUrl)
                        return (
                          <div key={att.id} className={isImg ? 'nv-pending-thumb' : 'nv-pending-file'}>
                            {isImg ? (
                              <img src={att.previewUrl} alt={att.name} />
                            ) : (
                              <>
                                <FileIcon size={13} />
                                <span className="nv-pending-file-name">
                                  {att.name} ({formatFileSize(att.sizeBytes)})
                                </span>
                              </>
                            )}
                            <button
                              type="button"
                              className="nv-pending-remove"
                              aria-label={copy.composerRemoveAttachment}
                              onClick={() =>
                                draft.remove(att.id)
                              }
                            >
                              <CloseIcon size={10} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  <div
                    className="nv-composer-input-seat"
                    onClick={(e) => {
                      if ((e.target as HTMLElement | null)?.closest('button')) return
                      const ta = composerTextareaRef.current
                      if (ta && document.activeElement !== ta) ta.focus()
                    }}
                  >
                    {showQuote && (
                      <div className="nv-input-quote" aria-hidden="true">
                        {copy[premiseKey]}
                      </div>
                    )}
                    <textarea
                      ref={composerTextareaRef}
                      className="nv-mock-textarea"
                      rows={1}
                      value={inputText}
                      placeholder={editing && isBlankSession ? bookCopy(copy).writingWith : showQuote ? '' : copy.previewMockInputPlaceholder}
                      onCompositionStart={() => {
                        isComposingRef.current = true
                      }}
                      onCompositionEnd={() => {
                        isComposingRef.current = false
                        window.requestAnimationFrame(() => syncComposerHeight())
                      }}
                      onChange={(e) => setInputText(e.target.value)}
                      onPaste={handlePaste}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                          e.preventDefault()
                          submit()
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="nv-composer-expand-btn"
                      title={copy.composerExpandBtn}
                      aria-label={copy.composerExpandBtn}
                      onClick={() => setComposerExpanded(true)}
                    >
                      <ExpandIcon size={13} />
                    </button>
                  </div>
                  <div className="nv-composer-toolbar">
                    <div className="nv-composer-toolbar-left">
                      <ActionMenu
                        direction="up"
                        align="left"
                        triggerClassName="nv-attach-trigger"
                        triggerLabel={copy.composerAttachLabel}
                        trigger={<PlusIcon size={15} />}
                        items={attachMenuItems}
                      />
                      <ModelSwitchPopover
                        providers={sim.savedProviders}
                        liveEndpoint={sim.liveEndpoint}
                        activeModelName={activeModelName}
                        storySettings={sim.activeStorySettings}
                        webSearchApiKey={sim.webSearch.apiKey}
                        copy={copy}
                        onSelectModel={(providerId, modelId) =>
                          controller.selectProviderModel(providerId, modelId)
                        }
                        onUpdateStory={controller.updateSessionStorySettings}
                        onOpenConnect={openMe}
                      />
                      <ContextRingPopover
                        telemetry={sim.contextTelemetry}
                        copy={copy}
                        onCompactNow={() => {
                          void controller.compactCurrentSession()
                        }}
                        onChangeKeepRecent={(compactionKeepRecent) =>
                          controller.updateSessionStorySettings({ compactionKeepRecent })
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className={`nv-mock-send-btn ${sim.isStreaming ? 'nv-mock-send-btn--stop' : ''}`}
                      disabled={!sim.isStreaming && !inputText.trim() && pendingAttachments.length === 0}
                      aria-label={sim.isStreaming ? copy.previewStopLabel : copy.previewSendLabel}
                      onClick={submit}
                    >
                      {sim.isStreaming ? <StopIcon /> : <SendIcon />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
                </div>
                <div ref={studioPaneRef} className="nv-world-pane" data-pos={stageTab === 'studio' ? 'active' : stageTab === 'chat' ? 'right' : 'left'} aria-hidden={stageTab !== 'studio'}>
                  <div className="nv-stage-shell" data-card-open={cardOpen}>
                    {(visitedTabs.studio || stageTab === 'studio') && (
                      <Suspense fallback={null}>
                        <LazyCardBookView
                          key={studioInitialKind}
                          setCardOpen={setCardOpen}
                          active={stageTab === 'studio'}
                          onResume={id => { controller.selectSession(id); setStageTab('chat') }}
                          cards={sim.cards}
                          activeMountedCardIds={sim.activeMountedCardIds}
                          initialKind={studioInitialKind ?? cover?.kind}
                          initialCardId={studioInitialKind ? undefined : cover?.id}
                          copy={copy}
                          controller={controller}
                          onStartChatWithCard={cardId => { controller.startChatWithCard(cardId); setStageTab('chat') }}
                          onStartWorkWithCard={(id, kind) => { controller.startWorkWithCard(id, kind); setStageTab('chat') }}
                        />
                      </Suspense>
                    )}
                  </div>
                </div>
                <div ref={mePaneRef} className="nv-world-pane" data-pos={stageTab === 'me' ? 'active' : 'right'} aria-hidden={stageTab !== 'me'}>
                  <div className="nv-stage-shell">
                    {(visitedTabs.me || stageTab === 'me') && (
                      <Suspense fallback={null}>
                        <LazyMeProfileView
                          active={stageTab === 'me'}
                          state={state}
                          sim={sim}
                          copy={copy}
                          controller={controller}
                          onJumpToCards={(kind) => {
                            setStudioInitialKind(kind)
                            setStageTab('studio')
                          }}
                          onJumpToStories={() => setStageTab('chat')}
                        />
                      </Suspense>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <div className="nv-cabin-nav-slot" aria-hidden={hideTabs} ref={node => { if (node) node.inert = hideTabs }}>
              {bottomNav}
            </div>
          </div>
        </div>
      </main>
      {reading === sim.activeSessionId && showReader && (
        <Suspense fallback={null}>
          <LazyReader key={sim.activeSessionId} store={store} copy={copy} sim={sim} controller={controller}
            composer={{ text: inputText, change: setInputText, submit, hasExtras: !!(pendingAttachments.length || quoteDraft) }}
            close={focus => {
              setReading(undefined)
              if (focus) requestAnimationFrame(() => composerTextareaRef.current?.focus())
            }} />
        </Suspense>
      )}
      {composerExpanded && (
        <div
          className="nv-edit-backdrop"
          onClick={() => setComposerExpanded(false)}
        >
          <div
            className="nv-edit-page nv-edit-page--half"
            role="dialog"
            aria-modal="true"
            aria-label={copy.composerExpandedTitle}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nv-edit-page-bar">
              <button
                type="button"
                className="nv-edit-page-action nv-edit-page-action--cancel"
                onClick={() => setComposerExpanded(false)}
              >
                {copy.composerExpandedDone}
              </button>
              <span className="nv-edit-page-title">{copy.composerExpandedTitle}</span>
              <div className="nv-edit-page-actions">
                <button
                  type="button"
                  className="nv-edit-page-action nv-edit-page-action--primary"
                  disabled={!inputText.trim() && pendingAttachments.length === 0}
                  onClick={() => {
                    setComposerExpanded(false)
                    submit()
                  }}
                >
                  {copy.previewSendLabel}
                </button>
              </div>
            </div>
            <textarea
              className="nv-edit-page-textarea"
              value={inputText}
              placeholder={copy.previewMockInputPlaceholder}
              autoFocus
              onChange={(e) => setInputText(e.target.value)}
              onPaste={handlePaste}
            />
          </div>
        </div>
      )}
    </div>
  )
}
