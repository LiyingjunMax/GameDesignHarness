# DS-Bot 两级项目隔离：阶段 1 说明

- 机器：RD-20200528DOGH，仓库 `I:\GameDesignHarness\DS-Bot`
- 分支：`feat/project-scope`，提交 `cf09aafc2290ca3cd4f7e1fee464e16320cc7d2b`（本地提交，未 push）
- 基线：`v0.4.13` / `9f5c1ee38f2e6da145afeed8e3559384089d22b6`，本地 tag `fork-base/v0.4.13`
- 远端：`upstream` = https://github.com/Fei-Craft/DS-Bot.git
- 边界规则：用户确认按默认（B1–B8）。

## 改动文件

新增：
- `ds-bot/src/host/projects/index.js`：install(rt)，建立 `rt.projects`、装载钩子、注册通道端点
- `ds-bot/src/host/projects/store.js`：`projects.json` 原子读写（临时文件 + replaceFileSync）；文件不存在视为没有项目；文件损坏时报错，不覆盖
- `ds-bot/src/host/projects/model.js`：projectIdOf / roleOf / scopeOf；缺失 projectId 视为全局；指向不存在项目的视为 orphan（不按全局处理）
- `ds-bot/src/host/projects/roster-hooks.js`：创建时写入字段、duplicateBot 包装、删除回调
- `ds-bot/src/host/projects/routes.js`：projects-list / project-save / project-delete / project-assign / project-reorder
- `ds-bot/test/projects-scope.test.js`：8 个测试
- `docs-fork/BASELINE.md`

修改的原生文件：
- `ds-bot/index.js`
- `ds-bot/src/host/roster.js`
- `ds-bot/src/host/channel.js`
- `ds-bot/src/host/storage-manifest.js`
- `ds-bot/src/host/rt-types.d.ts`（契约生成文件）
- `ds-bot/test/rt-contract-baseline.json`

未改前端源码，未改 `client.js`（`node scripts/build-client.mjs --check` 通过）。未改 Codex 配置。

## 钩子清单（行号为提交 cf09aaf 上的行号）

| 钩子 | 文件 | 行 | 内容 |
|---|---|---|---|
| H1 | ds-bot/index.js | 91 | `import * as projects from './src/host/projects/index.js'` |
| H2 | ds-bot/index.js | 105 | MODULES 末尾追加 `, projects` |
| H3 | roster.js | 700 | `...rt.projects?.botFieldsOnCreate?.({ projectId, projectRole, copyOf, main }),` |
| H3 配套 | roster.js | 635 | buildBot 解构参数追加 `projectId, projectRole`（buildBot 解构了参数，不追加就拿不到这两个字段） |
| H4 | roster.js | 1532 | `...rt.projects?.roomFieldsOnCreate?.({ projectId, members: live, createdBy }),` |
| H4 配套 | roster.js | 1501、1510、1513 | createRoom / buildRoom 解构并转发 `projectId`（createRoom 只转发列出的字段） |
| H5 | channel.js | 1282 | create-bot 参数追加 `projectId: body.projectId, projectRole: body.projectRole` |
| H6 | channel.js | 1369 | create-room 参数追加 `projectId: body.projectId` |
| H18 | storage-manifest.js | 134–150 | 新增 `projects.json` 条目（hideFromBots、privacyTier host） |

storage-manifest.js 的 diff 是 17 行，因为它是一个完整的清单条目，字段与相邻条目一致（name、scope、kind、owner、writeDiscipline 等）。条目本身不能压成 1～3 行，但只是新增，没有改动已有条目。

roster.js 除设计里的两处展开钩子外，多了 4 行参数解构/转发。原因：buildBot、createRoom、buildRoom 都把 options 解构了，不把 projectId 列进去，钩子就读不到它。这些行只增加参数名，不改原有逻辑。

`rt-types.d.ts` 与 `rt-contract-baseline.json`：任务要求包装 `rt.duplicateBot`。上游的 rt 契约检查禁止新增对已有 rt 成员的覆盖，包装后 `rt.duplicateBot` 有两个提供者，`test/rt-contract.test.js` 失败。因此把这一处覆盖登记进 baseline 的 overwrites（与上游已有的 deleteBot、load 等覆盖登记方式相同），并用 `node scripts/rt-contract.mjs --write-types` 重新生成 rt-types.d.ts。之后契约测试通过。

## 行为

- `projects.json` 的 settings 写入已确认的默认值：`chiefToGlobal: "global-chief-only"`（不是设计示例里的 reply-only）；项目 Chief 加入全局群默认不允许（`projectChiefInGlobalRooms: false`）；其余按 B1–B7 默认。阶段 1 只记录，不执行隔离。
- 只有用户通道端点 `project-assign` 修改归属。`updateBot` 不读取 projectId / projectRole，所以 `update_bot` 改不了归属（测试覆盖了通道 update-bot 传入这些字段被忽略）。
- Main Bot 不能被放入项目（project-assign 拒绝）。
- 复制 Bot：duplicateBot 传入 copyOf，H3 继承原归属；包装层在复制后再次补齐，防止 H3 丢失。
- 删除 Bot / 群聊：字段随记录删除。已注册 `rt.onBotDelete` / `rt.onRoomDelete`，目前是空回调，留给后续阶段。
- 删除项目：不删除 Bot 和群聊。默认 `members: "global"`，清掉成员和群聊的 projectId / projectRole，回到第 1 级。可选 `members: "move", moveTo: <另一个项目>`，迁入另一个项目并保留 projectRole。
- 新建群聊：显式 projectId 优先；`projectId: null` 表示全局；未指定且所有成员属于同一项目时，群聊归入该项目；成员混合时保持全局。

## 测试与 lint（RD，Node v22.23.2）

- `test/projects-scope.test.js`：8/8 通过。覆盖：projects.json 读写与原子写、文件损坏不覆盖、缺失 projects.json 时行为同原版、旧 state.json 全部视为全局、重启后字段保留、duplicate 保留归属、update-bot 不能改归属、Main Bot 拒绝归入项目、删除项目的两种处理、删除 Bot 不动 projects.json、H18 登记。
- `npm run lint`：退出码 0，无 error，254 个 warning，全部在原有文件中；新增 projects 文件和测试没有 lint 问题。
- `node scripts/build-client.mjs --check`：退出码 0。
- 全量 `npm test`：
  - 基线 worktree（v0.4.13 原版）：tests 8504，pass 8365，fail 38，cancelled 51，skipped 50，exit 1
  - 阶段 1 第一次：tests 8832，pass 8696，fail 48，cancelled 37，exit 1（当时包含 rt 契约的 2 个失败，之后已修复）
  - 阶段 1 重跑：tests 8482，pass 8351，fail 40，cancelled 41，skipped 50，exit 1
- 基线本身在这台 Windows 机器上就有大量失败（EBUSY 清理临时目录、120 秒超时、本地代理进程时序），所以全量测试不能全绿。

阶段 1 重跑中失败、基线名单中没有的项目，以及复查：

| 失败 | 原因 | 单独重跑 |
|---|---|---|
| test\session-pool.test.js | 文件级 120 秒超时 | 阶段 1 与基线均 24/24 通过 |
| test\startup-orphan-works.test.js | 文件级 120 秒超时 | 两边均 23/23 通过 |
| test\steer.test.js | 文件级 120 秒超时 | 两边均 53/53 通过 |
| test\switch-keeps-input.test.js | 文件级 120 秒超时 | 两边均 38/38 通过 |
| an unexpected internal error inside a route ... 500（api-file-download） | 清理钩子 EBUSY | 两边均 7/7 通过 |
| cross-process api-tokens.json revocation ...（external-api-async-io） | 清理钩子 EBUSY | 两边同样失败于另一条用例「revoking token or restricting target during async resolveAttachments blocks dispatch」（18/19） |
| claude: long tool_use that completes after idleCloseMs（local-agents） | 本地代理空闲超时 | 两边单独运行时该用例通过；两边同样失败于「Antigravity retires per-session and ephemeral workers...」 |
| R10: recovery worker fallback ... | 清理钩子 EBUSY；所在文件整体超时 | 两边同样 7 条失败（52/59） |

结论：这些只在阶段 1 重跑中出现的失败，单独运行时要么两边都通过，要么两边以相同方式失败，属于这台机器上的偶发/环境失败，不是阶段 1 引入的。第一次全量里的 rt 契约失败是阶段 1 引入的，已通过登记 baseline 和重新生成类型修复，重跑中已通过。没有把偶发失败算作通过。

## 未完成 / 待确认

- 阶段 2（硬隔离鉴权）和阶段 3（前端）未开始。
- B7：变更归属时取消跨范围未完成工作，留到阶段 2；project-assign 目前只改字段。
- B4 的一个缺口：把已在项目里的 Bot 设为 Main Bot（set-main）时，阶段 1 不会拒绝，也不会清掉它的 projectId。需要决定是拒绝还是自动移回全局，建议阶段 2 处理。
- 删除回调目前为空实现。
- 基线对照用的 worktree `I:\GameDesignHarness\dsbot-baseline-check` 仍保留，可删除。
- 补丁：`I:\GameDesignHarness\ds-bot-phase1.patch`（git format-patch），`I:\GameDesignHarness\ds-bot-phase1.diff`（相对 fork-base/v0.4.13）。