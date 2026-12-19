# DS-Bot「两级项目隔离结构」最小侵入改造设计文档

- 调研基线：`Fei-Craft/DS-Bot` **v0.4.13**，commit `9f5c1ee38f2e6da145afeed8e3559384089d22b6`（已核对：`refs/tags/v0.4.13`、`refs/heads/main`、远端 HEAD 三者均指向该 commit；更新的 tag 只有预发布 `v0.4.14-alpha.1/2`）。
- 调研方式：在独立环境中克隆公开仓库并 checkout 到该 commit，逐文件阅读源码；**未修改任何代码**，未操作用户本机。
- 本文所有行号均指 v0.4.13 源码中的行号；合并上游后行号会漂移，届时以「函数名 + 锚点代码」重新定位（见第 12 章）。
- 状态：**待用户确认**。第 7 章列出需拍板的边界问题；确认前不进入阶段 1。

---

## 0. 摘要

1. DS-Bot 的团队数据（花名册、群聊、侧边栏分组）全部集中在 **`<DSH_HOME>/bot/state.json`**，由 `src/host/store.js` 读写；浏览器前端通过 **`POST api/bot`**（JSON 体 `{ endpoint, payload }`）与 host 通信，`state` 端点返回整份团队视图。
2. Bot 间协作入口集中在 `src/host/tools.js` 的团队工具：`list_bots`、`delegate_work`、`note_bot`、`stop_bot`、`create_bot`、`update_bot`、`create_group`、`update_group`、`delete_group`、`post_to_group`，以及 `src/host/groups.js` 的 `read_group_chat`；记忆读写在 `src/host/memory.js` 的 `bot_remember` / `bot_forget` / `bot_recall`。
3. **关键发现：现有代码中没有任何「Bot 之间禁止互相发消息」的隔离机制。** 唯一相近的是「私密 Bot」（`private`）：它只限制文件夹/文件读取、不能进群（`privacy.js:6879 checkNoPrivate`）、不能被其他 Bot 读写记忆，但 **不阻止** 其他 Bot 通过 `delegate_work` / `note_bot` 联系它，`list_bots` 也会列出它的名字。因此项目隔离需要新增一层鉴权，不能复用 `private`。
4. 侧边栏已有原生的 **sections（侧边栏分组）**：`state.sections[]`，Bot/群聊带可选 `sectionId`，折叠状态 `collapsed` 持久化在 `state.json`。它只是展示分组，**不带任何权限语义**，可作为项目容器 UI 的样式与交互参考，但不应直接当作项目。
5. 原生「Main Bot」（`state.mainBotIds`）是团队级管理者：可以改其他 Bot、建/删群、停止其他 Bot、读写其他 Bot 的记忆、看到所有群。项目级 Chief 与 Main Bot 的关系需要明确（见边界问题 B4）。
6. 推荐方案：新增逻辑全部放在 `ds-bot/src/host/projects/` 与 `ds-bot/src/client/projects/`；项目元数据独立存 `<DSH_HOME>/bot/projects.json`；Bot/群聊只增加可选字段 `projectId` / `projectRole`；鉴权以 **新模块注册的 `tools/execute` 统一拦截器** 为主（覆盖全部团队工具，包括以后新增的），对必须改写返回内容的少数入口（`list_bots` 过滤、错误提示里的全队名单）再加 1～2 行内联钩子。预计改动 **8 个原生文件、约 24 处插入点**，其中 6 个核心逻辑文件的改动每处 1～3 行。

---

## 1. 版本锁定与双远端

目标目录（用户本机）：`I:\GameDesignHarness\DS-Bot`，已从 `https://github.com/Fei-Craft/DS-Bot.git` 克隆。以下命令在该目录执行（PowerShell 或 Git Bash 均可）：

```bash
cd I:\GameDesignHarness\DS-Bot
git remote -v                          # 确认 origin 指向哪里
# 若 origin 是官方仓库且没有自己的 Fork：把 origin 改名为 upstream
git remote rename origin upstream
# 若已有自己的 Fork：保留 origin 指向 Fork，另加 upstream
# git remote add upstream https://github.com/Fei-Craft/DS-Bot.git
git fetch upstream --tags
git rev-parse v0.4.13^{commit}          # 期望 9f5c1ee38f2e6da145afeed8e3559384089d22b6
git switch -c feat/project-scope 9f5c1ee38f2e6da145afeed8e3559384089d22b6
git tag fork-base/v0.4.13 9f5c1ee38f2e6da145afeed8e3559384089d22b6   # 便于日后 diff 基线
```

- 锁定基线：开发与运行都基于 `v0.4.13`；上游发布新版本时，先在临时分支试合并并跑完整验证（第 12 章），通过后再合入 `feat/project-scope`。
- Codex CLI：DS-Bot 不捆绑 Codex，而是调用本机 `codex` 命令（`ds-bot/src/host/local-agents/engines.js:62`，`command: 'codex'`，参数 `app-server --listen stdio://`，用 `CODEX_HOME` 指定配置目录）。建议在基线确定时记录 `codex --version` 的输出，写入本仓库新增的 `docs-fork/BASELINE.md`，升级 Codex 前先在二开环境验证。若两套 DS-Bot 需要互不影响的 Codex 登录/配置，可为二开版单独设置 `CODEX_HOME`（待确认，见 B5 附注）。
- DeepSeek Harness 版本：测试用 harness 锁定 `@deepseek-ai/dsh 0.2.2-rc.5`（`ds-bot/dev/harness/package.json`）。

---

## 2. 链路一：花名册（roster）与群聊（groups）的存储结构及前后端同步接口

### 2.1 落盘位置

| 内容 | 路径 | 负责模块 | 依据 |
|---|---|---|---|
| DSH 数据根 | `DSH_HOME`，未设置时为 `~/.dsh` | `src/host/folders.js:50` `dshHomeOf` | `resolve(expandHome(value?.trim() ? value : join(homedir(), '.dsh')))` |
| 团队数据目录 | `<DSH_HOME>/bot/`（`rt.home`） | `index.js:112-113` | `const home = config.home ?? join(dshHome, 'bot')` |
| 花名册 + 群聊 + 分组 | `<DSH_HOME>/bot/state.json`（`rt.statePath`） | `src/host/store.js` | `index.js:119` `statePath: join(home, 'state.json')`；`storage-manifest.js:40` |
| 单写者锁 | `<DSH_HOME>/bot/state.lock` | `src/host/home-lock.js` | `storage-manifest.js:55` |
| 群聊日志 | `<DSH_HOME>/bot/group-lines`、`group-logs` | `src/host/groups.js` | `storage-manifest.js:831、845` |
| 记忆 | `<DSH_HOME>/bot/memory/{bots/<botId>,groups/<roomId>,team}/` | `src/host/memory.js` | `memory.js:6-13、144、156` |
| 会话记录 | `<DSH_HOME>/sessions` | DSH | `storage-manifest.js:944` |

`state.json` 顶层结构（`store.js:63-64`）：`version, mainBotIds[], bots{}, rooms{}, agents{}, sections[], privateArchives[], capabilities, prefs, revision, ...`。

- **Bot 记录**（`roster.js:687-705` 在 `buildBot` 中写入 `state.bots[id]`）：`id, name, role, color?, avatar?, agentPreset?, model?, effort?, workDir?, extraDirs?, sectionId?, instructions, createdAt, createdBy, capabilities[], packs[]`，另有运行期字段（`segments`、`tasks`、`private` 等）。
- **群聊记录**（`roster.js:1525-1537` 在 `buildRoom` 中写入 `state.rooms[id]`）：`id, name, named?, avatar?, sectionId?, members[], admin, mode, notice, createdAt, createdBy`，另有 `log`、`sessions`、`todos` 等。
- **侧边栏分组** `state.sections[]`：元素为 `{ id: 'sec-xxxxxxxx', name, collapsed?, color? }`（创建见 `roster.js:606-624 resolveSectionInput`；加载时规范化见 `store.js:804-815`）。
- 迁移逻辑只删除「非法值」的已知字段，**不会剥离未知字段**（`store.js:626-712`），因此在 Bot/群聊记录上增加可选 `projectId` / `projectRole` 能在重启与迁移后保留。

### 2.2 读写函数

| 函数 | 位置 | 说明 |
|---|---|---|
| `botOf(id)` | `store.js:1528` | 按 id 取 Bot |
| `roomOf(id)` | `store.js:1533` | 按群 id 或成员在群内的隐藏会话 id 取群 |
| `isMain(id)` | `store.js:1534` | 是否 Main Bot（`state.mainBotIds`） |
| `selfOf(sessionId)` | `store.js:1697` | 由会话 id 找到所属 Bot |
| `findBot(ref)` | `store.js:1778` | 按 id 或名字（忽略大小写、前导 @）查 Bot |
| `findRooms(ref)` | `store.js:1786` | 按 id 或名字查群 |
| `createBot` / `buildBot` | `roster.js:626` / `635` | 新建 Bot；`section`/`sectionId` 在 656、686 处理 |
| `duplicateBot` | `roster.js:853` | 复制 Bot（会带上 `sectionId`，见 886；**不会**自动带上未来的 `projectId`，需要在新模块里补） |
| `updateBot(id, patch, actorId, ...)` | `roster.js:891` | 修改 Bot；903-911 限制只有用户能改 `private`/preset 等；922-926 限制只有用户或 Main Bot 能改分组 |
| `createRoom` / `buildRoom` | `roster.js:1500` / `1512` | 新建群；`checkMembers`（1490-1494）要求至少 2 个 Bot 并调用 `rt.checkNoPrivate` |
| `updateRoom` / `planRoomChange` | `roster.js:1603` / `1561` | 改群、加减成员（1567-1568 处理 `members`/`add`） |
| `deleteBot` / `deleteRoom` | `roster.js:2091` / `1732` | 删除 |
| `onBotDelete(hook)` / `onRoomDelete(hook)` | `roster.js:2250` / `2261` | **已有的删除回调注册接口**，新模块可借此清理项目归属，无需改 roster |
| `setMain` | `roster.js:2058` | 设置 Main Bot；2061 禁止私密 Bot 成为 Main Bot |

### 2.3 前后端同步接口

- 传输：浏览器 `fetch('api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) })`，见 `src/client/api.js:5、18-30`。手机端经 `rt.phoneServe` 走同一个 `handle`（`channel.js:2203`）。
- 服务端分发：`src/host/channel.js`。旧式 `switch (endpoint)` 的端点清单在 `channel.js:33` 起的 `INLINE_CHANNEL_ROUTES`；新式按域注册 `rt.registerChannelRoutes(domain, routes)`（`channel.js:776`，导出在 `channel.js:2202`，在 channel 模块安装后可用）。
- 团队视图：`const view = () => ({...})`，`channel.js:560`。其中 `bots` 由 `Object.values(state.bots).map(({ segments, kickoff, ...bot }) => ({ ...bot, ... }))` 生成（569 行起），`rooms` 同样以 `...room` 展开（585 行起），`sections: state.sections ?? []`（613 行）。**因此 Bot/群聊上的新字段会自动出现在前端数据里，不需要改 `view()`。**
- `state` 端点：`channel.js:1081`，前端轮询获取视图。

与花名册/群聊相关的端点：

| 端点 | 位置 | 处理 |
|---|---|---|
| `create-bot` | `channel.js:1280-1283` | `rt.createBot({ name, role, color, instructions, brief, avatar, model, effort, workDir, agentPreset, section, sectionId })` —— **显式列举字段，`body.projectId` 不会透传** |
| `update-bot` | `channel.js:1285-1286` | `rt.updateBot(body.id, body)` —— 整个 body 透传 |
| `set-main` | `channel.js:1360` | `rt.setMain` |
| `create-room` | `channel.js:1367-1370` | `rt.createRoom({ members, name, avatar, section, sectionId, admin })` —— 显式列举字段 |
| `update-room` | `channel.js:1373` 起 | 显式列举 `name, avatar, notice, mode, admin, members, add, remove, workDir, extraDirs, permission, section, sectionId` |
| `delete-room` | `channel.js:1467` | `rt.deleteRoom` |
| `section-save` / `section-order` / `section-delete` | `channel.js:1450` / `1458` / `1462` | 分组保存、排序、删除 |
| `pin-order` | `channel.js:788-796` | 置顶排序（注册在 `sidebar` 域） |

前端调用封装：`src/client/team-core/actions.js`，`saveSection` 69 行，`reorderSections` 352，`deleteSection` 354，`createBot` 377，`createRoom` 382，`updateBot` 383。

外部接口（以「用户/外部程序」身份调用，不是 Bot 身份）：`src/host/api/` 统一 API 网关（默认关闭，`127.0.0.1:17830`，Bearer Token），REST 路由 `routes.js:2061`（`bots`）、`2194`（`groups`）；MCP 工具 `api/mcp.js:31-174`（`dsbot_list_bots`、`dsbot_send_to_bot`、`dsbot_read_memory` 等）。

---

## 3. 链路二：Bot 间消息、派活、花名册查询与记忆读写的鉴权入口

### 3.1 调用者识别

- `callerBot = exec => rt.botOf(rt.selfOf(exec.agent?.id))`（`tools.js:238`）。
- 调用发生在群聊中时：`rt.groupOwners.get(sessionId)?.roomId`（`tools.js:246-248 callerRoom`）。

### 3.2 团队工具入口一览（`src/host/tools.js`，另注明者除外）

| 工具 | 定义行 | execute 起始 | 关键判定行 | 现有权限规则 | 隔离改造关注点 |
|---|---|---|---|---|---|
| `list_bots` | 320-321 | 328 | `self` 330；`listScope` 305-318；`visibleRooms` 285；`teamNames` 286；`botLine` 296 | 列出**全部** Bot；群聊只列 Main Bot 或自己所在的群 | 需按项目过滤 Bot 与群；错误信息 `No Bot named X. Team: <全队名单>` 会泄露名单 |
| `delegate_work` | 928-929 | 951 | 发送者 953；目标 955-956；群内分支 1006 起；`groupRefusal` 370-374；`dispatchDelegation` 593 | 任何 Bot 可派给任何 Bot；群内只能派给群成员 | 跨项目派活；`deliver_to: 'user'`；目标不存在时的全队名单 |
| `ask_back` | 1062-1063 | 1070 | 1072 | 在已有工作上向派活方提问 | 属于既有工作链路的回传 |
| `answer_work` | 1141-1142 | 1149 | 1151 | 回答 ask_back | 同上 |
| `cancel_work` | 1259-1260 | 1267 | 1269 | 取消自己派出的工作 | 同上 |
| `note_bot` | 1322-1323 | 1330 | 发送者 1332；群内拒绝 1334-1335；目标 1336-1337；`sendSilentNote` 444 | 任何 Bot 可给任何 Bot 留静默便条 | 跨项目记事 |
| `stop_bot` | 1359-1360 | 1367 | 1370 仅 Main Bot；目标 1371-1372 | 仅 Main Bot | 项目级 Chief 是否可用、范围 |
| `create_bot` | 1423-1424 | 1438 | 1440 仅 Main Bot；调用 `rt.createBot` 1450 | 仅 Main Bot | 项目级 Chief 在本项目建 Bot |
| `update_bot` | 1458-1459 | 1475 | 1480-1482 只能改自己，Main Bot 可改他人 | 自己 / Main Bot | 项目级 Chief 改本项目成员；禁止 Bot 自行改 `projectId` |
| `create_group` | 1639-1640 | 1652 | 1654-1655 仅 Main Bot；`resolveBots` 1628 | 仅 Main Bot | 项目级 Chief 建本项目群；成员项目一致性 |
| `update_group` | 1674-1675 | 1691 | 1693-1696；`pickRoom` 288-293 | Main Bot 可改任何群；群 admin 可改本群 | 拉人时成员项目一致性；项目级 Chief 权限 |
| `group_todo` | 1796-1797 | — | — | 群成员 | 通过群成员资格间接隔离 |
| `delete_group` | 1854-1855 | 1858 | 1861-1863 仅 Main Bot | 仅 Main Bot | 项目级 Chief 删本项目群 |
| `post_to_group` | 1871-1872 | 1881 | 1883-1886；`pickRoom` | Main Bot 可发任何群；其他只能发自己所在群 | 跨项目发群消息 |
| `group_relay` | `groups.js:8789` | 8795 | 群 relay 会话专用 | — | 群内部机制 |
| `read_group_chat` | `groups.js:9125` | 9134 | 9136-9139 | Main Bot 可读任何群；其他读自己所在群 | 跨项目读群 |
| `bot_remember` | `memory.js:2949` | 2963 | `writeContext` 2919-2927 → `writeDenied` 1347-1352 | 见 3.3 | 跨项目写记忆 |
| `bot_forget` | `memory.js:2989` | 3000 | 同上 | 同上 | 同上 |
| `bot_recall` | `memory.js:3027` | 3035 | `readScopes` 3014-3022 | 见 3.3 | 跨项目读记忆 |

另外：`schedules.js:362 group_schedule_create`、`tasks.js:118 group_task`、`goals.js:884 group_goal` 都是群内工具，作用域限定在调用所在的群，项目隔离可由「群成员资格 + 群的 projectId」间接保证，但仍建议纳入统一拦截器的检查表。

### 3.3 记忆权限现状（`memory.js:1326-1331` 注释与 1347-1352）

- Bot 可读写自己的记忆、读团队记忆；Main Bot 与群 admin 可写团队记忆；**Main Bot 可读写每个 Bot 的记忆**；群成员在该群会话中可读写群记忆。
- `writeDenied`：1350 拒绝写私密 Bot 的记忆；1351 非 Main Bot 不能改其他 Bot 的记忆。
- `readScopes`：3019-3020 **只拦截读取私密 Bot**；也就是说，普通 Bot 指名 `scope: "<另一个 Bot 名>"` 时可以读对方记忆。这是项目隔离必须补上的读路径。
- 团队记忆（`memory/team/`）所有 Bot 都会读到，是天然的跨项目信息通道（见边界问题 B6）。

### 3.4 统一拦截点：`tools/execute`

DS-Bot 多个模块通过 cordis 的 `tools/execute` 瀑布事件拦截工具调用，监听器可以在 `next()` 之前拒绝（抛错），也可以在 `await next()` 之后改写结果：

- `privacy.js:6714`：`ctx.on('tools/execute', async (exec, next) => {...})`，6754 行 `const result = await next()` 后检查/改写结果 —— 证明可以做「先拦截、后过滤」。
- 其他例子：`tools.js:1509`、`extra-folders.js:66`、`schedules.js:924`、`secrets.js:2256`、`side-app.js:482`。
- `exec.name` 是工具名，`exec.arguments` 是参数，`exec.agent?.id` 是调用会话。

**设计含义**：新模块 `src/host/projects/guard.js` 注册一个 `tools/execute` 监听器，即可覆盖上表全部入口，**无需逐个修改 tools.js**；只有需要改变输出内容的地方（`list_bots` 的列表、各工具「目标不存在」时回显的全队名单）才需要内联钩子或结果改写。实施阶段 2 第一步要写一个探针测试，确认：① 团队工具（按会话作用域注册，`tools.js:2645-2656` `agent.ctx.tools.register(def)`）的调用会经过 host 级 `tools/execute`；② 结果对象中字符串值所在字段（`result.value` / `result.content`）。若 ① 不成立，则退回到逐工具 1～2 行内联钩子方案（清单见 8.2 备选列）。

### 3.5 其他可能绕过工具入口的路径（需在阶段 2 核查）

- 用户在界面里 @某个 Bot、把 Bot 拉进群：这是**用户本人**的操作，用户是全局管理者，不属于 Bot 间隔离范围；但界面应提示/阻止把不同项目的 Bot 拉进同一个项目群（数据一致性）。
- 外部 API / MCP（`src/host/api/`）以 token 持有者身份操作，视为用户代理，默认不受 Bot 间隔离约束。
- 定时任务、IM 渠道触发的 Bot 行为最终仍通过团队工具执行，会被统一拦截器覆盖；阶段 2 需用测试确认。
- 结果回传：`delegate_work` 的结果沿工作链自动回到派活方。若事后修改了某 Bot 的项目归属，已在途的跨项目工作仍可能回传（见 B7）。

---

## 4. 链路三：侧边栏 Bot 列表与群聊列表的渲染及折叠状态持久化

| 内容 | 位置 | 说明 |
|---|---|---|
| 侧边栏主组件 | `src/client/sidebar.js:789` `export function TeamSidebar(props)` | 读取 `useRoster`、`useUi` |
| 侧边栏挂载 | `src/client/index.js:1103-1108` `SidebarSeat` → `h(TeamSidebar, ...)` | 注册到 `sidebar.workspaces` 插槽 |
| 条目排序 | `src/client/sidebar-order.js:5` `orderedTeamEntries(roster, updatedAtOf)` | 合并 bots（排除首个 Main Bot）、rooms、agents，按活动时间排序，传入 `sections` |
| Bot 行 / 群聊行 | `sidebar.js:113` `BotRow`、`sidebar.js:236` `RoomRow`（均未导出） | 行组件 |
| 条目渲染分派 | `sidebar.js:399-416` `renderSidebarEntry` | 按 `kind` 选择 BotRow/RoomRow/AgentRow |
| 分组块 | `sidebar.js:439` `SectionBlock`（memo） | 折叠动画、懒卸载（445-459）、折叠时头像堆叠（529） |
| 读取分组与折叠覆盖 | `sidebar.js:800-801` `renameSection`、`sectionFolds`；`834-840` 合并折叠状态 | `sectionCollapsed` 定义于 `src/client/sources.js:44`：`sectionFolds?.[section.id] ?? section.collapsed` |
| 未分组条目 | `sidebar.js:842-845` `ungrouped` | `order.filter(entry => !entry.item.sectionId || !sectionSet.has(entry.item.sectionId))` |
| 分组内条目 | `sidebar.js:846-856` `entriesBySection` | 按 `sectionId` 归类 |
| 列表容器 | `sidebar.js:1551-1552` `className: 'bt-list'` | |
| 主 Bot 行 | `sidebar.js:1564` | 列表顶部固定显示首个 Main Bot |
| 未分组区渲染 | `sidebar.js:1565-1573` | |
| 分组区渲染 | `sidebar.js:1574-1589` `sections.map(section => h(SectionBlock, {...}))` | **项目容器区建议插在 1589 行之后、列表容器结束之前** |
| 折叠状态保存（前端） | `sidebar.js:531` `actions.saveSection({ id, collapsed: !section.collapsed })` | |
| 折叠状态保存（动作层） | `src/client/team-core/actions.js:69-105` `saveSection` | 乐观更新 `ui.sectionFolds`，再调 `section-save` |
| 折叠状态保存（后端） | `channel.js:1450-1457` `section-save` → `roster.js` `saveSection`（1204 行定义，1215-1217 处理 `collapsed`） | 持久化到 `state.json` 的 `sections[].collapsed` |
| 快捷键可见目标 | `src/client/shortcuts-model.js:844` `visibleSidebarTargets`，870 跳过折叠分组 | 项目容器折叠后，键盘跳转也应跳过其中条目（可选） |
| 新建 Bot 弹窗 | `src/client/create-bot.js:67` 调 `actions.createBot(createPayload({..., sectionId: start?.sectionId}))`；`create-bot.js` 共 161 行 | 可在项目容器的「新建」中带上 projectId（通过新端点二次归属，避免改 create-bot 通道） |
| 新建会话/群聊弹窗 | `src/client/new-chat.js:13` `NewChat({ mode, sectionId, ... })`，97、115 建群时带 `sectionId` | 同上 |
| 右键菜单「移动到分组」 | `src/client/context-menu.js:162-192` `sectionMoveEntry` | 可仿照增加「移动到项目」（在新模块中实现菜单项，或加 1 行插入） |
| 浏览器本地存储键 | `src/client/storage.js` | 若项目折叠状态选择存 localStorage，可在此登记键名（可选） |

现状结论：侧边栏是「首个 Main Bot → 未分组条目 → 各 section 分组」的单层结构。目标结构「上半区全局（含全局 Bot、全局群聊、全局 sections）+ 下半区按项目折叠容器（项目 Bot + 项目会话/群聊）」可以在 `ungrouped` 计算处排除带 `projectId` 的条目，并在分组区之后追加项目容器区，改动集中在 2～3 处。

---

## 5. 链路四：本地开发启动、独立 DSH_HOME / 端口、前端构建与测试

| 项目 | 位置 | 内容 |
|---|---|---|
| 包定义 | `ds-bot/package.json` | `type: module`，`main: plugin.js`，版本 0.4.13 |
| 前端构建 | `npm run build` = `node scripts/build-client.mjs && node scripts/build-link.mjs` | 入口 `src/client/index.js`（`build-client.mjs:31`），产物 `client.js`，头部注明「Do not edit by hand」（`build-client.mjs:60`） |
| 构建一致性检查 | `node scripts/build-client.mjs --check` | 产物与源码不一致时退出码 1（`build-client.mjs:4、136`）；`npm test` 也会检查产物是否过期 |
| 单元测试 | `npm test` = `node --import ./test/harness-resolve.mjs --test --test-timeout=120000 --test-force-exit "test/*.test.js"` | Node 内置 test runner；`ds-bot/test/` 下约 582 个测试文件 |
| Windows 测试 | `npm run test:windows`（并发 2）；`npm run test:windows:shard` | |
| 浏览器测试 | `npm run test:browser` | |
| Lint | `npm run lint`（oxlint） | |
| 测试依赖 | `npm run harness` → `dev/harness`，`@deepseek-ai/dsh 0.2.2-rc.5` | |
| 一键检查 | `npm run check` = `sh dev/check.sh` | unit / build / lint / smoke / web / desktop，`SLOT` 决定端口段 |
| 官方要求 | `CONTRIBUTING.md:158-167` | 在 `ds-bot/` 执行 `npm run build`、`npm test`、`node scripts/build-client.mjs --check`、`npm run lint` |
| CI Node 版本 | `.github/workflows/test.yml:230` | Node 24（本调研环境 Node v24.24.0） |
| Windows 源码启动器 | 根目录 `start.ps1` | 参数 `-DataRoot`（默认 `<repo>/.ds-bot-local`）、`-PrepareOnly`；122-124 行设置 `DS_BOT_HOME=<DataRoot>\data`、`DS_BOT_WORKSPACE=<DataRoot>\workspace`、`DS_BOT_SHELL_DATA=<DataRoot>\shell`，随后 `npm start`（`app/`，Electron 桌面壳） |
| 桌面壳数据目录 | `app/README.md:21-23` | `DS_BOT_HOME` 即桌面版的 `DSH_HOME`；`DS_BOT_SHELL_DATA` 是 Electron `userData` |
| 桌面壳传给 Host 的环境 | `app/src/main.mjs:1006` | `DSH_HOME: places.dataDir`、`DS_BOT_PORT`、`DS_BOT_USER_DSH_HOME` 等 |
| 桌面壳端口 | `app/src/host-port.mjs:30-38` `hostPort(file)`；`main.mjs:649` 文件为 `<userData>/host-port.json` | 端口保存在 shell 数据目录中，空闲则复用，否则另选空闲端口并保存 |
| 单实例锁 | `app/src/main.mjs:394` `app.requestSingleInstanceLock()` | Electron 按 `userData` 区分；`main.mjs:119` `DS_BOT_SHELL_DATA` 可改 `userData` |
| 插件方式（DSH Web） | `README.md:40` | `npx @deepseek-ai/dsh@0.2.2-rc.5 plugin --profile web add ds-bot`，端口由 DSH Web 的 `--port` 决定 |

---

## 6. 目标数据模型与向后兼容

### 6.1 项目元数据：`<DSH_HOME>/bot/projects.json`（新文件，由新模块独占读写）

```json
{
  "version": 1,
  "projects": [
    { "id": "prj-1a2b3c4d", "name": "项目A", "color": "blue", "order": 0, "archived": false, "createdAt": 1766000000000 }
  ],
  "settings": { "chiefToGlobal": "reply-only", "globalBotsInProjectRooms": false }
}
```

- 原子写入（临时文件 + 替换），与 `store.js` 的写法一致；文件不存在视为「没有项目」，行为与原版完全一致。
- `settings` 保存第 7 章边界问题的用户选择，便于不改代码切换策略。
- 是否登记进 `storage-manifest.js`（让隐私防护把该文件列为 host 文件、禁止 Bot 直接读写）：建议登记，属于 1 处新增条目；若不登记，Bot 理论上可能通过文件工具读取项目清单（只泄露项目名，不泄露内容）。列入待确认（B8）。

### 6.2 Bot / 群聊可选字段

| 字段 | 位置 | 取值 | 缺失时 |
|---|---|---|---|
| `projectId?: string` | `state.bots[id]`、`state.rooms[id]` | `projects.json` 中存在的项目 id | 视为第 1 级全局 |
| `projectRole?: 'chief' \| 'member'` | `state.bots[id]` | 项目级角色 | 项目 Bot 默认为 `'member'` |

规则：
- `projectId` 指向不存在或已归档的项目时：按全局处理还是按「孤立项目」处理需定义；建议按**最严格**处理（视为一个没有其他成员的独立项目，只能与全局层按规则交互），并在 UI 标注「项目已删除」。
- 只有**用户**（界面 / 新端点）可以修改 `projectId` / `projectRole`；Bot 通过 `update_bot` 不得修改（与现有 `private`、`agentPreset` 只允许用户修改的做法一致，`roster.js:903-911`）。
- 群聊的 `projectId` 必须与其（项目级）成员一致；全局 Bot 是否可加入项目群见 B3。
- 删除 Bot / 群聊时无需清理，因为字段随记录删除；删除项目时由新模块把成员的 `projectId` 清空或迁移（用户选择）。
- `duplicateBot`（`roster.js:853`）不会复制新字段：由新模块在复制后补齐归属（通过包装 `rt.duplicateBot`，不改 roster）。

### 6.3 为什么不复用 sections

sections 是纯展示分组：任何 Bot 可被 Main Bot 移动（`roster.js:922`），折叠状态与排序都围绕展示设计，且没有权限检查。把权限绑定在展示分组上，会让「拖动分组」变成「改变权限」，风险高。因此项目独立建模，sections 继续只在全局区使用。

---

## 7. 硬隔离规则与权限矩阵（含待确认边界）

记号：G = 第 1 级全局 Bot（`projectId` 为空）；G-Main = 全局 Main Bot；P-Chief(A) = 项目 A 的项目级 Chief；P-Member(A) = 项目 A 的普通项目 Bot；B 表示另一个项目。

### 7.1 权限隔离矩阵（按需求文档推导的默认方案）

| 发起方 ＼ 目标 / 操作 | 发现（list_bots） | 派活 delegate_work / 记事 note_bot | 读对方记忆 | 写对方记忆 | 项目群聊 | 管理（改设置/建删 Bot/群） |
|---|---|---|---|---|---|---|
| G / G-Main → G | ✅ | ✅ | 按原规则 | 按原规则（Main Bot） | 全局群 ✅ | 按原规则 |
| G / G-Main → P-Chief(A) | ✅ | ✅ | 按原规则（Main Bot 可读） | 按原规则 | — | 用户/Main Bot 按原规则 |
| G / G-Main → P-Member(A) | ✅（全局可查看跨项目状态） | ❓**B1** | ❓**B1** | ❓**B1** | ❓**B3** | 用户/Main Bot 按原规则 |
| P-Chief(A) → 同项目 Bot | ✅ | ✅ | ❓**B4**（是否允许读本项目成员记忆） | ❓**B4** | 本项目群 ✅ | 本项目内 ✅（**B4**） |
| P-Chief(A) → G | ✅（可见全局 Chief 作为上行接口）❓**B2** | ❓**B2** 主动发起 or 仅回复 | ❌ | ❌ | 全局群 ❌（建议） | ❌ |
| P-Chief(A) → 项目 B | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| P-Member(A) → 同项目 Bot | ✅ | ✅ | 仅自己（原规则） | 仅自己 | 本项目群（成员）✅ | 仅自己 |
| P-Member(A) → G / P-Chief(A) 以外的全局 Bot | ❓**B2** | ❌（建议只能经本项目 Chief） | ❌ | ❌ | ❌ | ❌ |
| P-Member(A) → 项目 B | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 7.2 需要用户拍板的边界问题

- **B1：全局 Bot 能否直接联系项目普通成员？** 需求只写了全局 Bot「可与……各项目的项目级 Chief 通信」。默认建议：**不允许**直接派活/记事/读记忆项目普通成员，只能通过该项目 Chief 转达；但全局 Bot 在 `list_bots` 中**可以看到**项目成员（「可查看全局与跨项目状态」）。另一选项：允许全局 Bot 直接联系任何项目 Bot。
- **B2：项目级 Chief 能否主动联系全局 Bot？** 选项：(a) 允许主动向全局 Bot（至少全局 Chief）发起派活/记事；(b) **仅允许回复/回传**全局 Bot 发起的工作（`ask_back`、结果回传），不能主动发起；(c) 允许主动联系，但仅限全局 Chief。默认建议 (c)。另外，项目普通成员能否看到全局 Bot 的存在（只读发现）也请一并确认；默认：能看到全局 Chief 的名字，不能联系。
- **B3：项目群聊能否拉入全局 Bot？** 若允许，全局 Bot 在群里能看到项目内容，其他项目 Bot 不会看到；但全局 Bot 可能把内容带到全局。默认建议：**不允许**，项目群只含同一项目的 Bot；跨层级协作通过「全局 Bot ↔ 项目 Chief」私聊完成。反向：全局群聊是否允许加入项目 Bot？默认建议不允许项目普通成员加入，项目 Chief 是否允许待定。
- **B4：项目级 Chief 的管理范围与全局 Main Bot 的关系。** ① 项目 Chief 是否可以使用 `create_bot`/`create_group`/`delete_group`/`stop_bot`/`update_bot`（改他人）——默认：可以，但仅限本项目，且 `create_bot` 创建的 Bot 自动归入本项目；② 项目 Chief 是否本身可以是全局 Main Bot——默认：不可以（Main Bot 保持全局）；③ 全局 Main Bot 若被放入某项目，是否仍保留全局管理权——默认：Main Bot 不允许归入项目。
- **B5：用户本人是否受隔离限制？** 默认：不受限。用户在界面中可查看全部、可把任意 Bot 拉群、可调整归属；隔离只约束 **Bot 之间**。附注：二开版与官方版是否共用同一个 Codex 登录（`CODEX_HOME`）也请确认。
- **B6：团队记忆（`memory/team/`）如何处理？** 它被所有 Bot 读取。默认建议：项目 Bot 可读团队记忆但不可写；项目级内容写入「项目共享记忆」（可作为后续增强，阶段 2 先禁止项目 Bot 写团队记忆，避免跨项目泄露）。
- **B7：变更归属时的在途工作。** Bot 从项目 A 移到项目 B 或全局后，之前建立的跨范围工作结果仍会回传。默认建议：变更归属时取消该 Bot 相关的跨范围未完成工作，或允许其完成但禁止新建。
- **B8：`projects.json` 是否登记到 `storage-manifest.js`**（多改 1 个原生文件，换取 Bot 无法直接读取项目清单）。

---

## 8. 代码物理隔离与极薄钩子设计

### 8.1 新增文件（不触碰原生逻辑）

```
ds-bot/src/host/projects/
  index.js          install(rt)：加载 projects.json、注册通道端点、注册 tools/execute 守卫、注册删除回调、包装 rt.duplicateBot
  store.js          projects.json 原子读写、校验
  model.js          projectOf(bot|room)、roleOf(bot)、scopeKey（''=全局）
  policy.js         纯函数：canDiscover / canSend / canReadMemory / canManage / canJoinRoom，输入双方 scope 与角色，输出允许或拒绝原因
  guard.js          tools/execute 监听器：按工具名分派到 policy；对 list_bots 结果做过滤
  roster-hooks.js   归属写入（用户端点）、归属变更校验（群成员一致性）、duplicateBot 包装
  routes.js         通道端点：projects-list / project-save / project-delete / project-assign / project-reorder
  *.test 对应        ds-bot/test/projects-*.test.js
ds-bot/src/client/projects/
  index.js          导出 ProjectArea、splitByProject、项目管理弹窗
  project-area.js   下半区项目容器列表
  project-block.js  单个可折叠项目容器（项目 Bot + 项目会话）
  project-dialog.js 新建/编辑项目、设置归属与项目角色
  store.js          调用 projects-* 端点、折叠状态
  styles.js         样式（沿用 bt-sec-* 风格）
docs-fork/
  BASELINE.md                 基线 commit、Codex CLI 版本记录
  UPSTREAM_SYNC.md            上游同步合并指引（第 12 章）
start-fork.ps1                二开版独立启动脚本（第 9 章）
```

### 8.2 极薄钩子清单表

| # | 原生文件 | 位置（v0.4.13 行号 / 函数） | 插入内容示例 | 新模块 / 职责 | 阶段 |
|---|---|---|---|---|---|
| H1 | `ds-bot/index.js` | 第 90 行后（import 区末尾） | `import * as projects from './src/host/projects/index.js'` | 装载后端项目模块 | 1 |
| H2 | `ds-bot/index.js` | 第 104 行 `MODULES` 末尾（`localAgents` 之后） | `, projects` | 在 channel 之后安装，此时 `rt.registerChannelRoutes` 已存在（`channel.js:2202`） | 1 |
| H3 | `ds-bot/src/host/roster.js` | `buildBot`，687-705 写入 `state.bots[id]` 处，建议紧跟 699 行 `sectionId` 之后 | `...rt.projects?.botFieldsOnCreate?.(options, copyOf),` | `roster-hooks.js`：创建时写入 `projectId`/`projectRole`（含复制继承） | 1 |
| H4 | `ds-bot/src/host/roster.js` | `buildRoom`，1525-1537 写入 `state.rooms[id]` 处，建议紧跟 1530 行 `sectionId` 之后 | `...rt.projects?.roomFieldsOnCreate?.({ section, sectionId, members: live, createdBy }),` | 建群时确定群的 `projectId` 并校验成员一致性 | 1 |
| H5 | `ds-bot/src/host/channel.js` | `create-bot`，1282 行参数对象内 | `, projectId: body.projectId, projectRole: body.projectRole` | 让界面新建 Bot 时可直接指定项目（可选；也可建后调用 `project-assign`） | 1/3 |
| H6 | `ds-bot/src/host/channel.js` | `create-room`，1369 行参数对象内 | `, projectId: body.projectId` | 同上，针对群聊 | 1/3 |
| H7 | `ds-bot/src/host/tools.js` | `list_bots` execute，330 行 `const self = ...` 之后 | `const scope = rt.projects?.listScopeFor?.(self)` 并在 305 `listScope` 结果处过滤，或由守卫在 `next()` 后过滤 | `guard.js`：按发起方过滤可见 Bot/群 | 2 |
| H8 | `ds-bot/src/host/tools.js` | `teamNames`，286 行 | `const teamNames = () => Object.values(state.bots).filter(b => rt.projects?.visibleTo?.(currentSelf, b) ?? true).map(...)`（需把 self 传入） | 防止「目标不存在」错误回显全队名单 | 2 |
| H9 | `ds-bot/src/host/tools.js` | 956、1337、1372 行等内联的全队名单 | 改为调用经过滤的名单函数 | 同上 | 2 |
| H10 | `ds-bot/src/host/memory.js` | `readScopes`，3019-3021 私密检查之后 | `const deny = rt.projects?.denyMemoryRead?.(botId, scope); if (deny) return { error: deny }` | 项目记忆读隔离（若统一守卫无法可靠改写，则用此内联钩子） | 2 |
| H11 | `ds-bot/src/host/memory.js` | `writeDenied`，1350 行之后 | `const deny = rt.projects?.denyMemoryWrite?.(botId, scope); if (deny) return deny` | 项目记忆写隔离；`writeDenied` 同时被 `writable`（1314-1321）调用，覆盖排队后执行的写入 | 2 |
| H12 | `ds-bot/src/host/roster.js` | `updateRoom`/`planRoomChange`，1567-1568 计算新成员之后 | `rt.projects?.checkRoomMembers?.(room, members, actorId)` | 防止把其他项目 Bot 加入项目群（用户操作也校验一致性） | 2 |
| H13 | `ds-bot/src/client/sidebar.js` | 第 9 行后 | `import { ProjectArea, splitByProject } from './projects/index.js'` | 装载前端项目模块 | 3 |
| H14 | `ds-bot/src/client/sidebar.js` | 842-845 `ungrouped` 与 846-856 `entriesBySection` | 过滤条件追加 `&& !splitByProject.isProjectEntry(entry)` | 项目条目不出现在全局区 | 3 |
| H15 | `ds-bot/src/client/sidebar.js` | 1589 行 `sections.map(...)` 结束之后 | `h(ProjectArea, { roster, order, rowProps, markedUnread, renderEntry: renderSidebarEntry, wide: wideContent })` | 渲染下半区项目容器 | 3 |
| H16 | `ds-bot/src/client/index.js`（可选） | 样式汇总处 | 引入 `projects/styles.js` | 若样式改为由 sidebar.js 引入则可省去 | 3 |
| H17 | `ds-bot/src/client/context-menu.js`（可选） | 162 行 `sectionMoveEntry` 处 | 追加新模块提供的「移动到项目」菜单项（1 行） | 归属配置入口 | 3 |
| H18 | `ds-bot/src/host/storage-manifest.js`（可选，B8） | bot-home 条目区 | 新增 `projects.json` 条目 | 防止 Bot 直接读取项目清单 | 1 |

说明：
- `delegate_work`、`note_bot`、`stop_bot`、`create_bot`、`update_bot`、`create_group`、`update_group`、`delete_group`、`post_to_group`、`read_group_chat`、`ask_back`、`answer_work`、`cancel_work` 的**拒绝型**鉴权，默认由新模块的 `tools/execute` 守卫完成，**不改 tools.js**。若阶段 2 探针证明守卫覆盖不到，则在各工具 execute 开头（如 `delegate_work` 957 行之后、`note_bot` 1338 行之后）各加 1～2 行 `rt.projects?.denySend?.(...)`，届时 tools.js 的钩子数增加约 10 处。
- `view()`（`channel.js:560`）无需修改：Bot/群聊以 `...bot` / `...room` 展开，新字段自动下发；项目列表由新端点 `projects-list` 单独提供。
- 归属修改：新端点 `project-assign` 直接修改 `state.bots[id].projectId` 并 `rt.save()`，不改 `updateBot`；同时拒绝 Bot 通过 `update_bot` 传入这些字段（守卫检查 `exec.arguments`）。

统计（默认方案，含可选项）：**原生文件 8 个**（index.js、roster.js、channel.js、tools.js、memory.js、sidebar.js、client/index.js、storage-manifest.js；若右键菜单也加入则 9 个），**插入点约 18～24 处**，核心逻辑文件每处 1～3 行。

---

## 9. 运行环境物理隔离（Windows）

已知路径：
- 二开源码：`I:\GameDesignHarness\DS-Bot`
- 二开版独立数据：`I:\GameDesignHarnessWork`（空目录）
- 共享资产：`I:\GameDesignBot`（`bots/`、`projects/`、`project-packs/`、`common/`、`knowledge/`、`BOT_TEAM_SPEC.md`）
- 官方原版数据：`C:\Users\Administrator\.dsh\profiles\desktop`（二开版不得读写）

原则：
1. 二开版使用独立 `DS_BOT_HOME`（= 桌面版 `DSH_HOME`）和独立 `DS_BOT_SHELL_DATA`。后者决定 Electron `userData`（`main.mjs:119`），从而决定单实例锁（`main.mjs:394`）与 `host-port.json`（`main.mjs:649`），两套可以同时运行且端口互不冲突。
2. 团队工作区 `DS_BOT_WORKSPACE` 也放在独立目录；共享资产 `I:\GameDesignBot` 不作为 DSH_HOME，只作为 Bot 的工作目录 / 额外目录（Bot 设置中的 `workDir` / `extraDirs`）引用，或由 Bot 按路径读取。
3. 不设置或显式覆盖任何指向 `C:\Users\Administrator\.dsh` 的变量。

新增脚本 `I:\GameDesignHarness\DS-Bot\start-fork.ps1`（草案）：

```powershell
# 二开版 DS-Bot 独立启动：与官方原版完全隔离
$ErrorActionPreference = 'Stop'
$root = 'I:\GameDesignHarnessWork\fork-desktop'
$env:DS_BOT_HOME       = Join-Path $root 'data'       # 二开版 DSH_HOME
$env:DS_BOT_WORKSPACE  = Join-Path $root 'workspace'  # 二开版团队工作区
$env:DS_BOT_SHELL_DATA = Join-Path $root 'shell'      # 独立 Electron userData → 独立单实例锁与端口
Remove-Item Env:DSH_HOME -ErrorAction SilentlyContinue
foreach ($p in $env:DS_BOT_HOME, $env:DS_BOT_WORKSPACE, $env:DS_BOT_SHELL_DATA) { New-Item -ItemType Directory -Force $p | Out-Null }
if ($env:DS_BOT_HOME -like 'C:\Users\Administrator\.dsh*') { throw 'Refusing to use the official data directory' }
Set-Location 'I:\GameDesignHarness\DS-Bot'
powershell -ExecutionPolicy Bypass -File .\start.ps1 -DataRoot $root
```

说明：`start.ps1` 会把 `-DataRoot` 展开为 `<DataRoot>\data|workspace|shell` 并覆盖上述三个变量（`start.ps1:15-17、122-124`），所以直接 `.\start.ps1 -DataRoot I:\GameDesignHarnessWork\fork-desktop` 即可；脚本额外做了官方目录防呆检查。若希望直接使用题目中给出的 `I:\GameDesignHarnessWork\dsh-home` 作为 `DSH_HOME`，可改为 `-DataRoot I:\GameDesignHarnessWork`，此时数据位于 `I:\GameDesignHarnessWork\data`；或在 `start.ps1` 之外直接以桌面壳所需环境变量启动（需在实施时验证）。

端口：桌面壳自动挑选并保存端口（`host-port.mjs`），独立 `DS_BOT_SHELL_DATA` 即得到独立端口；如需固定端口，可预先写入 `<shell>\host-port.json`，例如 `{"port":17990}`（实施时验证该文件格式）。若改用 DSH Web 插件方式运行，则设置 `$env:DSH_HOME='I:\GameDesignHarnessWork\dsh-home'` 并以 `--port <独立端口>` 启动。

外部 API 网关默认端口 `17830`（`src/host/api/index.js:2`），默认关闭；若两套都开启，需要在二开版设置中改为其他端口。

隔离验证清单：
- 启动二开版后，`C:\Users\Administrator\.dsh\profiles\desktop` 的修改时间不变；
- 二开版 `projects.json`、`state.json` 只出现在 `I:\GameDesignHarnessWork\...\data\bot`；
- 两套同时运行，窗口与端口互不影响；
- 二开版 Bot 能读取 `I:\GameDesignBot` 资产。

---

## 10. 分阶段实施计划

### 阶段 1：后端 projects 元数据与可选字段
1. 建分支（第 1 章），记录基线与 Codex 版本。
2. 新建 `src/host/projects/`，实现 `projects.json` 读写、项目增删改查、归属分配。
3. 钩子 H1、H2（装载模块）；H3、H4（创建时写入可选字段）；可选 H5、H6、H18。
4. 注册删除回调 `rt.onBotDelete` / `rt.onRoomDelete`（`roster.js:2250、2261`），包装 `rt.duplicateBot`。
5. 通道端点：`projects-list`、`project-save`、`project-delete`、`project-assign`、`project-reorder`（经 `rt.registerChannelRoutes('projects', ...)`）。
6. 测试：新文件读写、缺失 `projects.json` 时行为等同原版、旧 `state.json` 无新字段时全部视为全局、重启后字段保留。
7. 验证：`npm test`、`npm run lint`。

### 阶段 2：硬隔离鉴权 + 单元测试
1. 探针测试确认 `tools/execute` 覆盖团队工具及结果结构（3.4）。
2. 实现 `policy.js` 纯函数，严格按第 7 章用户确认后的矩阵。
3. 实现 `guard.js`：按工具名分派；拒绝时返回明确原因（不泄露不可见 Bot 的名字）。
4. `list_bots` 过滤与名单脱敏（H7-H9）；记忆读写（H10-H11）；群成员一致性（H12）。
5. 单元测试矩阵：每个发起方角色 × 每个目标 × 每个工具，覆盖允许与拒绝；覆盖在群聊会话中调用、`deliver_to: 'user'`、目标不存在、归属变更后在途工作。
6. 回归：`npm test` 全量通过，确保未配置项目时与原版行为一致。

### 阶段 3：前端两级侧边栏 + 项目配置 + 构建验证
1. 新建 `src/client/projects/`：项目容器、折叠、项目内 Bot/会话列表、新建项目、归属与项目角色设置。
2. 钩子 H13-H15（sidebar.js），可选 H16、H17。
3. 折叠状态：优先存后端 `projects.json` 的项目级 `collapsed`（新端点），与原生 sections 的做法一致；也可存 localStorage（按窗口来源隔离，天然不与官方版冲突）。
4. `npm run build` 重新生成 `client.js`，`node scripts/build-client.mjs --check`，`npm test`，`npm run lint`；不手改 `client.js`。
5. 在隔离环境（第 9 章）启动，人工检查：上半区全局、下半区项目容器、折叠、创建项目、移动归属、原有功能（记忆面板、show_view、审批、Codex CLI）正常。

---

## 11. 风险

- `tools/execute` 是否覆盖会话作用域注册的团队工具，需要实测；不成立则钩子数增加。
- `list_bots` 输出是拼接文本，守卫在结果后过滤需要按行解析；更稳妥的是内联过滤（H7）。
- 上游若重构 `channel.js` 端点注册方式或 `sidebar.js` 结构，钩子位置会变化，需按函数名重新定位。
- 上游自动更新功能（`src/host/update.js`、桌面壳更新）可能把二开版替换为官方版本：二开版应关闭自动更新或仅从 Fork 更新（实施时核查）。

---

## 12. 《上游同步合并指引》（初版）

1. `git fetch upstream --tags`，查看 `git log --oneline 9f5c1ee..upstream/main`。
2. `git switch -c merge/upstream-<版本> feat/project-scope`，`git merge upstream/main`（不要 rebase 已推送分支）。
3. 冲突处理：`ds-bot/client.js` 是生成文件，冲突时任取一边，随后 `npm run build` 重新生成。
4. 逐项核对钩子清单（8.2）：H1-H18 是否仍存在、是否仍位于对应函数内；用 `git diff fork-base/v0.4.13 upstream/main -- ds-bot/index.js ds-bot/src/host/roster.js ds-bot/src/host/channel.js ds-bot/src/host/tools.js ds-bot/src/host/memory.js ds-bot/src/client/sidebar.js` 检查上游是否改动了钩子所在函数。
5. 检查上游是否新增了 Bot 间通信工具或新的记忆读写路径（`grep -rn "teamTools.push" ds-bot/src/host`），如有则加入 `guard.js` 的工具表并补测试。
6. 检查 `state.json` 迁移是否开始剥离未知字段（`store.js` 迁移段）。
7. 验证：`cd ds-bot && npm ci && npm run harness && npm run build && node scripts/build-client.mjs --check && npm test && npm run lint`，Windows 上用 `npm run test:windows`。
8. 在隔离环境启动，执行第 9 章隔离验证清单与阶段 3 人工检查。
9. 通过后把 `merge/upstream-*` 合回 `feat/project-scope`，更新 `docs-fork/BASELINE.md`。
