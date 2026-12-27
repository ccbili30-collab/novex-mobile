const zh = {
  cardInvalidFormat: '无法识别这份卡片，请检查文件格式或卡片内容。',
  sessionDraft: '草稿',
  storageWarning: '本机存储出现问题。对话或设置可能没保存，重开后可能仍用旧附言。请先保留重要内容，检查剩余空间后重试。',
  sessionDeleteFailed: '未能删除。故事、进度和草稿仍在，请稍后重试。',
  cardDeleteFailed: '无法保存更改，卡片仍在。请检查存储空间后重试。',
  chatImportStorageFailure: '未能保存导入的对话，检查剩余空间后可以重试。',
  cardImportStorageFailure: '未能保存这批卡片，检查剩余空间后可以重试。',
  importCardsSuccess: '已导入卡片',
  importBackupSuccess: '已从备份恢复数据',
  saveAppearanceFailed: '外观没有保存，仍使用原来的选择。请检查存储空间后重试。',
  saveProfileFailed: '个人资料没有保存。请检查存储空间后重试。',
  importPreferencesFailed: '外观或个人资料无法写入，未替换原来的故事和卡。请检查存储空间后重试。',
  importUnconfirmed: '手机暂时没有回应，无法确认恢复结果。已暂停保存，请重新打开应用核对。',
  importUndoFailed: '故事和卡未替换。部分设置未能恢复原值，请检查本机外观和个人资料。',
  importBackupWriteFailed: '恢复失败，原数据已保留。请检查存储空间。',
  importInvalidFile: '备份文件格式无效',
}

const en: typeof zh = {
  cardInvalidFormat: 'Unrecognized card. Check the file format and its contents.',
  sessionDraft: 'Draft',
  storageWarning: 'Local storage reported an error. Messages or settings may not be saved. A previous per-turn note may return on restart. Copy important text and check free space.',
  sessionDeleteFailed: 'Could not delete. Your stories, progress and drafts were kept. Please try again.',
  cardDeleteFailed: 'Unable to save changes. The card was kept. Check storage and retry.',
  chatImportStorageFailure: 'Chats not imported. Check available storage and try again.',
  cardImportStorageFailure: 'Cards not saved. Check available storage and try again.',
  importCardsSuccess: 'Cards imported',
  importBackupSuccess: 'Backup restored',
  saveAppearanceFailed: 'Appearance could not be saved. Your previous choice is still active. Check storage and retry.',
  saveProfileFailed: 'Profile could not be saved. Check storage and retry.',
  importPreferencesFailed: 'Could not save appearance or profile. Stories and cards were not replaced. Check storage and retry.',
  importUnconfirmed: 'Your phone did not confirm the restore. Saving is paused. Reopen the app to check your data.',
  importUndoFailed: 'Stories and cards were not replaced. Some previous settings could not be recovered. Check your appearance and profile.',
  importBackupWriteFailed: 'Restore failed. Your original data is intact. Check free storage.',
  importInvalidFile: 'Invalid backup file',
}

export const storageCopy = { zh, en }
