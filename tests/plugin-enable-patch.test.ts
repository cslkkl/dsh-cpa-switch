/**
 * `patchPluginEnabled` 的判据：给已有配置补新装插件的 enabled 块。
 *
 * 这是「老机器新增 freetier → CPA 才真的加载小浣熊」的最后一步；写坏 YAML 的
 * 症状是 CPA 拒绝启动（零信号地整份不可用），所以缩进与「已有块不动」都要钉住。
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { patchPluginEnabled } from '../src/setup/config.ts'

let home = ''
let previousHome: string | undefined

const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

function writeConfig(content: string): void {
  mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
  writeFileSync(configPath(), content, 'utf8')
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cpa-plugin-enable-'))
  previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
})

afterEach(() => {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

describe('patchPluginEnabled', () => {
  it('已有 configs 子键用 4 空格时，按同样缩进追加 freetier 块', () => {
    writeConfig(
      [
        'config-version: 8',
        'plugins:',
        '  enabled: true',
        '  dir: plugins',
        '  configs:',
        '    cpa-workbuddy:',
        '      enabled: true',
        '      stream_head_timeout: 5',
        '    loomy:',
        '      enabled: true',
        '',
        'server:',
        '  host: "127.0.0.1"',
        '',
      ].join('\n'),
    )
    expect(patchPluginEnabled('freetier')).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    expect(after).toContain(
      [
        '    loomy:',
        '      enabled: true',
        '    freetier:',
        '      enabled: true',
        '',
        'server:',
      ].join('\n'),
    )
    // 原有设置一字节不动
    expect(after).toContain('      stream_head_timeout: 5')
    expect(after).toContain('  host: "127.0.0.1"')
  })

  it('幂等：第二次调用不改文件；已有同名块（哪怕 enabled: false）绝不覆盖', () => {
    writeConfig(
      ['plugins:', '  enabled: true', '  configs:', '    loomy:', '      enabled: false'].join(
        '\n',
      ),
    )
    const before = readFileSync(configPath(), 'utf8')
    expect(patchPluginEnabled('loomy')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(before)
    expect(patchPluginEnabled('freetier')).toBe(true)
    const once = readFileSync(configPath(), 'utf8')
    expect(once).toContain('    freetier:\n      enabled: true')
    expect(patchPluginEnabled('freetier')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(once)
  })

  it('configs 段为空时也能补（缩进取 configs 缩进 + 2）', () => {
    writeConfig(
      [
        'plugins:',
        '  enabled: true',
        '  dir: plugins',
        '  configs:',
        'server:',
        '  host: "127.0.0.1"',
      ].join('\n'),
    )
    expect(patchPluginEnabled('freetier')).toBe(true)
    expect(readFileSync(configPath(), 'utf8')).toContain(
      ['  configs:', '    freetier:', '      enabled: true', 'server:'].join('\n'),
    )
  })

  it('找不到锚点 / 文件不存在：放弃且不造文件', () => {
    expect(patchPluginEnabled('freetier')).toBe(false)
    writeConfig(['config-version: 8', 'server:', '  port: 8317', ''].join('\n'))
    const before = readFileSync(configPath(), 'utf8')
    expect(patchPluginEnabled('freetier')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(before)
  })

  it('非法 pluginId 拒绝写（防 YAML 注入）', () => {
    writeConfig(['plugins:', '  configs:', '    loomy:', '      enabled: true'].join('\n'))
    expect(patchPluginEnabled('x:\n  evil: true')).toBe(false)
    expect(patchPluginEnabled('')).toBe(false)
  })
})
