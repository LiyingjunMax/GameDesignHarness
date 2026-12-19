# DS-Bot 两级隔离：阶段 2 说明

- 仓库：`I:\GameDesignHarness\DS-Bot`，分支 `feat/project-scope`
- 阶段 1：`cf09aafc2290ca3cd4f7e1fee464e16320cc7d2b`
- 阶段 2：`2bc6ba70d4397298e31c65e29c1e6693995e3716`（本地提交，未 push）
- 提交后工作区干净。未做阶段 3 前端，未改 Codex 配置。

## 改动文件（10 个，+777 / -19）

新增：
- `ds-bot/src/host/projects/policy.js`：纯函数策略，覆盖 B1–B6 的默认边界。
- `ds-bot/src/host/projects/guard.js`：按工具名分派的隔离守卫。
- `ds-bot/src/host/projects/scope.js`：原生薄钩子通过 `rt.projects` 调用的辅助函数。
- `ds-bot/test/projects-isolation.test.js`：14 个测试。

修改：
- `ds-bot/src/host/projects/index.js`：安装 guard 和 scope。
- `ds-bot/src/host/projects/routes.js`：project-assign 和删除项目后调用 B7 取消。
- `ds-bot/src/host/tools.js`：16 处单行改动。
- `ds-bot/src/host/builtin-packs.js`：1 处。
- `ds-bot/src/host/roster.js`：1 处。
- `ds-bot/test/install.test.js`：更新监听注册顺序的预期（+3 行，含 1 行注释）。

## 探针结论

- 宿主级 `tools/execute` 能看到各 Bot 会话里注册的团队工具（`list_bots`、`delegate_work`）。结果是字符串 `value` 加 `content`；在监听器里抛错会变成 `isError` 结果；返回改写后的结果可以替换输出。因此拒绝不需要在每个工具入口加钩子。
- 但部分上游测试（密钥脱敏：`secret-providers.test.js`、`secret-refs.test.js`）会直接调用 `tools/execute` 的**最后一个**监听器。阶段 2 早期版本在 `tools/execute` 上追加监听，导致这些测试失败，`install.test.js` 的顺序快照也多出一项。
- 改为：`tools/pre-execute`（prepend，返回 `{ kind: 'deny', reason }` 拒绝）+ `tools/post-execute`（用 `{ kind: 'accept', value }` 改写结果，失败结果改 `content`）。补充探针确认两者都能看到会话级团队工具，pre-execute 拒绝和 post-execute 替换 value 都生效。`tools/execute` 不再注册监听，脱敏测试恢复通过。
- code mode 的嵌套调用走同一条 pipeline 的 prepare / complete，同样经过 pre / post。

## 原生文件钩子

`tools.js`（16 处，均为单行）：
- `teamNames` 改为 `teamNames(self)`，按调用者过滤名字（1）。
- 调用处传入调用者：list_bots 的未知 Bot 错误、delegate_work、note_bot、stop_bot、create_group 2 处、update_group 2 处（8）。
- list_bots 非群聊分支包一层 `rt.projects?.filterList?.(...)`，未安装时行为不变（1）。
- Main-only 检查放行项目 Chief：stop_bot、create_bot、update_bot、create_group、delete_group（5）。项目 Chief 能用这些工具，但守卫在 pre-execute 已拒绝超出本项目的调用。
- `hiddenTeamToolsFor`：项目 Chief 的会话不再隐藏 Main-only 工具（1）。

`builtin-packs.js`（1）：项目 Chief 会话按 main 角色显示内置管理工具包。
`roster.js`（1）：`setMain` 开头调用 `rt.projects?.checkSetMain?.(id, main)`。

必要性：拒绝本身由守卫完成，不依赖这些钩子。名字列表是在 tools.js 内部拼出来的，守卫的 post-execute 改写是兜底，但直接在源头过滤更可靠；Main-only 工具内部自带 `rt.isMain` 检查且对非 Main 隐藏，所以项目 Chief 的管理权限（B4）必须在这些位置放行；set-main 是用户操作入口，拒绝只能放在 roster。若要更薄：可以把 post-execute 的名字列表脱敏作为唯一手段，去掉 teamNames 的 9 处改动，但结果里其他格式的名单仍依赖文本改写，风险更大，暂保留。

`rt.isMain` 没有被包装，rt 契约基线和 `rt-types.d.ts` 与阶段 1 相同。

## 默认边界核对

- B1：全局 Bot 能在 list_bots 看到项目成员；不能直接 delegate / note / 读写项目普通成员的记忆，返回隔离原因。只能经该项目 Chief。已测。
- B2：项目 Chief 可主动联系本项目成员和全局 Chief，不能联系其他全局 Bot 或其他项目。项目普通成员能看到全局 Chief 的名字，联系时被拒绝。已测。
- B3：项目群不能拉入全局 Bot；全局群不能加入项目普通成员；项目 Chief 默认不能加入全局群。Bot 发起的 create_group / update_group 检查成员。用户在界面上的操作不经过工具守卫，不受限制（B5）。
- B4：项目 Chief 可在本项目内 create_bot（新 Bot 归入本项目）、create_group、delete_group、stop_bot、修改他人 update_bot；越出本项目被拒绝。项目普通成员不能用这些工具。阶段 1 缺口：把有项目归属的 Bot 设为 Main Bot 会被拒绝并保留归属，不会静默清除。已测。Main Bot 不能归入项目，沿用阶段 1。
- B5：守卫只处理 Bot 会话发起的工具调用；用户的频道接口不受隔离限制。
- B6：项目 Bot 可以读团队记忆，写团队记忆被拒绝。已测。
- B7：project-assign 改变 Bot 归属、删除项目移动成员后，取消该 Bot 相关、按新归属已跨范围的未完成工作；同范围工作和其他 Bot 的工作保留。已测。
- B8：projects.json 在 storage-manifest 中的登记来自阶段 1，阶段 2 未改动。

拒绝信息：对调用者不可见的目标，返回与“不存在”相同的 `No Bot named X. Team: <可见名字>`，不泄露不可见 Bot 的名字。已测，包括目标不存在和群聊会话中的调用。

## 测试

- `projects-scope.test.js` + `projects-isolation.test.js` + `install.test.js` + `rt-contract.test.js` + 两个密钥脱敏测试 + `list-bots.test.js`：88/88 通过。
- 其中 `projects-isolation.test.js` 14/14，覆盖策略默认值、探针、delegate/note 的发起方×目标矩阵、不可见目标与名单脱敏、list_bots 可见性、记忆读写、项目 Chief 管理、群成员一致性、set-main 拒绝、群聊会话调用、目标不存在、B7 在途工作取消、无项目时与上游一致。
- `npm run lint`：退出码 0，254 个 warning，与阶段 1 数量相同，均在原有文件；新增文件无 lint 问题。
- 全量 `npm test`（日志 `I:\GameDesignHarness\test-phase2-final.log`）：

| 运行 | tests | pass | fail | cancelled | skipped |
|---|---|---|---|---|---|
| 基线 v0.4.13 | 8504 | 8365 | 38 | 51 | 50 |
| 阶段 1 重跑 | 8482 | 8351 | 40 | 41 | 50 |
| 阶段 2 | 8506 | 8377 | 39 | 40 | 50 |

全量退出码仍为 1，这台 Windows 上基线本身就有这些失败，不能算通过。

阶段 2 全量中失败、阶段 1 重跑中没有失败的用例，单独重跑结果：

| 用例 | 文件 | 全量中的原因 | 阶段 2 单独重跑 | 基线单独重跑 |
|---|---|---|---|---|
| a non-ASCII filename no longer reaches sendError | api-file-download | 清理钩子 ENOTEMPTY | 通过 | 通过 |
| the spawned child bypasses a live proxy ... (#3347) | claude-mcp-no-proxy | 清理钩子 EBUSY | 通过 | 通过 |
| once / always / legacy macOS getApp (#2308) | computer | 3 秒超时 | 68/68 通过 | 68/68 通过（基线全量中也失败过） |
| r4-2: cancel during the exiting login ... | local-agent-account-lifecycle | 等待超时 | 通过 | 通过 |

这些是并发全量运行时的环境偶发，不是阶段 2 引入。文件级超时的文件集合与阶段 1 一致，没有新增文件级失败。早期一轮发现的密钥脱敏和 install 顺序失败已修复。

## 未完成 / 限制

- ask_back / answer_work 只作用于已有工作，守卫不单独检查；归属变更后由 B7 取消跨范围的在途工作。
- 全局 Main Bot 对项目群聊的读写和修改不受限制（它能看到跨项目状态）；这不是已确认边界中的条目。
- 项目 Chief 用 update_group 修改本项目群时，仍受上游“Main Bot 或群管理员”规则约束；若它不是该群管理员，上游会拒绝。B4 列出的管理操作不包含 update_group。
- 守卫的 list_bots 兜底改写按文本行匹配名字，属于辅助手段；主过滤在 tools.js 的 filterList 钩子。
- 阶段 3 前端未开始。
