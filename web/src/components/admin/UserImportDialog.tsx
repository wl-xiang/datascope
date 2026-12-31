import { useRef, useState } from 'react'
import { api } from '../../lib/api'
import type { UserImportReport } from '../../lib/types'
import {
  Alert, Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  Spinner, Table, TBody, TD, TH, THead, TR,
} from '../ui'
import { toastSuccess } from '../toast'
import { Download, FileSpreadsheet, FileText, Upload, X } from 'lucide-react'

const MAX_FILE_BYTES = 2 * 1024 * 1024

export default function UserImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onImported: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [csvText, setCsvText] = useState('')
  const [preview, setPreview] = useState<UserImportReport | null>(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [importing, setImporting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteText, setPasteText] = useState('')

  function reset() {
    setFileName('')
    setCsvText('')
    setPreview(null)
    setError('')
    setChecking(false)
    setImporting(false)
    setDragging(false)
    setPasteOpen(false)
    setPasteText('')
  }

  function close() {
    reset()
    onOpenChange(false)
  }

  async function runPreview(text: string, label: string) {
    setCsvText(text)
    setFileName(label)
    setError('')
    setChecking(true)
    try {
      const rep = await api.previewUserImport(text)
      setPreview(rep)
    } catch (err: any) {
      setPreview(null)
      setError(err?.message || '上传校验失败，请检查文件格式')
    } finally {
      setChecking(false)
    }
  }

  function handleFile(file: File) {
    const lower = (file.name || '').toLowerCase()
    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      setPreview(null)
      setCsvText('')
      setFileName(file.name)
      setError('请上传 CSV 文件，不支持直接上传 Excel（.xlsx/.xls）文件。请先下载 CSV 模板，在 Excel 中填写后“另存为 CSV UTF-8（逗号分隔）”再上传。')
      return
    }
    if (file.size > MAX_FILE_BYTES) {
      setPreview(null)
      setError('文件大小超过 2 MB 上限，请拆分后分批导入')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : ''
      void runPreview(text, file.name)
    }
    reader.onerror = () => {
      setError('读取文件失败，请重试')
    }
    reader.readAsText(file, 'utf-8')
  }

  async function submitImport() {
    if (!csvText || !preview || preview.error_count > 0 || preview.valid_count === 0) return
    setImporting(true)
    setError('')
    try {
      const res = await api.importUsers(csvText)
      toastSuccess(`成功导入 ${res.count} 个用户`)
      onImported()
      close()
    } catch (err: any) {
      setError(err?.message || '批量导入失败')
      // 若预览后又有其他管理员新增了同名用户，用服务端最新校验结果刷新行错误
      if (err && err.details && Array.isArray(err.details.rows)) {
        setPreview(err.details as UserImportReport)
      }
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) close() }}>
      <DialogContent className="max-h-[92vh] !max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>批量导入用户</DialogTitle>
          <DialogDescription>下载 CSV 模板填写后上传，系统会逐行校验参数；全部行校验通过后才能一次性导入。</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <Alert variant="warning" data-testid="user-import-rules">
            <div className="flex items-start gap-2">
              <FileSpreadsheet className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <ul className="list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-amber-950/90 dark:text-amber-100">
                <li><b>用户名</b>：3–32 位字母、数字或下划线；不能与系统现有用户重复，也不能与文件内其他行重复。</li>
                <li><b>初始密码</b>：必填，至少 8 位且同时包含字母和数字；<b>角色</b>：可填“普通用户”或“管理员”（留空默认普通用户）；<b>显示名</b>留空时默认等于用户名。</li>
                <li>请以 <b>CSV UTF-8</b> 编码保存（Excel 可选“CSV UTF-8（逗号分隔）”），以 <code className="font-mono">#</code> 开头的行为注释会自动忽略；单次最多导入 <b>200</b> 人。</li>
                <li><b>整批原子导入</b>：只要有一行校验不通过就不会创建任何用户，修正后重新上传即可。</li>
              </ul>
            </div>
          </Alert>

          <div
            role="button"
            tabIndex={0}
            data-testid="user-import-dropzone"
            onClick={() => fileRef.current && fileRef.current.click()}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (fileRef.current) fileRef.current.click() } }}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
              if (f) handleFile(f)
            }}
            className={
              'flex cursor-pointer flex-col items-center justify-center rounded-[var(--r-dialog-card)] border-2 border-dashed px-4 py-6 text-center transition-colors ' +
              (dragging ? 'border-primary bg-primary/10' : 'border-input bg-card/40 hover:border-primary/60 hover:bg-card/70')
            }
          >
            <Upload className="mb-2 h-7 w-7 text-primary opacity-80" />
            <div className="text-sm font-medium">点击选择 CSV 文件，或将文件拖拽到这里</div>
            <div className="mt-1 text-xs text-muted-foreground">上传后立即自动校验参数 · 支持 UTF-8 CSV · 最大 2 MB</div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            data-testid="user-import-file"
            onChange={(e) => {
              const f = e.target.files && e.target.files[0]
              if (f) handleFile(f)
              e.target.value = ''
            }}
          />

          {error && <Alert variant="destructive" data-testid="user-import-error">{error}</Alert>}
          {checking && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground" data-testid="user-import-checking">
              <Spinner />正在上传并校验参数…
            </div>
          )}

          {preview && !checking && (
            <div className="flex flex-col gap-2.5" data-testid="user-import-preview">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--r-dialog-card)] border bg-card/50 px-3 py-2" data-testid="user-import-summary">
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span className="max-w-[220px] truncate font-medium text-foreground" title={fileName}>{fileName || 'CSV 内容'}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>共 <b>{preview.total}</b> 行</span>
                  <Badge variant="success">通过 {preview.valid_count}</Badge>
                  {preview.error_count > 0 && <Badge variant="destructive">未通过 {preview.error_count}</Badge>}
                </div>
              </div>

              {preview.error_count > 0 ? (
                <Alert variant="destructive" data-testid="user-import-invalid-tip">
                  以下有 {preview.error_count} 行未通过校验（红色标注具体原因）。请修改 CSV 后重新上传，全部行通过后才能确认导入。
                </Alert>
              ) : (
                <Alert variant="success" data-testid="user-import-valid-tip">
                  全部 {preview.valid_count} 行校验通过！点击右下角“确认导入”即可一次性创建这些用户。
                </Alert>
              )}

              <div className="max-h-[270px] overflow-auto rounded-[var(--r-dialog-card)] border">
                <Table>
                  <THead>
                    <TR className="hover:bg-transparent">
                      <TH className="w-16">行号</TH>
                      <TH>用户名</TH>
                      <TH>显示名</TH>
                      <TH>角色</TH>
                      <TH className="w-[36%]">校验结果</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {preview.rows.map((r) => (
                      <TR key={r.row_number} data-testid={`import-preview-row-${r.row_number}`} className={r.ok ? '' : 'bg-destructive/5'}>
                        <TD className="font-mono text-xs text-muted-foreground">{r.row_number}</TD>
                        <TD className="font-mono text-xs font-medium">{r.username || '—'}</TD>
                        <TD className="text-xs">{r.display_name || '—'}</TD>
                        <TD className="text-xs">{r.role === 'admin' ? '管理员' : r.role === 'user' ? '普通用户' : '—'}</TD>
                        <TD>
                          {r.ok ? (
                            <Badge variant="success">通过</Badge>
                          ) : (
                            <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive" data-testid={`import-preview-err-${r.row_number}`}>
                              {r.errors.map((m, idx) => <li key={idx}>{m}</li>)}
                            </ul>
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </div>
          )}

          <div>
            <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => setPasteOpen(!pasteOpen)} data-testid="user-import-toggle-paste">
              {pasteOpen ? '收起文本粘贴' : '没有 CSV 文件？也可以直接粘贴 CSV 文本'}
            </Button>
            {pasteOpen && (
              <div className="mt-2 flex flex-col gap-2">
                <textarea
                  className="flex min-h-[110px] w-full rounded-md border border-input bg-card/70 px-3 py-2 font-mono text-xs text-foreground shadow-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  placeholder={'用户名,显示名,初始密码,角色\nzhangsan,张三,Pass1234,普通用户'}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  data-testid="user-import-paste-textarea"
                />
                <div>
                  <Button type="button" variant="outline" size="sm" disabled={checking || !pasteText.trim()} onClick={() => runPreview(pasteText, '粘贴的 CSV 文本')} data-testid="user-import-paste-submit">
                    校验粘贴内容
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="mt-1 flex-wrap items-center">
          <a
            href="/api/admin/users/import-template"
            download="datascope_user_template.csv"
            data-testid="user-import-template-btn"
            className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-input bg-card/60 px-3.5 text-sm font-medium shadow-none transition-colors hover:bg-accent hover:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <Download className="h-4 w-4" />下载上传模板（CSV）
          </a>
          <div className="flex-1" />
          <Button type="button" variant="outline" onClick={close} disabled={importing} data-testid="user-import-cancel">
            {preview ? <X className="h-3.5 w-3.5" /> : null}取消
          </Button>
          <Button
            type="button"
            disabled={!preview || preview.error_count > 0 || preview.valid_count === 0 || checking || importing}
            onClick={submitImport}
            data-testid="user-import-submit"
          >
            {importing && <Spinner />}
            {importing ? '正在导入…' : preview ? `确认导入（${preview.valid_count} 人）` : '确认导入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
