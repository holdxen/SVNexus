import { invoke } from '@tauri-apps/api/core'
import { Update } from '@tauri-apps/plugin-updater'

import Logger from '@/utils/Logger'

export type UpdateChannel = 'flutter' | 'tauri'

export interface UpdateOption {
  channel: UpdateChannel
  update: Update
}

export interface UpdateFeedError {
  channel: UpdateChannel
  message: string
}

export interface UpdateCheckResult {
  options: UpdateOption[]
  errors: UpdateFeedError[]
  /** 成功拿到清单（无论是否有新版本）的更新源数量 */
  succeeded: number
}

interface UpdateMetadata {
  rid: number
  currentVersion: string
  version: string
  date?: string
  body?: string
  rawJson: Record<string, unknown>
}

const RELEASE_ROOT = 'https://github.com/holdxen/SVNexus/releases/latest/download'

// 数组顺序就是界面的展示优先级：Flutter 版排在最前。
const UPDATE_FEEDS: { channel: UpdateChannel; url: string }[] = [
  { channel: 'flutter', url: `${RELEASE_ROOT}/latest.flutter.json` },
  { channel: 'tauri', url: `${RELEASE_ROOT}/latest.json` },
]

/**
 * 同时检查 Flutter 版和 Tauri 版的更新清单。两个请求相互独立，一个清单
 * 404 或格式错误不会影响另一个清单里的可用更新。
 */
export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const settled = await Promise.allSettled(
    UPDATE_FEEDS.map(async (feed) => {
      const metadata = await invoke<UpdateMetadata | null>('check_update_feed', { url: feed.url })
      return metadata ? { channel: feed.channel, update: new Update(metadata) } : null
    }),
  )

  const options: UpdateOption[] = []
  const errors: UpdateFeedError[] = []
  let succeeded = 0

  settled.forEach((result, index) => {
    const feed = UPDATE_FEEDS[index]
    if (result.status === 'fulfilled') {
      succeeded += 1
      if (result.value) {
        options.push(result.value)
      }
    } else {
      Logger.info(`Update check failed (${feed.channel}): `, result.reason)
      errors.push({
        channel: feed.channel,
        message: result.reason instanceof Error ? result.reason.message : String(result.reason),
      })
    }
  })

  return { options, errors, succeeded }
}
