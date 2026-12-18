# DSH-Gemini-Dock

`dsh-gemini-dock` 是 [hejingzhouai/geminidock](https://github.com/hejingzhouai/geminidock) 的非官方 DeepSeek Harness（DSH）Host 插件封装。它在 DSH 宿主机进程内启动上游 stdio MCP 服务，并补齐环境检查、挂载解析与会话槽位管理工具，用于向本机 `/Applications/Gemini.app` 的任务模式派发任务。

本仓库与上游项目无官方隶属关系。上游 `geminidock` 采用 MIT 许可（`Copyright (c) 2026 GeminiDock contributors`），原文随仓库和发布包以 [LICENSE.upstream](./LICENSE.upstream) 提供；本仓库适配层代码采用 [LICENSE](./LICENSE)（MIT）。

## 上游锁定版本

| 项 | 值 |
| :--- | :--- |
| 上游仓库 | https://github.com/hejingzhouai/geminidock |
| 锁定 tag | `v1.4.2` |
| 锁定 commit | `c3a6ab5a7e9101b782bdc3a2a8b84c1f86b5972f` |
| 锁定清单 | [upstream/geminidock.lock.json](./upstream/geminidock.lock.json) |

本仓库使用 SHA-256 Git 对象格式，上游仓库使用 SHA-1 对象格式，Git 不允许在两者之间直接添加 submodule。因此仓库提交 `upstream/geminidock.lock.json`，记录上游 commit 与 5 个打包文件的 SHA-256 摘要，由 `scripts/stage-upstream.mjs` 在 `npm pack`（`prepack`）期间按需浅克隆并逐文件校验。`upstream/geminidock/` 与 `vendor/` 均已加入 `.gitignore`，不提交进 Git。

发布包仅包含以下 5 个上游文件，且未做修改：

- `vendor/geminidock/mcp_server.py`
- `vendor/geminidock/gemini-app-run`（保留可执行权限 `0755`）
- `vendor/geminidock/run_status.py`
- `vendor/geminidock/ax_helper.swift`
- `LICENSE.upstream`

## 运行要求

- 系统：macOS（Apple Silicon `arm64`）
- DSH：`@deepseek-ai/dsh` `0.3.0-rc.4` 或兼容版本（含 `mcpManager`、`tools` 与 `skills` 服务）
- 本机依赖：`/Applications/Gemini.app`、`python3`（优先 `/opt/homebrew/bin/python3`，回退 `/usr/bin/python3`）、`swiftc`（Xcode Command Line Tools，首次运行时自动编译）

## 安装

本包不发布到 npm（`private: true`），通过 GitHub Release `.tgz` 分发。

1. 在目标 DSH profile 的 `package.json` 中添加依赖：

```json
{
  "dependencies": {
    "dsh-gemini-dock": "https://github.com/Ghost233/DSH-Gemini-Dock/releases/download/v0.1.0/dsh-gemini-dock-0.1.0.tgz"
  },
  "dsh": {
    "profile": {
      "bundles": ["dsh-gemini-dock"]
    }
  }
}
```

2. 在该 profile 目录执行 `pnpm install`（或通过 `dsh plugin --profile <name> add <tgz-url>` 安装），然后重启 DSH。

插件启用后只写入以下目录，不修改 `~/.local/bin`、`~/.local/share`、`~/.agents/skills`、`~/.zshrc` 或 `~/Library/LaunchAgents`：

- 编译产物：`<dshHome>/data/dsh-gemini-dock/gemini-ax-helper`（源码摘要记录在同目录 `ax_helper.sha256`）
- 默认状态目录：`<dshHome>/state/dsh-gemini-dock`

## 前置授权

1. **关联父目录**：打开 `/Applications/Gemini.app`，进入“设置 → 任务 → 关联的文件夹”，添加包含目标项目的父目录。
2. **辅助功能权限**：打开 macOS“系统设置 → 隐私与安全性 → 辅助功能”，勾选 `/Applications/Ghost DSH Station.app` 与首次编译生成的 `<dshHome>/data/dsh-gemini-dock/gemini-ax-helper`。

安装完成后，在会话中调用 `gemini_dock_check` 核对权限、账号与已关联目录。

## 提供的能力

### MCP 工具（透传上游，默认命名空间 `gemini-dock`）

- `mcp__gemini-dock__dispatch`：派发新任务。未传 `dir` 时自动回落为当前会话工作目录。
- `mcp__gemini-dock__followup`：在已有 `conv_id` 对话中继续追问。未传 `dir` 时自动回落为当前会话工作目录。
- `mcp__gemini-dock__status`：查询任务列表，或按 `task_id` 返回结构化状态与 `result.md`。

### Host 管理工具

| 工具 | 底层命令 | 说明 |
| :--- | :--- | :--- |
| `gemini_dock_check` | `gemini-ax-helper check` | 返回结构化诊断结果与插件路径信息；退出码 `10` 时附带辅助功能授权提示。 |
| `gemini_dock_resolve_mount` | `gemini-app-run resolve-mount --dir <dir> --json` | 解析目录对应的挂载点；`dir` 缺省时回落到当前会话 cwd。 |
| `gemini_dock_pool_status` | `gemini-app-run pool-status` | 查看会话复用池文本状态。 |
| `gemini_dock_prepare_pool` | `gemini-app-run prepare-pool --dir <dir> --count <N>` | 预建空闲槽位，默认 `count=2`；`dir` 缺省时回落到当前会话 cwd。建槽时会短暂弹出 `Gemini.app` 文件夹菜单。 |

### 内置 Skill

`cordis.patch.yml` 通过 `@deepseek-ai/dsh-skill-filesystem` 挂载包内 `skills/gemini-app/SKILL.md`（`providerName: gemini-dock`、`includeDefaultRoots: false`、`watch: false`），不污染全局 Skill 目录。

## 配置项

在 `cordis.patch.yml` 中配置 `id: gemini-dock` 行（或在 DSH 插件设置页修改）：

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `serverName` | `string` | `"gemini-dock"` | 注册到 `mcpManager` 的服务名与工具命名空间。 |
| `stateDir` | `string` | `<dshHome>/state/dsh-gemini-dock` | `GEMINI_APP_RUN_STATE_DIR`。若需与 Antigravity 或 Codex 共用同一个 `Gemini.app`，可手动改为共享目录（如 `/tmp/gemini-app-run-state`）。 |
| `pythonBin` | `string` | 自动探测 | Python 可执行文件路径。默认先查 `/opt/homebrew/bin/python3`，再回退 `/usr/bin/python3`。 |
| `defaultModel` | `string` | 未设置 | 传入 `GEMINI_APP_DEFAULT_MODEL`。 |
| `parentRoots` | `string[]` | `[]` | 传入 `GEMINI_APP_RUN_PARENT_ROOTS`（以 `:` 拼接，支持 `~` 展开）。 |
| `autoRestart` | `boolean` | `false` | 显式开关。仅当设为 `true` 时传入 `GEMINI_APP_RUN_ENABLE_AUTO_RESTART=1`。 |
| `toolCallTimeoutMs` | `number` | `240000` | 单次 MCP 工具调用超时（毫秒），下限 `190000`（高于上游同步等待上限 `165` 秒）。 |
| `toolLoading` | `"eager" \| "on-demand"` | `"eager"` | 传给 `mcpManager` 的工具加载模式。 |

## 不包含的范围

- 不纳入 `setup-mcp.sh`（不安装 `desktop-commander` 或 `supergateway`，不注册 LaunchAgent，不修改 `readOnlyHint`）。
- 不纳入 `setup-colab.sh` 与 `colab-gpu` Skill。
- 不修改 DSH 本体源码，不放宽会话 `workspace-write` Seatbelt 沙盒。

## 本地开发与打包

```bash
npm run stage          # 按锁文件拉取并校验 5 个上游文件
npm run stage:check    # 仅校验已暂存文件（离线）
npm run check          # 语法检查
npm test               # 运行 node:test 单元测试
npm pack --dry-run     # 检查打包产物清单
npm pack               # 生成 dsh-gemini-dock-0.1.0.tgz
```

## 维护提醒

- **ad-hoc 签名与 TCC 失效**：`Ghost DSH Station.app` 与 `swiftc` 编出的 `gemini-ax-helper` 均为 ad-hoc 签名。每次 Station 重新打包或 `ax_helper.swift` 升级触发重编后，若 `gemini_dock_check` 返回退出码 `10`，请在“辅助功能”列表中先点 `-` 移除再点 `+` 重新添加。
- **macOS 版本差异**：在 macOS `27.2.1` 上走全局 `AXIsProcessTrusted()`；升级到 macOS `27.3+` 后，上游 `ax_helper.swift` 支持仅授权 `com.google.GeminiMacOS`。
- **目标仓库临时目录**：`geminidock` 会在被派活仓库下创建 `.gemini-task/<task_id>/`，请在对应仓库的 `.gitignore` 中忽略或在任务结束后清理。
