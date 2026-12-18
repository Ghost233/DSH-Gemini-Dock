---
name: gemini-app
description: 通过 DSH 的 gemini-dock MCP 与管理工具，把独立的代码编写、重构、调研或排查任务派给本机 Gemini.app（Task 模式）在后台执行，拿回结果或在同一对话里追问。
---

# 用本机 Gemini App 当子代理

需要把一件独立的活（如实现功能、写测试、代码审查、仓内调研）分派给本机 `/Applications/Gemini.app` 的 Task 模式处理时，统一调用本插件注册的 Host 管理工具（`gemini_dock_*`）与 MCP 工具（默认命名空间 `gemini-dock`，即 `mcp__gemini-dock__dispatch`、`mcp__gemini-dock__followup`、`mcp__gemini-dock__status`；若修改过 `serverName` 配置，替换为对应前缀）。

不要在沙盒 shell 里执行 `gemini-app-run` 或全局 CLI。插件已在 DSH Host 进程内拉起 MCP 服务并管理 `gemini-ax-helper` 编译与环境变量。

## 适用与限制

- **适用**：目标目录已关联到 `Gemini.app`（或其父目录已关联），任务可在项目目录内独立读写文件并运行本地命令。
- **不适用**：
  - 目标目录不在任何已关联父目录内。先调用 `gemini_dock_resolve_mount` 确认；未关联时请用户在 `Gemini.app`“设置 → 任务 → 关联的文件夹”中添加父目录。
  - 任务需要联网（如 `curl`、装包、`git push`）或本机钥匙串命令（如 `gh`、`ssh`），且用户在 `Gemini.app` 中尚未自行配置对应能力。

## 派活前检查

1. 首次使用或怀疑权限异常时，调用 `gemini_dock_check`。它会返回辅助功能权限、`Gemini.app` 状态、当前账号、已关联目录与插件路径诊断。
2. 不确定目录是否已挂载时，调用 `gemini_dock_resolve_mount`（`dir` 可省略，默认使用当前会话工作目录）。
3. 需要查看会话复用池时，调用 `gemini_dock_pool_status`。
4. 仅在首次使用或确认没有空闲槽位时，调用 `gemini_dock_prepare_pool`（`dir` 可省略，默认 `count=2`）。建槽时会短暂弹出 `Gemini.app` 文件夹菜单，不要在已有空闲槽位时重复调用。

## 怎么写任务书（`brief_text`）

直接把任务要求作为 `brief_text` 字符串传入 `dispatch`，包含四部分：

1. **目标与背景**：要改什么、解决什么问题。
2. **范围与约束**：允许改哪些文件或目录、禁止做什么。
3. **验收标准**：要求它运行哪些测试或检查，并把实测结果写进交付。
4. **交接约定**（上游开场词会自动补充，也可在正文重申）：把结果写进任务目录的 `result.md`，全部完成后最后一行写 `DONE`。

## 派活、查状态与追问

1. **派发新任务**：调用 `mcp__gemini-dock__dispatch`。
   - 常用参数：`brief_text`（必填）、`dir`（MCP schema 标记为必填，建议传目标绝对路径；若省略，插件会自动回落到当前会话工作目录）、`timeout_min`（后台任务总超时分钟数，默认 15）、`model`（可选模型名，如 `Neon` / `Hydrogen`）、`background`（默认 `false`）、`wait_seconds`（同步等待上限秒数，默认 145，最大 165）。
   - 同步模式最多等待约 165 秒；超时未完成不会杀死任务，而是返回 `status: "running"` 及 `task_id`、`conv_id`、`result_path`。**收到 `running` 后切勿重派**，改为稍后调用 `status` 查询。
   - 任务完成后，从返回的 `result` 或 `result_path`（位于目标仓库的 `.gemini-task/<task_id>/result.md`）验收内容。
2. **查看状态与回收结果**：调用 `mcp__gemini-dock__status`。
   - 传 `task_id`（或 PID）可直接返回该任务的结构化状态与最新 `result.md`。
   - 不传 `task_id` 时返回任务列表；传 `all: true` 包含全部历史任务。
3. **在同一对话继续追问**：调用 `mcp__gemini-dock__followup`。
   - 参数：`conv_id`（必填，来自 `dispatch` 或 `status` 返回）、`text`（必填，追问内容）、`dir`（MCP schema 标记为必填，省略时插件自动回落到当前会话工作目录），以及可选的 `timeout_min`、`model`、`background`、`wait_seconds`。

## 常见退出码处理

- `0`：成功完成，验收返回的 `result` 或读取 `result_path`。
- `10`：缺少 macOS 辅助功能权限。提示用户打开“系统设置 → 隐私与安全性 → 辅助功能”，勾选 `/Applications/Ghost DSH Station.app` 与 `gemini_dock_check` 报告的 `helperBin`；若刚重打包 Station 或重编过 helper，先点 `-` 移除再点 `+` 重新添加。
- `13`：目录未关联到 `Gemini.app` 或暂无可用槽位。先用 `gemini_dock_resolve_mount` 检查挂载；已挂载但缺槽位时调用 `gemini_dock_prepare_pool`，未挂载时请用户在 `Gemini.app` 设置中添加父目录。
- `15`：缺少 `swiftc`（未安装 Xcode Command Line Tools）或平台不是 macOS `arm64`。提示用户按报错信息处理（如运行 `xcode-select --install`）。
- `16` / `17` / `124`：对话未写完 `DONE`、等待人工确认超时或总超时。先通过 `status(task_id=...)` 或 `result_path` 查看已有进展，再用 `followup` 带着 `conv_id` 续跑。
- `18`：原会话在 `Gemini.app` 中仍未收尾（`in_progress`）或不可用。若是刚收到 `DONE` 就立刻追问，等待几秒后重试 `followup`；若持续失败，改用 `dispatch` 新派任务。
