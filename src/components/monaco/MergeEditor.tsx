import { css, cx } from '@linaria/core'
import type * as Monaco from 'monaco-editor'
import { useEffect, useImperativeHandle, useRef, type RefObject } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import * as uuid from 'uuid'

import {
  flex,
  flex_1,
  flex_col,
  min_h_0,
  min_w_0,
  relative,
  select_none,
  text_12px,
  whitespace_nowrap,
} from '@/styles/Classes'

import {
  activeBlockIndex,
  nextBlockIndex,
  parseConflictBlocks,
  previousBlockIndex,
  replaceAllBlocks,
  replaceBlock,
  type BlockReplacement,
  type ConflictBlock,
  type ConflictChoice,
} from './conflictModel'
import { setupMonaco } from './setup'

export interface MergeEditorState {
  conflicts: number
  /** 1 起始的当前冲突序号，0 表示没有定位到冲突 */
  activeConflict: number
  /** 当前冲突块是否带 ||||||| 段（diff3 风格），决定「采用 BASE」是否可用 */
  activeHasBase: boolean
}

export interface MergeEditorRef {
  next(): void
  previous(): void
  accept(choice: ConflictChoice): void
  acceptAll(choice: ConflictChoice): void
  getValue(): string
  focusResult(): void
}

export interface MergeEditorProps {
  base: string
  mine: string
  theirs: string
  result: string
  /** 只用于按扩展名推断语法高亮 */
  filePath: string
  theme: 'vs' | 'vs-dark'
  labels: { theirs: string; result: string; mine: string }
  className?: string
  /** 命令式接口。这里刻意不叫 ref：组件经 React.lazy 包装后 ref 语义不确定性太大 */
  editorApi?: RefObject<MergeEditorRef | null>
  onStateChange?: (state: MergeEditorState) => void
}

interface Actions {
  next: () => void
  previous: () => void
  accept: (choice: ConflictChoice) => void
  acceptAll: (choice: ConflictChoice) => void
}

const paneHeader = css`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 8px;
  font-size: 11px;
  letter-spacing: 0.4px;
  color: rgba(var(--semi-grey-7), 1);
  background: var(--semi-color-fill-0);
  border-bottom: 1px solid var(--semi-color-border);
  flex-shrink: 0;
`

const headerTheirs = css`
  border-left: 3px solid rgba(var(--semi-blue-5), 1);
`

const headerResult = css`
  border-left: 3px solid rgba(var(--semi-amber-5), 1);
  font-weight: 600;
`

const headerMine = css`
  border-left: 3px solid rgba(var(--semi-green-5), 1);
`

const pathHint = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
  color: rgba(var(--semi-grey-6), 1);
`

// Monaco 把装饰类名加在它自己生成的 .view-overlays / .margin 子节点上，
// 只能靠全局类名命中，所以这里用 linaria 类而不是内联样式。
const markerLine = css`
  font-weight: 600;
`

const mineMarker = css`
  background: rgba(var(--semi-green-1), 0.9) !important;
`

const mineContent = css`
  background: rgba(var(--semi-green-0), 0.5) !important;
`

const baseMarker = css`
  background: rgba(var(--semi-grey-1), 0.9) !important;
`

const baseContent = css`
  background: rgba(var(--semi-grey-0), 0.6) !important;
`

const theirsMarker = css`
  background: rgba(var(--semi-blue-1), 0.9) !important;
`

const theirsContent = css`
  background: rgba(var(--semi-blue-0), 0.5) !important;
`

const conflictBar = css`
  border-left: 3px solid rgba(var(--semi-amber-5), 1) !important;
`

const activeBar = css`
  border-left: 3px solid var(--semi-color-primary) !important;
`

const activeOutline = css`
  outline: 1px solid var(--semi-color-primary);
  outline-offset: -1px;
`

const diffOptions: Monaco.editor.IStandaloneDiffEditorConstructionOptions = {
  renderSideBySide: false,
  readOnly: true,
  originalEditable: false,
  ignoreTrimWhitespace: false,
  automaticLayout: true,
  renderOverviewRuler: false,
  diffWordWrap: 'off',
  folding: false,
  glyphMargin: false,
  scrollBeyondLastLine: false,
  minimap: { enabled: false },
  hideUnchangedRegions: {
    enabled: true,
    contextLineCount: 3,
    minimumLineCount: 3,
    revealLineCount: 10,
  },
}

const resultOptions: Monaco.editor.IStandaloneEditorConstructionOptions = {
  readOnly: false,
  automaticLayout: true,
  glyphMargin: true,
  folding: true,
  scrollBeyondLastLine: false,
  renderLineHighlight: 'all',
  minimap: { enabled: false },
  wordWrap: 'off',
}

/**
 * 把一段连续行换成新的行内容。
 *
 * 块尾就是文件最后一行时不能补 EOL，否则会给没有结尾换行的文件凭空加一行；
 * 采纳的一方为空时要连上一行的换行一起吃掉，否则留下空行。
 */
function toEdit(
  monaco: typeof Monaco,
  model: Monaco.editor.ITextModel,
  replacement: BlockReplacement,
): Monaco.editor.IIdentifiedSingleEditOperation {
  const eol = model.getEOL()
  const lastLine = model.getLineCount()
  const startLine = replacement.startLine + 1
  const endLine = replacement.endLine + 1
  const text = replacement.lines.length > 0 ? replacement.lines.join(eol) : null

  if (endLine < lastLine) {
    return {
      range: new monaco.Range(startLine, 1, endLine + 1, 1),
      text: text === null ? null : `${text}${eol}`,
    }
  }

  if (text === null) {
    const fromLine = startLine > 1 ? startLine - 1 : startLine
    const fromColumn = startLine > 1 ? model.getLineMaxColumn(fromLine) : 1
    return {
      range: new monaco.Range(fromLine, fromColumn, endLine, model.getLineMaxColumn(endLine)),
      text: null,
    }
  }

  return {
    range: new monaco.Range(startLine, 1, endLine, model.getLineMaxColumn(endLine)),
    text,
  }
}

export function MergeEditor(props: MergeEditorProps) {
  const theirsPaneRef = useRef<HTMLDivElement | null>(null)
  const resultPaneRef = useRef<HTMLDivElement | null>(null)
  const minePaneRef = useRef<HTMLDivElement | null>(null)

  const monacoRef = useRef<typeof Monaco | null>(null)
  const resultEditorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const resultModelRef = useRef<Monaco.editor.ITextModel | null>(null)
  const actionsRef = useRef<Actions | null>(null)

  const blocksRef = useRef<ConflictBlock[]>([])
  const activeIndexRef = useRef(-1)
  const stateRef = useRef<MergeEditorState>({
    conflicts: 0,
    activeConflict: 0,
    activeHasBase: false,
  })

  const onStateChangeRef = useRef(props.onStateChange)
  onStateChangeRef.current = props.onStateChange

  useEffect(() => {
    let disposed = false
    const subscriptions: { dispose(): void }[] = []
    const widgets: { dispose(): void }[] = []
    const models: Monaco.editor.ITextModel[] = []

    void setupMonaco().then((monaco) => {
      if (disposed) {
        return
      }
      const theirsContainer = theirsPaneRef.current
      const resultContainer = resultPaneRef.current
      const mineContainer = minePaneRef.current
      if (theirsContainer === null || resultContainer === null || mineContainer === null) {
        return
      }

      monacoRef.current = monaco
      monaco.editor.setTheme(props.theme)

      const fileName = props.filePath.split(/[\\/]/).pop() ?? 'file'
      // URI 只为按扩展名推断语言；随机段避免同一文件重开时模型 URI 撞车
      const namespace = uuid.v4()
      const createModel = (pane: string, value: string) => {
        const model = monaco.editor.createModel(
          value,
          undefined,
          monaco.Uri.from({ scheme: 'inmemory', path: `/merge/${namespace}/${pane}/${fileName}` }),
        )
        const crlf = value.indexOf('\r\n')
        const lf = value.indexOf('\n')
        if (crlf >= 0 && (lf < 0 || crlf < lf)) {
          model.setEOL(monaco.editor.EndOfLineSequence.CRLF)
        }
        models.push(model)
        return model
      }

      const createSide = (
        container: HTMLElement,
        original: Monaco.editor.ITextModel,
        modified: Monaco.editor.ITextModel,
      ) => {
        const editor = monaco.editor.createDiffEditor(container, diffOptions)
        editor.setModel({ original, modified })
        widgets.push(editor)
      }

      createSide(
        theirsContainer,
        createModel('base-left', props.base),
        createModel('theirs', props.theirs),
      )
      createSide(
        mineContainer,
        createModel('base-right', props.base),
        createModel('mine', props.mine),
      )

      const resultModel = createModel('result', props.result)
      const resultEditor = monaco.editor.create(resultContainer, {
        ...resultOptions,
        model: resultModel,
      })
      widgets.push(resultEditor)
      resultEditorRef.current = resultEditor
      resultModelRef.current = resultModel

      const decorations = resultEditor.createDecorationsCollection([])

      const decorate = () => {
        const items: Monaco.editor.IModelDeltaDecoration[] = []

        const span = (from: number, to: number, className: string, margin?: string) => {
          if (to < from) {
            return
          }
          const last = Math.min(to, resultModel.getLineCount() - 1)
          items.push({
            range: new monaco.Range(from + 1, 1, last + 1, resultModel.getLineMaxColumn(last + 1)),
            options: { isWholeLine: true, className, marginClassName: margin },
          })
        }

        blocksRef.current.forEach((block, index) => {
          const active = index === activeIndexRef.current
          const bar = active ? activeBar : conflictBar

          span(block.startLine, block.startLine, cx(markerLine, mineMarker), bar)
          span(block.startLine + 1, (block.baseLine ?? block.separatorLine) - 1, mineContent, bar)
          if (block.baseLine !== null) {
            span(block.baseLine, block.baseLine, cx(markerLine, baseMarker), bar)
            span(block.baseLine + 1, block.separatorLine - 1, baseContent, bar)
          }
          span(block.separatorLine, block.separatorLine, cx(markerLine, baseMarker), bar)
          span(block.separatorLine + 1, block.endLine - 1, theirsContent, bar)
          span(block.endLine, block.endLine, cx(markerLine, theirsMarker), bar)
          if (active) {
            span(block.startLine, block.endLine, activeOutline)
          }
        })

        decorations.set(items)
      }

      let notified = false
      const notify = () => {
        const blocks = blocksRef.current
        const active = blocks[activeIndexRef.current]
        const next: MergeEditorState = {
          conflicts: blocks.length,
          activeConflict: activeIndexRef.current < 0 ? 0 : activeIndexRef.current + 1,
          activeHasBase: active !== undefined && active.baseLine !== null,
        }
        const previous = stateRef.current
        // 首次快照无条件发出：宿主靠它确认编辑器已经接管内容（0 冲突时值本身没有变化）
        if (
          !notified ||
          previous.conflicts !== next.conflicts ||
          previous.activeConflict !== next.activeConflict ||
          previous.activeHasBase !== next.activeHasBase
        ) {
          notified = true
          stateRef.current = next
          onStateChangeRef.current?.(next)
        }
      }

      const trackCursor = () => {
        const cursor = resultEditor.getPosition()
        if (cursor === null) {
          activeIndexRef.current = blocksRef.current.length > 0 ? 0 : -1
          return
        }
        activeIndexRef.current = activeBlockIndex(blocksRef.current, cursor.lineNumber - 1).index
      }

      const scan = () => {
        blocksRef.current = parseConflictBlocks(resultModel.getLinesContent())
        trackCursor()
        decorate()
        notify()
      }

      const goTo = (index: number) => {
        const blocks = blocksRef.current
        if (blocks.length === 0) {
          return
        }
        const wrapped = ((index % blocks.length) + blocks.length) % blocks.length
        const block = blocks[wrapped]
        resultEditor.revealLineInCenter(block.startLine + 1)
        resultEditor.setPosition({ lineNumber: block.startLine + 1, column: 1 })
        resultEditor.focus()
        trackCursor()
        decorate()
        notify()
      }

      const apply = (replacements: BlockReplacement[]) => {
        if (replacements.length === 0) {
          return
        }
        resultEditor.executeEdits(
          'merge',
          replacements.map((replacement) => toEdit(monaco, resultModel, replacement)),
          () => null,
        )
        resultEditor.focus()
      }

      const accept = (choice: ConflictChoice) => {
        const block = blocksRef.current[activeIndexRef.current]
        if (block === undefined) {
          return
        }
        apply([replaceBlock(resultModel.getLinesContent(), block, choice)])
      }

      const acceptAll = (choice: ConflictChoice) => {
        apply(replaceAllBlocks(resultModel.getLinesContent(), blocksRef.current, choice))
      }

      const cursorLine = () => {
        const position = resultEditor.getPosition()
        return position === null ? -1 : position.lineNumber - 1
      }

      const goNext = () => {
        const index = nextBlockIndex(blocksRef.current, cursorLine())
        if (index >= 0) {
          goTo(index)
        }
      }

      const goPrevious = () => {
        const index = previousBlockIndex(blocksRef.current, cursorLine())
        if (index >= 0) {
          goTo(index)
        }
      }

      actionsRef.current = {
        next: goNext,
        previous: goPrevious,
        accept,
        acceptAll,
      }

      const acceptKey = (key: Monaco.KeyCode) => monaco.KeyMod.Alt | monaco.KeyMod.CtrlCmd | key

      subscriptions.push(
        resultEditor.addAction({
          id: 'svnexus.merge.nextConflict',
          label: 'Jump to next conflict',
          keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.DownArrow],
          run: () => goNext(),
        }),
        resultEditor.addAction({
          id: 'svnexus.merge.previousConflict',
          label: 'Jump to previous conflict',
          keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.UpArrow],
          run: () => goPrevious(),
        }),
        resultEditor.addAction({
          id: 'svnexus.merge.acceptMine',
          label: 'Accept my version',
          keybindings: [acceptKey(monaco.KeyCode.Digit1)],
          run: () => accept('mine'),
        }),
        resultEditor.addAction({
          id: 'svnexus.merge.acceptTheirs',
          label: 'Accept incoming version',
          keybindings: [acceptKey(monaco.KeyCode.Digit2)],
          run: () => accept('theirs'),
        }),
        resultEditor.addAction({
          id: 'svnexus.merge.acceptBoth',
          label: 'Accept both versions',
          keybindings: [acceptKey(monaco.KeyCode.Digit3)],
          run: () => accept('both'),
        }),
        resultModel.onDidChangeContent(() => scan()),
        resultEditor.onDidChangeCursorPosition(() => {
          trackCursor()
          decorate()
          notify()
        }),
      )

      scan()
    })

    return () => {
      disposed = true
      for (const item of subscriptions) item.dispose()
      // 必须先销毁 widget 再销毁 model：反过来会触发 Monaco 的
      // "TextModel got disposed before DiffEditorWidget model got reset"
      for (const widget of widgets) widget.dispose()
      for (const model of models) model.dispose()
      monacoRef.current = null
      resultEditorRef.current = null
      resultModelRef.current = null
      actionsRef.current = null
      blocksRef.current = []
      activeIndexRef.current = -1
    }
  }, [])

  useEffect(() => {
    monacoRef.current?.editor.setTheme(props.theme)
  }, [props.theme])

  useImperativeHandle(
    props.editorApi,
    () => ({
      next: () => actionsRef.current?.next(),
      previous: () => actionsRef.current?.previous(),
      accept: (choice) => actionsRef.current?.accept(choice),
      acceptAll: (choice) => actionsRef.current?.acceptAll(choice),
      getValue: () => resultModelRef.current?.getValue() ?? '',
      focusResult: () => resultEditorRef.current?.focus(),
    }),
    [],
  )

  const fileName = props.filePath.split(/[\\/]/).pop() ?? props.filePath

  return (
    <div className={cx(flex, flex_col, min_h_0, min_w_0, props.className)}>
      <Group orientation="horizontal" className={cx(flex_1, min_h_0, min_w_0)}>
        <Panel className={cx(flex, flex_col, min_h_0, min_w_0, relative)} defaultSize={'30%'}>
          <div className={cx(paneHeader, headerTheirs, select_none, whitespace_nowrap)}>
            <span>{props.labels.theirs}</span>
            <span className={cx(pathHint, text_12px)}>{fileName}</span>
          </div>
          <div ref={theirsPaneRef} className={cx(flex_1, min_h_0, min_w_0, relative)}></div>
        </Panel>
        <Separator style={{ width: 5 }}></Separator>
        <Panel className={cx(flex, flex_col, min_h_0, min_w_0, relative)} defaultSize={'40%'}>
          <div className={cx(paneHeader, headerResult, select_none, whitespace_nowrap)}>
            <span>{props.labels.result}</span>
          </div>
          <div ref={resultPaneRef} className={cx(flex_1, min_h_0, min_w_0, relative)}></div>
        </Panel>
        <Separator style={{ width: 5 }}></Separator>
        <Panel className={cx(flex, flex_col, min_h_0, min_w_0, relative)} defaultSize={'30%'}>
          <div className={cx(paneHeader, headerMine, select_none, whitespace_nowrap)}>
            <span>{props.labels.mine}</span>
          </div>
          <div ref={minePaneRef} className={cx(flex_1, min_h_0, min_w_0, relative)}></div>
        </Panel>
      </Group>
    </div>
  )
}
