import { Button, Progress, Radio, RadioGroup, Tag, Typography } from '@douyinfe/semi-ui'
import { css, cx } from '@linaria/core'
import { openUrl } from '@tauri-apps/plugin-opener'
import { relaunch } from '@tauri-apps/plugin-process'
import { useState } from 'react'

import { useT } from '@/i18n'
import { useCurrentModal } from '@/lib/multi-modal'
import { flex, flex_col, flex_1, gap_y_1, gap_y_2 } from '@/styles/Classes'
import type { UpdateChannel, UpdateOption } from '@/utils/AppUpdate'
import Logger from '@/utils/Logger'

import { Dialog } from './Dialog'
import DialogFormItem from './DialogFormItem'

const GITHUB_RELEASES_URL = 'https://github.com/holdxen/SVNexus/releases'

const notesStyle = css`
  overflow: auto;
  max-height: 280px;
  padding: 8px 12px;
  border-radius: 6px;
  background-color: var(--semi-color-fill-0);
  color: var(--semi-color-text-1);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
`

interface UpdateDialogProps {
  visible: boolean
  /** 已按展示优先级排好序（Flutter 版在前） */
  options: UpdateOption[]
  afterClose?: () => void
  onCancel?: () => void
}

export function AppUpdateDialog(props: UpdateDialogProps) {
  const t = useT()
  const [selectedChannel, setSelectedChannel] = useState<UpdateChannel>(
    props.options[0]?.channel ?? 'flutter',
  )
  const [installing, setInstalling] = useState(false)
  const [percent, setPercent] = useState(0)
  const [indeterminate, setIndeterminate] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selected =
    props.options.find((option) => option.channel === selectedChannel) ?? props.options[0]

  const startUpdate = async () => {
    if (installing || !selected) {
      return
    }
    setInstalling(true)
    setError(null)
    setPercent(0)
    setIndeterminate(false)
    let received = 0
    let total: number | undefined
    try {
      await selected.update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength
          setIndeterminate(!total)
        } else if (event.event === 'Progress') {
          received += event.data.chunkLength
          if (total) {
            setIndeterminate(false)
            setPercent(Math.min(100, Math.round((received / total) * 100)))
          }
        } else if (event.event === 'Finished') {
          setIndeterminate(false)
          setPercent(100)
        }
      })
      await relaunch()
    } catch (e) {
      Logger.warn('Update failed: ', e)
      setError(e instanceof Error ? e.message : String(e))
      setInstalling(false)
    }
  }

  const handleCancel = () => {
    if (installing) {
      return
    }
    props.onCancel?.()
  }

  if (!selected) {
    return null
  }

  return (
    <Dialog
      title={t('dialogs.update.available')}
      visible={props.visible}
      afterClose={props.afterClose}
      onCancel={handleCancel}
      closable={!installing}
      footer={
        <div className={cx(flex, gap_y_1)} style={{ margin: '10px 0 5px' }}>
          <div className={cx(flex_1)}></div>
          <Button
            type="tertiary"
            disabled={installing}
            onClick={handleCancel}
            style={{ marginRight: 8 }}
          >
            {t('common.cancel')}
          </Button>
          <Button type="primary" theme="solid" loading={installing} onClick={startUpdate}>
            {t('dialogs.update.updateNow')}
          </Button>
        </div>
      }
    >
      <div className={cx(flex, flex_col, gap_y_2)}>
        <RadioGroup
          type="button"
          value={selected.channel}
          disabled={installing}
          onChange={(e) => setSelectedChannel(e.target.value as UpdateChannel)}
        >
          {props.options.map((option) => (
            <Radio key={option.channel} value={option.channel}>
              {option.channel === 'flutter'
                ? t('dialogs.update.channelFlutter')
                : t('dialogs.update.channelTauri')}
              {` v${option.update.version}`}
              {option.channel === 'flutter' ? (
                <Tag color="green" size="small" style={{ marginLeft: 6 }}>
                  {t('dialogs.update.recommended')}
                </Tag>
              ) : null}
            </Radio>
          ))}
        </RadioGroup>
        <Typography.Text>
          {t('dialogs.update.description', {
            current: selected.update.currentVersion,
            version: selected.update.version,
          })}
        </Typography.Text>
        {selected.update.body ? <div className={notesStyle}>{selected.update.body}</div> : null}
        <a
          href={GITHUB_RELEASES_URL}
          onClick={(e) => {
            e.preventDefault()
            openUrl(GITHUB_RELEASES_URL)
          }}
          style={{ fontSize: 13, color: 'var(--semi-color-primary)' }}
        >
          {t('dialogs.update.releaseNotes')}
        </a>
        {installing ? (
          <DialogFormItem title={t('dialogs.update.downloadProgress')}>
            <div className={cx(flex, flex_col, gap_y_1, flex_1)}>
              <div>{indeterminate ? t('dialogs.update.downloading') : `${percent}%`}</div>
              <Progress
                indeterminate={indeterminate}
                percent={indeterminate ? 0 : percent}
                size="large"
              />
            </div>
          </DialogFormItem>
        ) : null}
        {error ? <Typography.Text type="danger">更新失败: {error}</Typography.Text> : null}
      </div>
    </Dialog>
  )
}

export function NiceAppUpdateDialog(props: { options: UpdateOption[] }) {
  const modal = useCurrentModal()

  return (
    <AppUpdateDialog
      visible={modal.visible}
      options={props.options}
      afterClose={modal.remove}
      onCancel={() => {
        modal.hide()
      }}
    />
  )
}
