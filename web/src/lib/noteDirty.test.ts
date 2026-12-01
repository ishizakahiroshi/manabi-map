import { describe, expect, it } from 'vitest'
import { dirtyAfterNoteSave } from './noteDirty'

describe('dirtyAfterNoteSave', () => {
  it('clears the edited fields whose current text is the text that was saved', () => {
    const dirty = { memo: true, commute: true, mineNote: true, depts: false }
    const sent = { memo: '合成メモ', commute: '合成通学', mineNote: '合成数値メモ' }
    expect(dirtyAfterNoteSave(dirty, sent, { ...sent })).toEqual({ memo: false, commute: false, mineNote: false, depts: false })
  })

  it('keeps a field dirty when the user typed more while the save was in flight', () => {
    const dirty = { memo: true, commute: true, mineNote: false, depts: false }
    const sent = { memo: '合成メモ', commute: '合成通学', mineNote: '' }
    const latest = { memo: '合成メモ追記', commute: '合成通学', mineNote: '' }
    expect(dirtyAfterNoteSave(dirty, sent, latest)).toEqual({ memo: true, commute: false, mineNote: false, depts: false })
  })

  it('never marks an untouched field dirty and leaves the department flag alone', () => {
    const dirty = { memo: false, commute: false, mineNote: false, depts: true }
    const sent = { memo: '', commute: '', mineNote: '' }
    const latest = { memo: '別の値', commute: '別の値', mineNote: '別の値' }
    expect(dirtyAfterNoteSave(dirty, sent, latest)).toEqual({ memo: false, commute: false, mineNote: false, depts: true })
  })
})
