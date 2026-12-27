import type { Locale } from './locales'

export interface MediaServicesCopy {
  mediaSection: string
  imgRowTitle: string
  ttsRowTitle: string
  notConfigured: string
  backBtn: string
  saveBtn: string
  addProviderBtn: string
  deleteProviderBtn: string
  setActiveBtn: string
  activeBadge: string
  providerNameLabel: string
  providerNamePlaceholder: string
  providerSection: string
  providerEmptyHint: string
  modelSection: string
  modelFetchBtn: string
  modelFetchingBtn: string
  modelInputPlaceholder: string
  ttsVoiceLabel: string
  ttsVoicePlaceholder: string
  msgSpeakLabel: string
  msgStopSpeakLabel: string
  quietSection: string
  quietEnableTitle: string
  quietEnableDesc: string
  quietStartLabel: string
  quietEndLabel: string
  sessionSection: string
  sessionWakeTitle: string
  sessionWakeDesc: string
  sessionFreqLabel: string
  freqRare: string
  freqNormal: string
  freqClingy: string
  freqCustom: string
  sessionMinLabel: string
  sessionMaxLabel: string
  sessionWakePromptLabel: string
  sessionWakePromptPlaceholder: string
  sessionWakeDefaultTrigger: string
  sessionWakeTestBtn: string
  sessionWakeTestDone: string
  importLoadingFmt: string
  importExtractingFmt: string
  importSuccessFmt: string
  importFailedFmt: string
}

const ZH: MediaServicesCopy = {
  mediaSection: '扩展能力模型',
  imgRowTitle: '生图模型',
  ttsRowTitle: '语音模型',
  notConfigured: '未配置',
  backBtn: '返回',
  saveBtn: '保存',
  addProviderBtn: '添加',
  deleteProviderBtn: '删除供应商',
  setActiveBtn: '设为当前启用',
  activeBadge: '当前启用',
  providerNameLabel: '名称',
  providerNamePlaceholder: '自定义供应商',
  providerSection: '供应商列表',
  providerEmptyHint: '点击右上角「添加」配置供应商',
  modelSection: '选择模型',
  modelFetchBtn: '获取模型',
  modelFetchingBtn: '获取中…',
  modelInputPlaceholder: '或手动输入模型 ID',
  ttsVoiceLabel: '音色 ID',
  ttsVoicePlaceholder: '可选，填服务商控制台音色 ID',
  msgSpeakLabel: '朗读消息',
  msgStopSpeakLabel: '停止朗读',
  quietSection: '免打扰时段',
  quietEnableTitle: '开启全局免打扰',
  quietEnableDesc: '保存偏好时段，当前版本不会自动唤醒或阻止手动试发。',
  quietStartLabel: '开始',
  quietEndLabel: '结束',
  sessionSection: '主动联系',
  sessionWakeTitle: '主动找我聊天',
  sessionWakeDesc: '可手动试发。联系节奏会保存，当前版本不会自动唤醒。',
  sessionFreqLabel: '联系节奏',
  freqRare: '偶尔',
  freqNormal: '适中',
  freqClingy: '频繁',
  freqCustom: '自定义',
  sessionMinLabel: '最短间隔',
  sessionMaxLabel: '最长间隔',
  sessionWakePromptLabel: '触发念头',
  sessionWakePromptPlaceholder: '留空使用默认：突然想起对方，结合近况发一条短消息',
  sessionWakeDefaultTrigger: '[系统主动唤醒] 你突然想起对方，结合最近的对话自然地主动发一条简短消息。',
  sessionWakeTestBtn: '试发一条',
  sessionWakeTestDone: '已触发 ✓',
  importLoadingFmt: '正在导入 {name}…',
  importExtractingFmt: '正在解压安装 {name}…',
  importSuccessFmt: '导入完成：{name}（共 {count} 张卡片）',
  importFailedFmt: '导入失败：{reason}',
}

const EN: MediaServicesCopy = {
  ...ZH,
  quietEnableDesc: 'Saves quiet hours. Automatic wake-ups are inactive. Manual tests are unaffected.',
  sessionWakeDesc: 'Send a test manually. Timing is saved but does not trigger automatic messages.',
  mediaSection: 'Media Models',
  imgRowTitle: 'Image Model',
  ttsRowTitle: 'Voice (TTS) Model',
  notConfigured: 'Off',
  backBtn: 'Back',
  saveBtn: 'Save',
  addProviderBtn: 'Add',
  deleteProviderBtn: 'Delete Provider',
  setActiveBtn: 'Set Active',
  activeBadge: 'Active',
  providerSection: 'Providers',
  modelSection: 'Model',
  modelFetchBtn: 'Fetch Models',
  modelFetchingBtn: 'Fetching…',
  ttsVoiceLabel: 'Voice ID',
  msgSpeakLabel: 'Read aloud',
  msgStopSpeakLabel: 'Stop audio',
  quietSection: 'Quiet Hours',
  sessionSection: 'Proactive Contact',
  sessionWakeTitle: 'Proactive Messages',
  importLoadingFmt: 'Importing {name}…',
  importExtractingFmt: 'Extracting {name}…',
  importSuccessFmt: 'Import complete: {name} ({count} card(s))',
  importFailedFmt: 'Import failed: {reason}',
}

export function getMediaServicesCopy(locale: Locale): MediaServicesCopy {
  return locale === 'en' ? EN : ZH
}
