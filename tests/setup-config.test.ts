import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { buildAliasTable } from '../src/model-alias.ts'
import {
  CONFIG_VERSION,
  looksLikeBcrypt,
  patchAccessApiKeys,
  patchModelAlias,
  patchServerHost,
  patchStreamHeadTimeout,
  readConfigVersion,
  renderConfig,
} from '../src/setup/config.ts'

/** 生成配置时的启用清单；真机上它来自磁盘上实际存在的 dll。 */
const PLUGIN_IDS = ['workbuddy', 'trae', 'qoder', 'zcode']

/**
 * 托管 `config.yaml` 是**安全边界**的一部分，不是普通配置拼接。
 *
 * 上游 `server.host` 默认是空串（绑定所有网卡），所以这一行必须显式写出来 ——
 * 少写不会报错、也不影响本机使用，只会让同网段的人白嫖用户账号额度。
 * 2026-10-04 实测：缺这一行时 CPA 监听 `::`，`http://<内网 IP>:8317/v1/models`
 * 不带任何鉴权返回 200。这类「静默失去防护」只能靠断言钉住。
 */
describe('renderConfig', () => {
  const pluginIds = PLUGIN_IDS
  const yaml = renderConfig({ port: 8317, secretKey: 'plain-secret', pluginIds })

  it('显式绑定 127.0.0.1（上游默认是空 host = 所有网卡）', () => {
    expect(yaml).toContain('host: "127.0.0.1"')
  })

  it('server 段里 host 在 port 之前，且两者同属 server 缩进层级', () => {
    const lines = yaml.split('\n')
    const serverIndex = lines.indexOf('server:')
    expect(serverIndex).toBeGreaterThanOrEqual(0)
    expect(lines[serverIndex + 1]).toBe('  host: "127.0.0.1"')
    expect(lines[serverIndex + 2]).toBe('  port: 8317')
  })

  it('port 跟随入参，不写死 8317', () => {
    expect(renderConfig({ port: 18317, secretKey: 'x', pluginIds })).toContain('port: 18317')
  })

  it('管理密钥进配置，且不加引号外的东西', () => {
    expect(yaml).toContain('secret-key: "plain-secret"')
  })

  it('逐个启用传进来的渠道插件（漏一个该渠道静默 404）', () => {
    for (const id of pluginIds) {
      expect(yaml).toContain(`    ${id}:`)
    }
  })

  it('启用清单**跟着入参走**，不是写死的常量', () => {
    // 这条是「清单改由磁盘决定」的判据：给什么就启用什么，多一个就多一行。
    const withExtra = renderConfig({ port: 8317, secretKey: 'x', pluginIds: ['kimi'] })
    expect(withExtra).toContain('    kimi:')
    expect(withExtra).not.toContain('    workbuddy:')
  })

  /**
   * `stream_head_timeout` 固化在 workbuddy 子段下（2026-10-21 批次）：
   * 值挂在**启用行之内**（更深缩进），且只跟 workbuddy 走 —— 别的渠道不写。
   */
  it('⚠️ workbuddy 子段固化 stream_head_timeout: 5，且只在 workbuddy 下', () => {
    const lines = yaml.split('\n')
    const wbIndex = lines.indexOf('    workbuddy:')
    expect(wbIndex).toBeGreaterThanOrEqual(0)
    expect(lines[wbIndex + 1]).toBe('      enabled: true')
    expect(lines[wbIndex + 2]).toBe('      stream_head_timeout: 5')
    // 只跟 workbuddy 走
    expect(lines.filter((line) => line.includes('stream_head_timeout'))).toHaveLength(1)
  })

  it('清单里没有 workbuddy 时整份配置不出现该键', () => {
    const noWb = renderConfig({ port: 8317, secretKey: 'x', pluginIds: ['kimi'] })
    expect(noWb).not.toContain('stream_head_timeout')
  })
})

/**
 * `access.api-keys` 是 `/v1/*`（推理接口）的**客户端鉴权**，与 `management.secret-key`
 * （管理接口）是两把不同的钥匙。缺这一段时 CPA 对 `/v1/*` 不做任何校验 ——
 * 本机已堵住（127.0.0.1），但**同一台机器上的任何进程**都能不带密钥调
 * `/v1/chat/completions`，消耗用户账号额度（2026-10-04 实测不带鉴权返回 200）。
 *
 * 生成的配置必须带调用密钥（`CPA_API_KEY` 的值），否则模型路由一发就 401
 * —— DSH 侧（`llm-pi-ai` 经 `apiKeyEnv`）与 `readStableCatalog` 发的都是它。
 *
 * 真机验证（2026-10-11，真实 exe @ 18317 端口）：无该段不带密钥调 `/v1/models`
 * 返回 200（无鉴权）；带该段后不带密钥 401、`Bearer <密钥>` 200 ——
 * 与上游 `config.example.yaml` 的 `access.api-keys` 形状逐字一致。
 */
describe('renderConfig 的 access.api-keys 段', () => {
  it('⚠️ 给了 apiKey 就写出 access.api-keys（/v1 不再无鉴权）', () => {
    const yaml = renderConfig({
      port: 8317,
      secretKey: 'plain-secret',
      apiKey: 'call-key-1',
      pluginIds: PLUGIN_IDS,
    })
    expect(yaml).toContain('access:')
    expect(yaml).toContain('  api-keys:')
    expect(yaml).toContain('    - "call-key-1"')
  })

  it('access 段是顶层段（api-keys 归它管，与 management 不同轴）', () => {
    const yaml = renderConfig({
      port: 8317,
      secretKey: 'plain-secret',
      apiKey: 'call-key-1',
      pluginIds: PLUGIN_IDS,
    })
    const accessIndex = yaml.indexOf('\naccess:\n')
    expect(accessIndex).toBeGreaterThanOrEqual(0)
    // 管理密钥是另一个段，不许混写
    expect(yaml.indexOf('management:')).toBeGreaterThan(0)
    expect(yaml).not.toContain('management:\n  api-keys')
  })

  it('没给 apiKey 就不写这一段（fail-open：宁可暂无鉴权，不写空段拒启动）', () => {
    const bare = renderConfig({ port: 8317, secretKey: 'x', pluginIds: PLUGIN_IDS })
    expect(bare).not.toContain('access:')
  })

  it('apiKey 为空串同样不写', () => {
    const empty = renderConfig({
      port: 8317,
      secretKey: 'x',
      apiKey: '',
      pluginIds: PLUGIN_IDS,
    })
    expect(empty).not.toContain('access:')
  })
})

/**
 * `oauth.model-alias` 是**跨渠道隔离**的开关：同名模型不拆别名，CPA 会在所有
 * 供给它的渠道之间轮询（2026-10-04 实测 `glm-5.3` 三渠道轮询，缓存命中率对半）。
 */
describe('renderConfig 的 model-alias 段', () => {
  const aliases = buildAliasTable({ 'glm-5.3': ['workbuddy', 'trae', 'zcode'] })
  const yaml = renderConfig({
    port: 8317,
    secretKey: 'plain-secret',
    aliases,
    pluginIds: PLUGIN_IDS,
  })

  it('同名模型按渠道各配一个别名', () => {
    expect(yaml).toContain('alias: "wb/glm-5.3"')
    expect(yaml).toContain('alias: "trae/glm-5.3"')
    expect(yaml).toContain('alias: "zcode/glm-5.3"')
  })

  it('model-alias 挂在 oauth 段下', () => {
    const oauthIndex = yaml.indexOf('\noauth:\n')
    const aliasIndex = yaml.indexOf('  model-alias:')
    expect(oauthIndex).toBeGreaterThanOrEqual(0)
    expect(aliasIndex).toBeGreaterThan(oauthIndex)
  })

  it('⚠️ model-alias 与 auth-dir 同级缩进（2 空格），不制造缩进跳变', () => {
    const lines = yaml.split('\n')
    const oauth = lines.indexOf('oauth:')
    const alias = lines.findIndex((line) => line.trim() === 'model-alias:')
    const authDir = lines.findIndex((line) => line.trim().startsWith('auth-dir:'))
    expect(alias).toBeGreaterThan(oauth)
    expect(lines[alias]).toBe('  model-alias:')
    expect(lines[authDir]).toBe('  auth-dir: "~/.cli-proxy-api"')
  })

  it('没给别名表就不写这一段（无同名模型时是多余配置）', () => {
    const bare = renderConfig({ port: 8317, secretKey: 'x', pluginIds: PLUGIN_IDS })
    expect(bare).not.toContain('model-alias')
  })

  it('空别名表同样不写', () => {
    const empty = renderConfig({
      port: 8317,
      secretKey: 'x',
      pluginIds: PLUGIN_IDS,
      aliases: buildAliasTable({ 'hy4-preview': ['workbuddy'] }),
    })
    expect(empty).not.toContain('model-alias')
  })
})

/**
 * 已有配置补写别名段：这是 2026-12-29 真机事故的回归用例。
 *
 * `oauth:` 里 `auth-dir` / `providers` 是 2 空格，而别名段曾按 4 空格插入 →
 * 整份 YAML 非法，CPA `failed to load config` 拒绝启动；更早的正则删旧段时
 * 还会把缩进更深的兄弟键一并吞掉。这里把 2 空格、4 空格、已写坏三种形状都钉住。
 */
describe('patchModelAlias', () => {
  let home: string
  const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  beforeEach(() => {
    home = mkdtemp()
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
  })
  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  /** 隔离 DSH_HOME（现读）并返回临时目录。 */
  function mkdtemp(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cpa-setup-alias-'))
    process.env.DSH_HOME = dir
    return dir
  }

  const seed = (content: string): void => {
    writeFileSync(configPath(), content, 'utf8')
  }

  const aliases = buildAliasTable({ 'glm-5.3': ['workbuddy', 'trae'] })

  it('⚠️ 2 空格配置里补进去的别名段也是 2 空格（对齐 oauth 兄弟键，不制造缩进跳变）', () => {
    seed(
      [
        'config-version: 8',
        'oauth:',
        '  auth-dir: "~/.cli-proxy-api"',
        '  providers:',
        '    aistudio:',
        '      ws-auth: true',
        '',
        'routing:',
        '  cooldown:',
        '    disable-cooling: false',
        '',
      ].join('\n'),
    )
    expect(patchModelAlias(aliases)).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const oauthIndex = lines.indexOf('oauth:')
    const aliasIndex = lines.indexOf('  model-alias:')
    expect(oauthIndex).toBeGreaterThanOrEqual(0)
    expect(aliasIndex).toBe(oauthIndex + 1)
    expect(lines.slice(aliasIndex, aliasIndex + 4)).toEqual([
      '  model-alias:',
      '    trae:',
      '      - name: "glm-5.3"',
      '        alias: "trae/glm-5.3"',
    ])
    // 兄弟键与后续段原样保留
    expect(after).toContain('  auth-dir: "~/.cli-proxy-api"')
    expect(after).toContain('  providers:\n    aistudio:\n      ws-auth: true')
    expect(after).toContain('\nrouting:\n  cooldown:\n    disable-cooling: false')
  })

  it('⚠️ 4 空格配置（CPA 早期回写形态）仍按 4 空格写，段内各层跟着展开', () => {
    seed(
      [
        'config-version: 8',
        'oauth:',
        '    auth-dir: "~/.cli-proxy-api"',
        '    providers:',
        '        aistudio:',
        '            ws-auth: true',
        '',
        'routing:',
        '    cooldown:',
        '        disable-cooling: false',
        '',
      ].join('\n'),
    )
    expect(patchModelAlias(aliases)).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const oauthIndex = lines.indexOf('oauth:')
    expect(lines.slice(oauthIndex + 1, oauthIndex + 5)).toEqual([
      '    model-alias:',
      '        trae:',
      '            - name: "glm-5.3"',
      '              alias: "trae/glm-5.3"',
    ])
    expect(after).toContain('    auth-dir: "~/.cli-proxy-api"')
  })

  it('⚠️ 已经写坏的配置（兄弟键 2 空格、别名 4 空格）能修回 2 空格，且不吞掉兄弟键', () => {
    seed(
      [
        'config-version: 8',
        'oauth:',
        '    model-alias:',
        '        trae:',
        '            - name: "glm-5.3"',
        '              alias: "trae/glm-5.3"',
        '  auth-dir: "~/.cli-proxy-api"',
        '  providers:',
        '    aistudio:',
        '      ws-auth: true',
        '',
        'routing:',
        '  cooldown:',
        '    disable-cooling: false',
        '',
      ].join('\n'),
    )
    expect(patchModelAlias(aliases)).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    expect(lines.filter((line) => line.trim() === 'model-alias:')).toHaveLength(1)
    expect(lines).toContain('  model-alias:')
    expect(lines).not.toContain('    model-alias:')
    expect(after).toContain('  auth-dir: "~/.cli-proxy-api"')
    expect(after).toContain('  providers:\n    aistudio:\n      ws-auth: true')
    expect(after).toContain('\nrouting:\n  cooldown:\n    disable-cooling: false')
  })

  it('重复回写不会删掉 model-alias 后面的兄弟键（幂等）', () => {
    // 第一次写入后别名位于 oauth 最前面；第二次必须只替换自己、不把 auth-dir 一起吃掉。
    seed(
      [
        'config-version: 8',
        'oauth:',
        '  auth-dir: "~/.cli-proxy-api"',
        '  providers:',
        '    aistudio:',
        '      ws-auth: true',
        '',
        'routing:',
        '  cooldown:',
        '    disable-cooling: false',
        '',
      ].join('\n'),
    )
    expect(patchModelAlias(aliases)).toBe(true)
    const again = buildAliasTable({
      'glm-5.3': ['workbuddy', 'trae'],
      'kimi-k2.6': ['workbuddy', 'trae'],
    })
    expect(patchModelAlias(again)).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    expect(lines.filter((line) => line.trim() === 'model-alias:')).toHaveLength(1)
    expect(after).toContain('alias: "wb/kimi-k2.6"')
    expect(after).toContain('  auth-dir: "~/.cli-proxy-api"')
    expect(after).toContain('  providers:\n    aistudio:\n      ws-auth: true')
    expect(after).toContain('routing:\n  cooldown:\n    disable-cooling: false')
  })
})

/**
 * 配置代际（`config-version`）。
 *
 * 上游对它做的是**硬校验**：不是 `8` 就
 * `unsupported config-version (expected 8)` 拒绝启动，没有降级兼容
 * （`internal/config/config_v8.go`）。所以生成侧与读取侧必须同代 ——
 * 生成侧写 8、读取侧按别的数判，用户就会看到「CPA 起不来」而没有任何线索。
 */
describe('配置代际', () => {
  /** 生成的那份声明的代际必须就是常量本身（单一事实源，不是抄一遍）。 */
  it('renderConfig 写出的代际就是 CONFIG_VERSION', () => {
    const yaml = renderConfig({ port: 8317, secretKey: 'x', pluginIds: PLUGIN_IDS })
    expect(yaml).toContain(`config-version: ${String(CONFIG_VERSION)}`)
    expect(readConfigVersion(yaml)).toBe(CONFIG_VERSION)
  })

  /**
   * **往返判据**：生成 → 读回，必须是同一个数。
   *
   * 这条抓的是「两边各写一份字面量、改了一边」这类漂移 —— 单看任一侧都正常。
   */
  it('生成再读回是同一个数', () => {
    const yaml = renderConfig({ port: 8317, secretKey: 'x', pluginIds: [] })
    expect(readConfigVersion(yaml)).toBe(CONFIG_VERSION)
  })

  it('读得出对端声明的代际', () => {
    expect(readConfigVersion('config-version: 9\nserver:\n  port: 8317\n')).toBe(9)
    expect(readConfigVersion('# 注释\nconfig-version: 8\n')).toBe(8)
  })

  /**
   * 注释里提到 `config-version: 8` 是**真的会发生的** —— 上游随包发布的
   * `config.example.yaml` 第 7 行就有一句 `# … and config-version: 8 alone do not …`。
   * 匹配到那句就会把「读不到」误判成「读到 8」。
   */
  it('不把注释里的提及当代际', () => {
    const example = [
      '# Legacy-only fields still work. GET requests and config-version: 8 alone do not',
      '# migrate a legacy file.',
      '',
      'server:',
      '  port: 8317',
    ].join('\n')
    expect(readConfigVersion(example)).toBeUndefined()
  })

  /** 读不到或不是整数时返回 `undefined` —— 不猜，界面据此退回「不提数字」。 */
  it('读不到时不猜', () => {
    expect(readConfigVersion('')).toBeUndefined()
    expect(readConfigVersion('server:\n  port: 8317\n')).toBeUndefined()
    expect(readConfigVersion('config-version: eight\n')).toBeUndefined()
    expect(readConfigVersion('config-version:\n')).toBeUndefined()
  })
})

describe('looksLikeBcrypt', () => {
  it('认出 CPA 写回的 bcrypt 哈希（拿到它当令牌必然 401）', () => {
    expect(looksLikeBcrypt('$2a$10$2R0ZxZOhPafOhEyfzBPb/e5424H4ZrwoBuNZFOidcH.aZO2dJQWbm')).toBe(
      true,
    )
    expect(looksLikeBcrypt('$2y$12$abcdefghijklmnopqrstuv')).toBe(true)
  })

  it('明文与空值一律不算哈希', () => {
    expect(looksLikeBcrypt('plain-secret')).toBe(false)
    expect(looksLikeBcrypt('')).toBe(false)
    expect(looksLikeBcrypt(undefined)).toBe(false)
    expect(looksLikeBcrypt(null)).toBe(false)
  })
})

/**
 * 老机器的配置补齐：`server.host` 是**安全边界**，但生成逻辑只在「配置不存在」时写 ——
 * 已经跑过一次的机器配置里没有这行，CPA 就监听 `::`（2026-10-04 实测局域网不带鉴权
 * 返回 200）。补丁走 {@link patchServerHost} 的外科手术式路子（与 `patchModelAlias`
 * 同款纪律）：只动一个片段，锚点找不到就放弃，**绝不重写整份文件**。
 *
 * 拍板（维护者 2026-10-10）：自动补、只补「缺失」；已有 host 是用户自己的决定，不动。
 */
describe('patchServerHost', () => {
  let home: string
  const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  beforeEach(() => {
    home = mkdtemp()
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
  })
  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  /** 隔离 DSH_HOME（现读）并返回临时目录。 */
  function mkdtemp(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cpa-setup-host-'))
    process.env.DSH_HOME = dir
    return dir
  }

  const BASE = [
    'config-version: 8',
    'server:',
    '  port: 8317',
    '',
    'management:',
    '  secret-key: "plain-secret"',
    '',
    'oauth:',
    '  auth-dir: "~/.cli-proxy-api"',
    '',
  ].join('\n')

  const seed = (content: string): void => {
    writeFileSync(configPath(), content, 'utf8')
  }

  it('⚠️ server 段缺 host 时补上 127.0.0.1，且只加这一行', () => {
    seed(BASE)
    expect(patchServerHost()).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const serverIndex = lines.indexOf('server:')
    expect(lines[serverIndex + 1]).toBe('  host: "127.0.0.1"')
    expect(lines[serverIndex + 2]).toBe('  port: 8317')
    // 其余内容原样 —— 外科手术，不是重写
    expect(after).toContain('secret-key: "plain-secret"')
    expect(after).toContain('auth-dir: "~/.cli-proxy-api"')
  })

  it('⚠️ 已有 host 时一字节不动（哪怕值不是 127.0.0.1 —— 那是用户的决定）', () => {
    const withHost = BASE.replace('  port: 8317', '  host: "0.0.0.0"\n  port: 8317')
    seed(withHost)
    expect(patchServerHost()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(withHost)
  })

  it('host 已经是 127.0.0.1 时同样不写（无写动作）', () => {
    const safe = BASE.replace('  port: 8317', '  host: "127.0.0.1"\n  port: 8317')
    seed(safe)
    expect(patchServerHost()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(safe)
  })

  it('⚠️ 没有 server: 段时放弃且不改文件（看不懂的配置绝不重写）', () => {
    const noServer = 'config-version: 8\nmanagement:\n  secret-key: "x"\n'
    seed(noServer)
    expect(patchServerHost()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(noServer)
  })

  it('⚠️ 配置文件不存在时不创建（那是全新安装路径的事，有守卫管）', () => {
    expect(patchServerHost()).toBe(false)
    expect(() => readFileSync(configPath(), 'utf8')).toThrow()
  })

  it('⚠️ host 锚定在 server 段内 —— 别的段下的同名键不算数', () => {
    const tricky = BASE.replace(
      '  auth-dir: "~/.cli-proxy-api"',
      '  auth-dir: "~/.cli-proxy-api"\n  host: "somewhere"',
    )
    seed(tricky)
    expect(patchServerHost()).toBe(true)
    const lines = readFileSync(configPath(), 'utf8').split('\n')
    const serverIndex = lines.indexOf('server:')
    expect(lines[serverIndex + 1]).toBe('  host: "127.0.0.1"')
    // oauth 段里那个别的 host 原样保留
    expect(lines.join('\n')).toContain('host: "somewhere"')
  })

  it('server: 头带行内内容时放弃（朴素正则不猜结构）', () => {
    const inline = BASE.replace('server:', 'server: # main')
    seed(inline)
    expect(patchServerHost()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(inline)
  })

  /**
   * ⚠️ **这条钉的是 2026-10-10 的真机事故**：CPA 保存配置时用 **4 空格**缩进
   * （它自带的 `config.example.yaml` 就是 4 空格），而 `renderConfig` 写 2 空格 ——
   * 被 CPA 回写过的托管配置整份是 4 空格。补丁若写死 2 空格，就在 `host` 与 `port`
   * 之间造出**缩进跳变**（2 → 4）：`host: "..."` 已是标量，紧跟其后的更深缩进键
   * 无处可挂 ⇒ **整份配置非法、CPA 拒绝启动**（`yaml: line 19: did not find expected key`）。
   * 症状是「面板全空、CPA 连不上」，而坏掉的那份配置**只是缩进不一样** —— 零信号。
   */
  it('⚠️ 段内既有键是 4 空格时，补进去的那行也必须是 4 空格（否则整份配置非法）', () => {
    const fourSpace = [
      'config-version: 8',
      'server:',
      '    port: 8317',
      '',
      'management:',
      '    secret-key: "plain-secret"',
      '',
    ].join('\n')
    seed(fourSpace)
    expect(patchServerHost()).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const serverIndex = lines.indexOf('server:')
    expect(lines[serverIndex + 1]).toBe('    host: "127.0.0.1"')
    expect(lines[serverIndex + 2]).toBe('    port: 8317')
    // 段内缩进必须唯一 —— 跳变就是非法 YAML
    expect(new Set([lines[serverIndex + 1], lines[serverIndex + 2]])).toEqual(
      new Set(['    host: "127.0.0.1"', '    port: 8317']),
    )
  })

  it('段内没有既有键时退回 2 空格（空段没有可跟随的缩进）', () => {
    const emptySection = 'config-version: 8\nserver:\nmanagement:\n  secret-key: "x"\n'
    seed(emptySection)
    expect(patchServerHost()).toBe(true)
    expect(readFileSync(configPath(), 'utf8')).toContain('server:\n  host: "127.0.0.1"\n')
  })
})

/**
 * 老机器的 `/v1` 鉴权补齐：`access.api-keys` 只在「配置不存在」时由
 * {@link renderConfig} 写 —— 已经跑过一次的机器配置里没有这一段，
 * `/v1/*` 对同机任意进程无鉴权。补丁走与 {@link patchServerHost} 同款的
 * 外科手术纪律：只动一个片段、锚点找不到就放弃、**绝不重写整份文件**
 * （那会连密钥哈希带注释一起冲掉）。
 *
 * 三种形状三种处置：没有 `access:` 段 → 追加一段；有段没 `api-keys` → 段内补
 * （缩进跟随段内既有键）；已有 `api-keys` → 一字节不动（那是用户的决定，
 * 我们不知道用户的密钥清单里该放什么）。
 */
describe('patchAccessApiKeys', () => {
  let home: string
  const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  beforeEach(() => {
    home = mkdtemp()
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
  })
  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  /** 隔离 DSH_HOME（现读）并返回临时目录。 */
  function mkdtemp(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cpa-setup-access-'))
    process.env.DSH_HOME = dir
    return dir
  }

  const BASE = [
    'config-version: 8',
    'server:',
    '  host: "127.0.0.1"',
    '  port: 8317',
    '',
    'management:',
    '  secret-key: "plain-secret"',
    '',
    'oauth:',
    '  auth-dir: "~/.cli-proxy-api"',
    '',
  ].join('\n')

  const seed = (content: string): void => {
    writeFileSync(configPath(), content, 'utf8')
  }

  it('⚠️ 没有 access: 段时追加一段（其余内容原样）', () => {
    seed(BASE)
    expect(patchAccessApiKeys('call-key-1')).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    expect(after).toContain('access:\n  api-keys:\n    - "call-key-1"\n')
    // 外科手术：管理密钥与 oauth 段原样保留
    expect(after).toContain('secret-key: "plain-secret"')
    expect(after).toContain('auth-dir: "~/.cli-proxy-api"')
    expect(after).toContain('host: "127.0.0.1"')
  })

  it('⚠️ 已有 access: 段但没 api-keys 时，段内补（缩进跟随段内既有键）', () => {
    // CPA 回写过 ⇒ 4 空格；补进去的行必须同缩进，否则整份配置非法（与 server.host 同坑）
    const withAccess = [
      'config-version: 8',
      'server:',
      '    host: "127.0.0.1"',
      '    port: 8317',
      '',
      'management:',
      '    secret-key: "plain-secret"',
      '',
      'access:',
      '    allow-localhost: true',
      '',
      'oauth:',
      '    auth-dir: "~/.cli-proxy-api"',
      '',
    ].join('\n')
    seed(withAccess)
    expect(patchAccessApiKeys('call-key-1')).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const accessIndex = lines.indexOf('access:')
    expect(lines[accessIndex + 1]).toBe('    allow-localhost: true')
    expect(lines[accessIndex + 2]).toBe('    api-keys:')
    expect(lines[accessIndex + 3]).toBe('      - "call-key-1"')
    // 段内既有键没被动过
    expect(after).toContain('    allow-localhost: true')
  })

  it('⚠️ 已有 api-keys 时一字节不动（用户的密钥清单我们不猜）', () => {
    const withKeys = `${BASE}access:\n  api-keys:\n    - "user-own-key"\n`
    seed(withKeys)
    expect(patchAccessApiKeys('call-key-1')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(withKeys)
  })

  it('⚠️ 配置文件不存在时不创建（全新安装路径由 renderConfig 负责）', () => {
    expect(patchAccessApiKeys('call-key-1')).toBe(false)
    expect(() => readFileSync(configPath(), 'utf8')).toThrow()
  })

  it('空密钥不写（fail-open：空段会让 CPA 拒绝一切调用）', () => {
    seed(BASE)
    expect(patchAccessApiKeys('')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(BASE)
  })

  it('含引号或换行的密钥不写（防注入：YAML 形状坏掉是零信号的）', () => {
    seed(BASE)
    expect(patchAccessApiKeys('has"quote')).toBe(false)
    expect(patchAccessApiKeys('two\nlines')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(BASE)
  })

  it('access: 头带行内内容时放弃（朴素正则不猜结构）', () => {
    const inline = `${BASE}access: # custom\n  allow-localhost: true\n`
    seed(inline)
    expect(patchAccessApiKeys('call-key-1')).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(inline)
  })
})

/**
 * 老机器的流式状态码保真补齐：`plugins.configs.workbuddy.stream_head_timeout`
 * 只在「配置不存在」时由 {@link renderConfig} 写 —— 老机器的配置里没有这一行，
 * 流式失败会丢掉 HTTP 状态码，宿主把请求级风控当凭据故障轮换整池（2026-10-21
 * workbuddy 11-128 实例）。补丁走与 {@link patchServerHost} 同款的外科手术纪律。
 */
describe('patchStreamHeadTimeout', () => {
  let home: string
  const configPath = (): string => join(home, 'cpa-panel', 'runtime', 'cpa', 'config.yaml')

  beforeEach(() => {
    home = mkdtemp()
    mkdirSync(join(home, 'cpa-panel', 'runtime', 'cpa'), { recursive: true })
  })
  afterEach(() => {
    delete process.env.DSH_HOME
    rmSync(home, { recursive: true, force: true })
  })

  /** 隔离 DSH_HOME（现读）并返回临时目录。 */
  function mkdtemp(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cpa-setup-sht-'))
    process.env.DSH_HOME = dir
    return dir
  }

  const BASE = [
    'config-version: 8',
    'server:',
    '  host: "127.0.0.1"',
    '  port: 8317',
    '',
    'management:',
    '  secret-key: "plain-secret"',
    '',
    'plugins:',
    '  enabled: true',
    '  dir: "plugins"',
    '  configs:',
    '    workbuddy:',
    '      enabled: true',
    '    trae:',
    '      enabled: true',
    '',
    'oauth:',
    '  auth-dir: "~/.cli-proxy-api"',
    '',
  ].join('\n')

  const seed = (content: string): void => {
    writeFileSync(configPath(), content, 'utf8')
  }

  it('⚠️ workbuddy 子段缺键时补上 5，且只加这一行', () => {
    seed(BASE)
    expect(patchStreamHeadTimeout()).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const wbIndex = lines.indexOf('    workbuddy:')
    expect(lines[wbIndex + 1]).toBe('      enabled: true')
    expect(lines[wbIndex + 2]).toBe('      stream_head_timeout: 5')
    // 落点在 workbuddy 段内、trae 段之前
    expect(lines.indexOf('    trae:')).toBeGreaterThan(wbIndex + 2)
    // 其余内容原样 —— 外科手术
    expect(after).toContain('secret-key: "plain-secret"')
    expect(after).toContain('auth-dir: "~/.cli-proxy-api"')
    expect(lines.filter((line) => line.includes('stream_head_timeout'))).toHaveLength(1)
  })

  it('⚠️ 已有该键（任何值，含显式 0）时一字节不动', () => {
    const withZero = BASE.replace(
      '    workbuddy:\n      enabled: true',
      '    workbuddy:\n      enabled: true\n      stream_head_timeout: 0',
    )
    seed(withZero)
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(withZero)
  })

  it('⚠️ 没有 plugins: 段时放弃且不改文件', () => {
    const noPlugins =
      BASE.slice(0, BASE.indexOf('plugins:')) + 'oauth:\n  auth-dir: "~/.cli-proxy-api"\n'
    seed(noPlugins)
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(noPlugins)
  })

  it('⚠️ configs: 或 workbuddy: 子段缺失时放弃（看不懂的形状绝不重写）', () => {
    const noConfigs = BASE.replace('  configs:\n', '')
    seed(noConfigs)
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(noConfigs)

    const noWb = BASE.replace('    workbuddy:\n      enabled: true\n', '')
    seed(noWb)
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(noWb)
  })

  it('⚠️ 配置文件不存在时不创建（全新安装路径由 renderConfig 负责）', () => {
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(() => readFileSync(configPath(), 'utf8')).toThrow()
  })

  /**
   * 与 server.host 同坑：CPA 回写用 4 空格，补进去的行必须跟随段内既有键的缩进，
   * 缩进跳变（2 → 4）会让整份配置非法且零信号。
   */
  it('⚠️ 段内既有键是 4 空格时，补进去的行也必须是 4 空格（缩进跳变 = 非法 YAML）', () => {
    const fourSpace = [
      'config-version: 8',
      'plugins:',
      '    enabled: true',
      '    configs:',
      '        workbuddy:',
      '            enabled: true',
      '',
    ].join('\n')
    seed(fourSpace)
    expect(patchStreamHeadTimeout()).toBe(true)
    const after = readFileSync(configPath(), 'utf8')
    const lines = after.split('\n')
    const wbIndex = lines.indexOf('        workbuddy:')
    expect(lines[wbIndex + 1]).toBe('            enabled: true')
    expect(lines[wbIndex + 2]).toBe('            stream_head_timeout: 5')
  })

  it('plugins: 头带行内内容时放弃（朴素正则不猜结构）', () => {
    const inline = BASE.replace('plugins:', 'plugins: # managed')
    seed(inline)
    expect(patchStreamHeadTimeout()).toBe(false)
    expect(readFileSync(configPath(), 'utf8')).toBe(inline)
  })
})
