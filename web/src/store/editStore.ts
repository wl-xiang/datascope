import { create } from 'zustand'

export interface RowEdit {
  rowIndex: number
  pk: Record<string, any>
  original: Record<string, any>
  changes: Record<string, any>
  error?: string
}

export interface RowDelete {
  rowIndex: number
  pk: Record<string, any>
  label: string
  error?: string
}

interface EditState {
  tableKey: string
  edits: Record<number, RowEdit>
  deletes: Record<number, RowDelete>
  resetForTable: (tableKey: string) => void
  setCell: (rowIndex: number, pk: Record<string, any>, column: string, originalValue: any, newValue: any) => void
  undoCell: (rowIndex: number, column: string) => void
  addDelete: (rowIndex: number, pk: Record<string, any>, label: string) => void
  undoDelete: (rowIndex: number) => void
  clearAll: () => void
  markErrors: (edits?: Record<number, string>, deletes?: Record<number, string>) => void
  pendingCount: () => number
}

export const useEditStore = create<EditState>((set, get) => ({
  tableKey: '',
  edits: {},
  deletes: {},
  resetForTable: (tableKey) => set({ tableKey, edits: {}, deletes: {} }),
  setCell: (rowIndex, pk, column, originalValue, newValue) =>
    set((state) => {
      const existing = state.edits[rowIndex] || { rowIndex, pk, original: {}, changes: {} }
      const original = { ...existing.original }
      const changes = { ...existing.changes }
      if (!(column in original)) original[column] = originalValue
      changes[column] = newValue
      delete existing.error
      return { edits: { ...state.edits, [rowIndex]: { ...existing, pk, original, changes } } }
    }),
  undoCell: (rowIndex, column) =>
    set((state) => {
      const existing = state.edits[rowIndex]
      if (!existing) return state
      const changes = { ...existing.changes }
      const original = { ...existing.original }
      delete changes[column]
      delete original[column]
      const edits = { ...state.edits }
      if (Object.keys(changes).length === 0) delete edits[rowIndex]
      else edits[rowIndex] = { ...existing, changes, original }
      return { edits }
    }),
  addDelete: (rowIndex, pk, label) =>
    set((state) => ({ deletes: { ...state.deletes, [rowIndex]: { rowIndex, pk, label } } })),
  undoDelete: (rowIndex) =>
    set((state) => {
      const deletes = { ...state.deletes }
      delete deletes[rowIndex]
      return { deletes }
    }),
  clearAll: () => set({ edits: {}, deletes: {} }),
  markErrors: (editErrs, deleteErrs) =>
    set((state) => {
      const edits = { ...state.edits }
      if (editErrs) {
        Object.keys(editErrs).forEach((k) => {
          const idx = Number(k)
          if (edits[idx]) edits[idx] = { ...edits[idx], error: editErrs[idx] }
        })
      }
      const deletes = { ...state.deletes }
      if (deleteErrs) {
        Object.keys(deleteErrs).forEach((k) => {
          const idx = Number(k)
          if (deletes[idx]) deletes[idx] = { ...deletes[idx], error: deleteErrs[idx] }
        })
      }
      return { edits, deletes }
    }),
  pendingCount: () => {
    const state = get()
    let n = 0
    Object.keys(state.edits).forEach((k) => {
      n += Object.keys(state.edits[Number(k)].changes).length
    })
    n += Object.keys(state.deletes).length
    return n
  },
}))
