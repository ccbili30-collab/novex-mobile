export const MAX_STAGE_BUNDLE_ZIP_BYTES: number
export const WARN_STAGE_BUNDLE_ZIP_BYTES: number
export const MAX_STAGE_BUNDLE_EXTRACTED_BYTES: number
export const MAX_STAGE_BUNDLE_FILE_COUNT: number
export const MAX_STAGE_BUNDLE_SINGLE_FILE_BYTES: number
export const MAX_CARD_ENTRY_BYTES: number
export const MAX_CARD_READ_BYTES: number
export const MAX_LEGACY_STAGE_HTML_BYTES: number
export const SAFE_BUNDLE_ID_RE: RegExp

type Row = Record<string, unknown>
type Module = { id: string; title: string; body: string; routing?: 'always' | 'triggered' | 'manual'; triggers?: string[] }
type Tool = { name: string; description: string; parameters: Row }
export function checkName(name: string): string
export function hasMultiFileStageEntries(entryNames: string[]): boolean
export function cardModules(value: unknown): Module[] | undefined
export function cardTags(value: unknown): string[] | undefined
export function cardTools(value: unknown): Tool[] | undefined
export function readArchiveModules(card: Row, contents: Row, entries: Map<string, string>, id: string): Module[]
export function readInitialState(raw: string): Row
export function readStageTools(raw: string): Tool[]
export function isCardTextEntry(name: string, multi: boolean): boolean
