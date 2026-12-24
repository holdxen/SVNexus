import { IconChevronLeft, IconChevronRight } from '@douyinfe/semi-icons'
import { Button, Toast, Typography } from '@douyinfe/semi-ui'
import { css, cx } from '@linaria/core'
import { readFile, writeFile } from '@tauri-apps/plugin-fs'
import { useMemoizedFn } from 'ahooks'
import { useEffect, useRef, useState } from 'react'

import { WorkingCopyConflictDescription } from '@/bindings/WorkingCopyConflictDescription'
import LoadingLayer from '@/components/LoadingLayer'
import { LazyMergeEditor } from '@/components/monaco/LazyEditors'
import type { MergeEditorRef, MergeEditorState } from '@/components/monaco/MergeEditor'
import { useT } from '@/i18n'
import { useCurrentModal } from '@/lib/multi-modal'
import {
  flex,
  flex_1,
  flex_col,
  flex_wrap,
  gap_x_1,
  gap_x_2,
  gap_y_1,
  gap_y_2,
  items_center,
  min_h_0,
  min_w_0,
  text_12px,
} from '@/styles/Classes'
import errorHumanString from '@/utils/Error'

import { Dialog } from './Dialog'

export interface MergeConflictDialogProps {
  description: WorkingCopyConflictDescription
  visible: boolean
  afterClose?: () => void
  /** 参数是已经写好的合并结果文件路径 */
  onResolve?: (mergedFile: string) => void
  onCancel?: () => void
}

interface LoadedTexts {
  base: string
  mine: string
  theirs: string
  result: string
  /** 编辑器内容写回去的路径 */
  mergedFile: string
  /** 原文件带 BOM 时写回要补上 */
  bom: boolean
}

type Load = { data: LoadedTexts } | { error: string } | 'loading'

const noState: MergeEditorState = { conflicts: 0, activeConflict: 0, activeHasBase: false }

const emptyText = Promise.resolve({ text: '', bom: false })

const pathRow = css`
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace;
  font-size: 11px;
  color: rgba(var(--semi-grey-6), 1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`

const toolbar = css`
  border-top: 1px solid var(--semi-color-border);
  padding-top: 8px;
`

/** TextDecoder 会把 BOM 当字节吞掉，所以先自己记一笔，写回时再补 */
async function readTextFile(path: string): Promise<{ text: string; bom: boolean }> {
  const bytes = await readFile(path)
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bom }
}

export default function MergeConflictDialog(props: MergeConflictDialogProps) {
  const t = useT()
  const description = props.description
  const [load, setLoad] = useState<Load>('loading')
  const [state, setState] = useState<MergeEditorState>(noState)
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const editorRef = useRef<MergeEditorRef | null>(null)

  const loadFiles = useMemoizedFn(async () => {
    // 可写的产物只有 .mine：libsvn 安装合并结果后会把它连同其余产物一起删掉，
    // 复用它就不必在工作副本里留下需要自己清理的临时文件
    const mergedFile = description.myAbsolutePath
    if (mergedFile === null || mergedFile === undefined) {
      setLoad({ error: t('mergeEditor.loadFailed') })
      return
    }
    setLoad('loading')
    setReady(false)
    try {
      const [base, mine, theirs, result] = await Promise.all([
        description.baseAbsolutePath ? readTextFile(description.baseAbsolutePath) : emptyText,
        readTextFile(mergedFile),
        description.theirAbsolutePath ? readTextFile(description.theirAbsolutePath) : emptyText,
        readTextFile(description.mergedFile ?? description.localAbsolutePath),
      ])
      setLoad({
        data: {
          base: base.text,
          mine: mine.text,
          theirs: theirs.text,
          result: result.text,
          mergedFile,
          bom: result.bom,
        },
      })
    } catch (error) {
      setLoad({
        error:
          error instanceof TypeError
            ? t('mergeEditor.notUtf8')
            : `${t('mergeEditor.loadFailed')}: ${errorHumanString(error)}`,
      })
    }
  })

  useEffect(() => {
    if (!props.visible) {
      return
    }
    void loadFiles()
  }, [props.visible])

  const data = load !== 'loading' && 'data' in load ? load.data : undefined
  const errorMessage = load !== 'loading' && 'error' in load ? load.error : undefined

  const save = async () => {
    const editor = editorRef.current
    if (data === undefined || editor === null || state.conflicts > 0) {
      return
    }
    setSaving(true)
    try {
      await writeFile(
        data.mergedFile,
        new TextEncoder().encode((data.bom ? '\uFEFF' : '') + editor.getValue()),
      )
      props.onResolve?.(data.mergedFile)
    } catch (error) {
      Toast.error({ content: `${t('mergeEditor.writeFailed')}: ${errorHumanString(error)}` })
    } finally {
      setSaving(false)
    }
  }

  const footer = (
    <div className={cx(flex, flex_col, gap_y_2)}>
      <div className={cx(flex, flex_col, gap_y_1, toolbar)}>
        <div className={pathRow} title={description.localAbsolutePath}>
          {description.localAbsolutePath}
        </div>
        <div className={cx(flex, items_center, gap_x_2, flex_wrap)}>
          <Typography.Text className={cx(text_12px)}>
            {state.conflicts === 0
              ? t('mergeEditor.conflicts.none')
              : `${t('mergeEditor.position', {
                  index: state.activeConflict,
                  total: state.conflicts,
                })} · ${t('mergeEditor.conflicts.count', { count: state.conflicts })}`}
          </Typography.Text>
          <div className={cx(flex, items_center, gap_x_1)}>
            <Button
              size="small"
              type="tertiary"
              icon={<IconChevronLeft />}
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.previous()}
            >
              {t('mergeEditor.previous')}
            </Button>
            <Button
              size="small"
              type="tertiary"
              icon={<IconChevronRight />}
              iconPosition="right"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.next()}
            >
              {t('mergeEditor.next')}
            </Button>
          </div>
          <div className={cx(flex, items_center, gap_x_1)}>
            <Button
              size="small"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.accept('mine')}
            >
              {t('mergeEditor.accept.mine')}
            </Button>
            <Button
              size="small"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.accept('theirs')}
            >
              {t('mergeEditor.accept.theirs')}
            </Button>
            <Button
              size="small"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.accept('both')}
            >
              {t('mergeEditor.accept.both')}
            </Button>
            <Button
              size="small"
              type="tertiary"
              disabled={state.activeConflict === 0 || !state.activeHasBase}
              onClick={() => editorRef.current?.accept('base')}
            >
              {t('mergeEditor.accept.base')}
            </Button>
          </div>
          <div className={cx(flex, items_center, gap_x_1)}>
            <Button
              size="small"
              theme="borderless"
              type="primary"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.acceptAll('mine')}
            >
              {t('mergeEditor.acceptAll.mine')}
            </Button>
            <Button
              size="small"
              theme="borderless"
              type="primary"
              disabled={state.conflicts === 0}
              onClick={() => editorRef.current?.acceptAll('theirs')}
            >
              {t('mergeEditor.acceptAll.theirs')}
            </Button>
          </div>
        </div>
        {state.activeConflict > 0 && !state.activeHasBase && (
          <Typography.Text className={cx(text_12px)} type="tertiary">
            {t('mergeEditor.accept.baseMissing')}
          </Typography.Text>
        )}
      </div>
      <div className={cx(flex, gap_x_1)}>
        <div className={cx(flex_1)}></div>
        {state.conflicts > 0 && (
          <Typography.Text className={cx(text_12px)} type="warning">
            {t('mergeEditor.saveBlocked', { count: state.conflicts })}
          </Typography.Text>
        )}
        <Button type="tertiary" disabled={saving} onClick={() => props.onCancel?.()}>
          {t('common.cancel')}
        </Button>
        <Button
          type="primary"
          theme="solid"
          loading={saving}
          disabled={!ready || data === undefined || state.conflicts > 0}
          onClick={() => void save()}
        >
          {t('mergeEditor.save')}
        </Button>
      </div>
    </div>
  )

  return (
    <Dialog
      title={t('mergeEditor.title')}
      fullScreen
      visible={props.visible}
      afterClose={props.afterClose}
      onCancel={() => props.onCancel?.()}
      closeOnEsc={!saving}
      maskClosable={false}
      footer={footer}
      contentClassName={cx(flex, flex_col, min_h_0, min_w_0)}
    >
      <LoadingLayer
        state={load === 'loading' ? 'loading' : errorMessage !== undefined ? 'error' : 'none'}
        errorMessage={errorMessage}
        retry={loadFiles}
        className={cx(flex_1, min_h_0, min_w_0)}
      >
        {data !== undefined && props.visible && (
          <LazyMergeEditor
            editorApi={editorRef}
            className={cx(flex_1, min_h_0, min_w_0)}
            base={data.base}
            mine={data.mine}
            theirs={data.theirs}
            result={data.result}
            filePath={description.localAbsolutePath}
            labels={{
              theirs: t('mergeEditor.pane.theirs'),
              result: t('mergeEditor.pane.result'),
              mine: t('mergeEditor.pane.mine'),
            }}
            onStateChange={(next) => {
              setState(next)
              setReady(true)
            }}
          />
        )}
      </LoadingLayer>
    </Dialog>
  )
}

export function NiceMergeConflictDialog(props: { description: WorkingCopyConflictDescription }) {
  const modal = useCurrentModal()

  return (
    <MergeConflictDialog
      description={props.description}
      visible={modal.visible}
      afterClose={modal.remove}
      onResolve={(mergedFile) => {
        modal.resolve(mergedFile)
        modal.hide()
      }}
      onCancel={() => {
        modal.resolve(null)
        modal.hide()
      }}
    />
  )
}
