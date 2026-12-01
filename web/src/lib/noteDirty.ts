export interface NoteTexts {
  memo: string
  commute: string
  mineNote: string
}

export interface NoteDirty {
  memo: boolean
  commute: boolean
  mineNote: boolean
}

/**
 * 保存が成功したあとの dirty を決める。
 * 送った値と今の入力が同じ欄だけ未編集に戻す。保存の往復の間に書き足した欄は
 * dirty のまま残し、サーバ値での再 hydrate に上書きさせない（次の保存で送られる）。
 */
export function dirtyAfterNoteSave<D extends NoteDirty>(dirty: D, sent: NoteTexts, latest: NoteTexts): D {
  return {
    ...dirty,
    memo: dirty.memo && latest.memo !== sent.memo,
    commute: dirty.commute && latest.commute !== sent.commute,
    mineNote: dirty.mineNote && latest.mineNote !== sent.mineNote,
  }
}
