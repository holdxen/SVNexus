/**
 * SVN/git 冲突标记的解析与替换。
 *
 * 只处理行首恰好是 7 个标记字符（后面可跟一个空白加标签）的行：
 * libsvn 写出的块是 `<<<<<<< target` / `||||||| left` / `=======` / `>>>>>>> right`
 * （见 libsvn_diff/diff_file.c 的 output_conflict），
 * `|||||||` 段只在 diff3 风格里出现，两路合并时缺失。
 */

export type ConflictChoice = 'mine' | 'base' | 'theirs' | 'both'

export interface ConflictBlock {
  /** 0 起始行号，`<<<<<<<` 所在行 */
  startLine: number
  /** 0 起始行号，`|||||||` 所在行；两路风格时为 null */
  baseLine: number | null
  /** 0 起始行号，`=======` 所在行 */
  separatorLine: number
  /** 0 起始行号，`>>>>>>>` 所在行 */
  endLine: number
}

export interface BlockReplacement {
  /** 被替换的闭区间行号（0 起始） */
  startLine: number
  endLine: number
  /** 替换后的行；空数组表示整块删除 */
  lines: string[]
}

const MINE_MARKER = '<<<<<<<'
const BASE_MARKER = '|||||||'
const SEPARATOR_MARKER = '======='
const THEIRS_MARKER = '>>>>>>>'

function isMarkerLine(line: string, marker: string): boolean {
  if (!line.startsWith(marker)) {
    return false
  }
  const rest = line.charAt(marker.length)
  return rest === '' || rest === ' ' || rest === '\t'
}

export function parseConflictBlocks(lines: readonly string[]): ConflictBlock[] {
  const blocks: ConflictBlock[] = []

  let startLine = -1
  let baseLine: number | null = null
  let separatorLine = -1
  let state: 'none' | 'mine' | 'base' | 'theirs' = 'none'

  const reset = () => {
    state = 'none'
    startLine = -1
    baseLine = null
    separatorLine = -1
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]

    // 块内再次遇到 <<<<<<< 说明上一块没有收尾，从这一行重新计一个块
    if (isMarkerLine(line, MINE_MARKER)) {
      state = 'mine'
      startLine = index
      baseLine = null
      separatorLine = -1
      continue
    }

    if (state === 'none') {
      continue
    }

    if (state === 'mine') {
      if (isMarkerLine(line, BASE_MARKER)) {
        baseLine = index
        state = 'base'
      } else if (isMarkerLine(line, SEPARATOR_MARKER)) {
        separatorLine = index
        state = 'theirs'
      }
      continue
    }

    if (state === 'base') {
      if (isMarkerLine(line, SEPARATOR_MARKER)) {
        separatorLine = index
        state = 'theirs'
      } else if (isMarkerLine(line, BASE_MARKER)) {
        // 两个 ||||||| 相邻：结构已不可信，丢弃这一半
        reset()
      }
      continue
    }

    if (isMarkerLine(line, THEIRS_MARKER)) {
      blocks.push({
        startLine,
        baseLine,
        separatorLine,
        endLine: index,
      })
      reset()
    } else if (isMarkerLine(line, SEPARATOR_MARKER)) {
      // 两个 ======= 相邻：同样按不可信处理
      reset()
    }
  }

  return blocks
}

export function mineLines(lines: readonly string[], block: ConflictBlock): string[] {
  return lines.slice(block.startLine + 1, block.baseLine ?? block.separatorLine)
}

export function baseLines(lines: readonly string[], block: ConflictBlock): string[] {
  if (block.baseLine === null) {
    return []
  }
  return lines.slice(block.baseLine + 1, block.separatorLine)
}

export function theirsLines(lines: readonly string[], block: ConflictBlock): string[] {
  return lines.slice(block.separatorLine + 1, block.endLine)
}

/** `base` 选项只在 diff3 风格的块上可用 */
export function blockHasBase(block: ConflictBlock): boolean {
  return block.baseLine !== null
}

export function chooseLines(
  lines: readonly string[],
  block: ConflictBlock,
  choice: ConflictChoice,
): string[] {
  switch (choice) {
    case 'mine':
      return mineLines(lines, block)
    case 'base':
      return baseLines(lines, block)
    case 'theirs':
      return theirsLines(lines, block)
    case 'both':
      return [...mineLines(lines, block), ...theirsLines(lines, block)]
  }
}

export function replaceBlock(
  lines: readonly string[],
  block: ConflictBlock,
  choice: ConflictChoice,
): BlockReplacement {
  return {
    startLine: block.startLine,
    endLine: block.endLine,
    lines: chooseLines(lines, block, choice),
  }
}

/**
 * 一次处理所有块。块与块互不重叠，所以可以从后往前替换而不影响前面的行号。
 */
export function replaceAllBlocks(
  lines: readonly string[],
  blocks: readonly ConflictBlock[],
  choice: ConflictChoice,
): BlockReplacement[] {
  return blocks.map((block) => replaceBlock(lines, block, choice))
}

export function applyReplacements(
  lines: readonly string[],
  replacements: readonly BlockReplacement[],
): string[] {
  const result: string[] = []
  let cursor = 0
  for (const replacement of replacements) {
    result.push(...lines.slice(cursor, replacement.startLine))
    result.push(...replacement.lines)
    cursor = replacement.endLine + 1
  }
  result.push(...lines.slice(cursor))
  return result
}

/** 当前行落在哪个块里；不在任何块里则取其后第一块 */
export function activeBlockIndex(
  blocks: readonly ConflictBlock[],
  lineNumber: number,
): { index: number; contained: boolean } {
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]
    if (lineNumber >= block.startLine && lineNumber <= block.endLine) {
      return { index, contained: true }
    }
  }
  for (let index = 0; index < blocks.length; index++) {
    if (blocks[index].startLine > lineNumber) {
      return { index, contained: false }
    }
  }
  if (blocks.length > 0) {
    return { index: blocks.length - 1, contained: false }
  }
  return { index: -1, contained: false }
}

/**
 * 下一处冲突：光标之后第一个块，到尾则回到首块。
 *
 * 不能从 activeBlockIndex 出发加一：光标落在两块之间时「当前块」已经指向下一块，
 * 再加一就把它跳过去了。
 */
export function nextBlockIndex(blocks: readonly ConflictBlock[], lineNumber: number): number {
  for (let index = 0; index < blocks.length; index++) {
    if (blocks[index].startLine > lineNumber) {
      return index
    }
  }
  return blocks.length > 0 ? 0 : -1
}

/** 上一处冲突：光标之前最后一个块，到首则回到尾块 */
export function previousBlockIndex(blocks: readonly ConflictBlock[], lineNumber: number): number {
  for (let index = blocks.length - 1; index >= 0; index--) {
    if (blocks[index].endLine < lineNumber) {
      return index
    }
  }
  return blocks.length > 0 ? blocks.length - 1 : -1
}
