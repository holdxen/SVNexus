import type * as Monaco from 'monaco-editor'

/**
 * .patch / .diff（Unified Diff）语法高亮。
 *
 * Monaco 没有内置 Patch/Diff 语言，这里注册一门 `patch` 语言并用 Monarch
 * 规则分词：文件头、hunk 头、新增行、删除行分别上色。
 *
 * token 颜色挂在主题上，而应用会在 vs / vs-dark 之间动态切换，所以这里用
 * `inherit: true` 重定义两个内置主题，把 patch token 的颜色追加进去——
 * 未命中的 token 走内置规则，对其余语言零影响。
 */

const patchRulesLight: Monaco.editor.ITokenThemeRule[] = [
  { token: 'patch.header', foreground: '7A3E9D', fontStyle: 'bold' },
  { token: 'patch.meta', foreground: '8C8C8C' },
  { token: 'patch.file', foreground: '0451A5', fontStyle: 'bold' },
  { token: 'patch.hunk', foreground: '0070C1' },
  { token: 'patch.added', foreground: '107C10' },
  { token: 'patch.deleted', foreground: 'D32F2F' },
]

const patchRulesDark: Monaco.editor.ITokenThemeRule[] = [
  { token: 'patch.header', foreground: 'C586C0', fontStyle: 'bold' },
  { token: 'patch.meta', foreground: '858585' },
  { token: 'patch.file', foreground: '4FC1FF', fontStyle: 'bold' },
  { token: 'patch.hunk', foreground: '569CD6' },
  { token: 'patch.added', foreground: '4EC9B0' },
  { token: 'patch.deleted', foreground: 'F48771' },
]

export function registerPatchLanguage(monaco: typeof Monaco): void {
  monaco.languages.register({
    id: 'patch',
    extensions: ['.patch', '.diff'],
    aliases: ['Patch', 'Diff'],
    mimetypes: ['text/x-diff'],
  })

  monaco.languages.setMonarchTokensProvider('patch', {
    tokenizer: {
      root: [
        // Git diff 文件头
        [/^diff --git .*$/, 'patch.header'],
        [/^index\s+.*$/, 'patch.meta'],
        [
          /^(new file mode|deleted file mode|old mode|new mode|similarity index|dissimilarity index|rename from|rename to|copy from|copy to).*$/,
          'patch.meta',
        ],
        [/^(Binary files .* differ|GIT binary patch).*$/, 'patch.meta'],

        // SVN diff 文件头与属性差异
        [/^Index: .*$/, 'patch.header'],
        [/^Property changes on: .*$/, 'patch.header'],
        [/^(Modified|Added|Deleted|Name): .*$/, 'patch.meta'],
        [/^[=_]{7,}$/, 'patch.meta'],

        // 文件路径（必须优先于 +/- 行的规则）
        [/^\+\+\+ .*$/, 'patch.file'],
        [/^--- .*$/, 'patch.file'],

        // Hunk 头
        [/^@@.*@@.*$/, 'patch.hunk'],
        [/^## .* ##$/, 'patch.hunk'],

        // 新增和删除的行
        [/^\+.*$/, 'patch.added'],
        [/^-.*$/, 'patch.deleted'],

        // 特殊标记
        [/^\\ No newline at end of file.*$/, 'patch.meta'],
      ],
    },
  })

  monaco.editor.defineTheme('vs', {
    base: 'vs',
    inherit: true,
    rules: patchRulesLight,
    colors: {},
  })
  monaco.editor.defineTheme('vs-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: patchRulesDark,
    colors: {},
  })
}
