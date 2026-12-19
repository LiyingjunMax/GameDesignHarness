# DS-Bot 两级项目隔离：阶段 3 说明

- 机器：RD-20200528DOGH，仓库 I:\GameDesignHarness\DS-Bot，分支 feat/project-scope
- 基于阶段 2 提交 2bc6ba70d。阶段 3 只做本地提交，未 push。提交号见文末。
- 设计文档第 10 章。

## 改动文件

新增 ds-bot/src/client/projects/：
- index.js：前端入口
- store.js：读取 projects-list，保存项目列表与 Bot/群聊归属；侧边栏挂载期间每 5 秒刷新；useProjects 用 useState + useEffect，不用 useSyncExternalStore
- project-area.js：项目区。上半区仍由原生侧边栏显示全局 Bot 与会话；下半区每个项目一个可折叠容器，容器内是该项目的 Bot（项目负责人排在前面并带“项目负责人”标记）和群聊。没有项目时只显示“+ 新建项目”。包含新建项目对话框和管理对话框：重命名、上移/下移、删除项目（成员回到全局）、为每个 Bot/群聊选择所属项目、为项目内 Bot 选择成员/项目负责人。Main Bot 的项目选择被禁用。指向不存在项目的条目归入“已不存在的项目”。
- styles.js：项目区样式

修改：
- ds-bot/src/client/sidebar.js：薄钩子 H13、H14、H15（见下）
- ds-bot/client.js：官方构建重新生成的产物

后端没有改动。折叠状态通过阶段 1 的 project-save { id, collapsed } 写入 projects.json 的项目级 collapsed，没有新增端点。

用户在界面上的操作走通道端点，不受 Bot 隔离规则限制（B5）。

## 前端钩子（sidebar.js 当前行号）

| 钩子 | 行 | 内容 |
|---|---|---|
| H13 | 7 | import { ProjectArea, splitByProject, useProjects } from './projects/index.js' |
| H14 配套 | 843、846、858 | const projectSnap = useProjects()，加入两处依赖数组 |
| H14 | 845、852 | 未分组列表和分节列表排除项目条目 |
| H15 | 1592 | sections.map 之后渲染 ProjectArea |

H16、H17 未使用：样式由 ProjectArea 自行安装，归属设置放在项目管理对话框。

## 构建与测试

- node scripts/build-client.mjs 成功；node scripts/build-client.mjs --check 退出码 0。
- npm run build 会在 build-link.mjs 失败，原因是本机未安装 ../link 依赖，基线 worktree 同样失败，与本阶段无关。
- 相关测试（app-ready、client-bundle、projects-isolation、projects-scope、sidebar-agent-rail、sidebar-approval-status、sidebar-switch、style-debt、ui-architecture-guard）：162 通过，0 失败。
- lint：退出码 0，254 个警告，与前几阶段相同。
- 全量 npm test（test-phase3-final.log）：tests 8469，pass 8337，fail 41，cancelled 41，skipped 50。
  - 阶段 2 最终：tests 8506，pass 8377，fail 39，cancelled 40，skipped 50。
  - 基线：tests 8504，pass 8365，fail 38，cancelled 51，skipped 50。
  - 按测试文件统计，本次失败的文件集合与阶段 2 完全相同（43 个文件）。
  - 按用例名统计，有 5 个用例在阶段 2 日志中没有失败：claude-mcp-no-proxy 2 个、computer “always without a bundle ID”、external-api-stored “stored token target lists fail closed…”、group-restart-replay “image-bearing recovery…”。这 4 个文件在阶段 3 树和基线上各单独重跑两次，全部通过，属于全量并发下的偶发失败，且这些模块与前端项目区无关。
  - 全量测试不是全绿：Windows 上原有的失败仍然存在。

## 阶段 3 引入并已修复的回归

第一次全量（test-phase3.log，fail 52）出现两处阶段 3 回归：
- app-ready.test.js 的侧边栏用例报 useSyncExternalStore is not a function：该测试用的 React 替身没有这个钩子。改为 useState + useEffect 订阅后通过。
- style-debt.test.js：styles.js 使用了 #fff、#d14343 和 4 处 !important。改为 --bt-* 变量并去掉 !important 后通过。
最终全量中这两项均通过，单独重跑也通过。

## 界面检查

在隔离目录 I:\GameDesignHarnessWork\phase3-ui\dsh-home、端口 17991 启动 dsh web，用无头 Chromium（playwright-core）实际打开了界面并截图。这是脚本驱动的浏览器检查，不是人工点击。
已看到：
- 没有项目时显示“+ 新建项目”；新建“Alpha 项目”后下半区出现空项目容器。
- 在管理对话框把 AlphaLead、AlphaHand 分到 Alpha 项目，它们从全局列表移入项目容器；AlphaLead 设为项目负责人后排在前面并显示标记。
- 折叠后成员隐藏，projects.json 写入 collapsed: true；刷新后保持折叠；再次展开写入 collapsed: false。
- 新建第二个项目、上移排序、重命名（Beta 项目 → Beta 改名）生效。
- 删除 Alpha 项目后，AlphaLead、AlphaHand 回到全局列表。
- 修复后的“项目负责人”标记位于名称行右侧，不再压住名称或预览文字。
- 页面无 JS 错误。
未检查：项目内群聊、窄栏（rail）模式、英文界面、原有功能（记忆面板、show_view、审批、Codex CLI）。
官方数据 C:\Users\Administrator\.dsh 的修改时间仍为 2026-12-18 17:17:17，未被触碰。

## 合并指引

I:\GameDesignHarness\上游同步合并指引.md


阶段 3 提交：d4a86157d58d0181926edb5fc29327745cfac1fb（feat(projects): phase 3 two-level sidebar with project containers），工作区干净，未 push。

