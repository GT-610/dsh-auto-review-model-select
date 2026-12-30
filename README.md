[English](README.en-US.md)

# dsh-auto-review-model-select

让 DeepSeek Harness 的「自动审查」按版本各取所需：0.4.0 上可改用指定模型并修正不合规的裁决输出；0.4.1 起审查模型交给 DSH 原生设置，本插件只负责让「拒绝」带上一句理由。

## 为什么需要

DSH 的 Auto review 是模型授权门。0.4.0 线**逐调用**审查：每次工具调用执行前，都会用当前 agent 最近一次请求的 provider/model 再问一次模型。它有两个硬约束：

- **路由跟随主模型**：0.4.0 的 reviewer 读的是当前请求的 provider/model，插件可以在请求层覆盖它；0.4 起 DSH 也有辅助模型设置，0.4.1 起本插件不再覆盖。
- **协议很窄**：0.4.0 的回复必须是「0..n 个 reasoning 块 + 恰好 1 个 text 块」，text 里是六种合法 JSON 形状之一，且 finish 必须是 `stop`。通用模型经常带前后缀、代码围栏、给 `allow` 加 `reason`，或输出被 `max-tokens` 截断——这些都会变成 `AUTO_REVIEW_FAILED`，**调用被拦下且不会重试，也不会转人工**。0.4.1-alpha.1 起 DSH 改用 `verdict` 工具调用并按整段回复审查，校验、重试与失败后转人工都由 DSH 自己负责。

这个插件在 0.4.0 上解决第二类问题；在 0.4.1 及更高版本上，审查模型选择与输出处理都交给 DSH，本插件只保留拒绝理由追问。

## 它做什么

1. **换审查模型（仅 0.4.0）**：把 `auto-review` 请求重新派发到你指定的 provider/model（留空则跟随主模型）。
2. **格式提醒（仅 0.4.0）**：在 reviewer 的 system prompt 末尾再强调一次 JSON 协议；0.4.1 起提示词和 verdict 工具 schema 由 DSH 管理，插件不改写。
3. **修复输出（仅 0.4.0 的 JSON 协议）**：在流层面把回复归一化——容忍夹叙、代码围栏、多余 `reason`、`low + deny`、`high + allow`、`max-tokens` 截断、甚至被写成 tool call 的裁决。
4. **失败兜底（仅 0.4.0 的 JSON 协议）**：确实读不出裁决、或审查请求本身就没成功（限流、连接中断）时，默认降级为 `medium + deny`，在 `ask` 审批策略下变成一次普通审批弹窗，而不是让工具调用直接失败。审查器不可用只影响这一次裁决，不会把整轮工具调用全部拦下。0.4.1 起这些由 DSH 自己处理，插件原样透传裁决流。
5. **拒绝理由**：你拒绝一次工具调用后，插件追问一句「为什么」，答案会作为上下文进入模型下一步——和那条 `the user rejected tool "bash"` 报错一起被读到，而不是让模型自己猜。

在 DSH 0.4.1 及更高版本上，请在 DSH 的自动权限模式设置里选择审查模型和推理强度。本插件的路由、`repair`、`hint`、`retry`、`fallback` 配置会被忽略，设置页只保留插件总开关和拒绝理由开关，并提示到 DSH 原生设置里配置审查模型。

## 拒绝理由

审批的答复词表是封闭的：answerer 只能返回 `allowed-once`、`rejected`、`cancelled`、`unavailable`，而 `dsh-tools` 把 `rejected` 变成一句固定的 `the user rejected tool "<name>"`。所以「拒绝」本身带不了任何文字，模型看到的只有一个「不」，下一步的方向全靠猜——猜错了就整轮跑偏。

插件在 `approval/request` waterfall 前面挂一层（`prepend`），因此它包住浏览器那张审批卡：

1. 你在审批卡上点「拒绝」；
2. 插件在工具调用真正被结算**之前**，通过 `userQuestions` 追问一句「为什么拒绝这次调用？」；
3. 你输入理由（或直接留空跳过）；
4. 理由被 `agent.inject()` 成一条 `notice` 形式的上下文，进入模型下一步；随后拒绝照常结算。

审批卡上那句理由会以引用块出现在问题上方：自动审查给出的拒绝原因、sandbox 提权说明都在里面。审批卡答完即收起，`approval/asked` 只是审计日志、不会渲染成对话行，不复述就等于彻底丢了。引用只用于展示——它不改变答案，也不会进入注入给模型的上下文。

时序是这件事的关键：问题在拒绝结算前问完，理由和那条报错落在同一份请求里。事后再补理由没有意义——模型那时候已经按「不」走过一步了。

提问**不设时限**：写到一半被打断的理由等于没写，所以只有你提交、点「跳过」、或取消这一轮才会结束。跳过、没有答案渠道、或者调用来自 subagent 时，都按普通拒绝结算，绝不影响决定本身。

## 安装

需要 DSH `0.4.0-rc.1` 到 `0.4.1-alpha.1`；更低版本不再支持，`0.5.0` 起未验证。构建和测试需要 Node.js `^24.22.3 || >=26.13.1`。

从 npm 安装：

```sh
dsh plugin --profile <profile> add dsh-auto-review-model-select
```

也可以直接从 GitHub 安装：

```sh
dsh plugin --profile <profile> add github:GT-610/dsh-auto-review-model-select
```

也可以克隆后安装本地目录：

```sh
git clone https://github.com/GT-610/dsh-auto-review-model-select
dsh plugin --profile <profile> add /path/to/dsh-auto-review-model-select
```

装好后重启 DSH。`dist/` 随仓库提交，从 git 安装无需放行构建脚本；本地包也可以在「设置 → 插件」里安装。

安装后，设置位置：**设置 → 插件 → 自动审查模型 → 配置**。

### 本地开发

```sh
pnpm install
pnpm build       # 改了源码后重建 dist/
```

把仓库链接进 profile 的 `node_modules`：

```sh
# macOS / Linux
ln -s "$PWD" ~/.dsh/profiles/<profile>/node_modules/dsh-auto-review-model-select
```

```powershell
# Windows
New-Item -ItemType SymbolicLink -Path "$env:USERPROFILE\.dsh\profiles\<profile>\node_modules\dsh-auto-review-model-select" -Target (Get-Location)
```

之后运行 `pnpm dev`（`tsdown --watch`）。客户端改动刷新页面即可；Host 半边（`src/index.ts`、`src/repair.ts`、`src/reason.ts`）改动需要重启 DSH。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `provider` | `""` | 审查模型提供方（仅 0.4.0）；留空跟随主模型 |
| `model` | `""` | 审查模型 id（仅 0.4.0）；留空跟随主模型 |
| `reasoningEffort` | `""` | 审查时的推理强度（仅 0.4.0）；留空用模型默认 |
| `hint` | `true` | 0.4.0 是否追加 JSON 格式提醒 |
| `repair` | `true` | 0.4.0 是否归一化 JSON 裁决输出 |
| `retry` | `1` | 0.4.0 完全读不出 JSON 裁决时重问几次（0–2） |
| `fallback` | `"deny"` | 0.4.0 读不出裁决或审查请求失败时：`deny` 转人工审批，`fail` 让调用失败 |
| `askReason` | `true` | 你拒绝一次工具调用后，是否追问一句理由 |

`provider` 和 `model` 要一起填写：只填其中一个时按留空处理（不接管路由，DSH 默认跟随主模型），不会只换一半。在 0.4.0 上本插件填写的 `provider`/`model` 会在请求层覆盖 DSH 设置；0.4.1 起请直接在 DSH 的自动权限模式设置里配置，插件不再覆盖。

设置页的候选列表来自 DSH 的模型目录 `models.catalog`，受支持的两条线都提供它；拿不到时（例如没有 LLM 注册表的 profile）这三个字段退回文本框手填。

也可以直接写在 `cordis.patch.yml` 的插件行里；设置页改的是同一份配置。

设置页是一张自动保存的表单：开关和下拉一改就写入，文本框在离开输入框或按回车时写入，离开页面时也会把没提交的文本写掉——没有「保存」按钮。写入失败时，字段保留你的改动，旁边出现「重试」。字段是 volatile 的，写入后下一次审查即生效，不重启插件。表单里的「启用本插件」是插件自身的行为开关，与插件页右上角那个 bundle 启停相互独立。

## 原理

- 监听 `llm/stream` waterfall，只处理 `purpose === 'auto-review'` 的请求。
- 启动时读取 DSH 版本（Host 取 `profileContext.runtimeVersion`，客户端取 `modules` 里的 boot release）。0.4.1 及更高版本上，审查监听器对所有 `auto-review` 请求直接放行，不改模型、提示词或流；请求里出现 `verdict` 工具时也会放行，作为拿不到版本号时的兜底。
- waterfall 不能原地改请求（gate 传进来的 options 是 deep-frozen 的），所以复制一份重新 `ctx.llm.stream()`；用 `WeakSet` 标记自己派发的请求，避免递归。
- 只有 0.4.0（版本号低于 0.4.1 且请求里没有 `verdict` 工具）的 `auto-review` 请求才会走后面的路由覆盖与 JSON 修复；0.4.1 起连复用同一 `purpose` 和 `verdict` 工具的指令压缩请求也不会被触碰。
- 0.4.0 的 JSON 协议处理：输出侧缓冲文本与 tool-call 参数、原样转发 reasoning/usage、丢弃 text 与 tool 块，最后合成「1 个 text 块 + `stop`」。用的是 gate 自己那套 `BlockAssembler` 能接受的形状。
- 解析顺序：先整段 `JSON.parse`；失败则扫描文本里平衡的 `{}`/`[]`（代码围栏、夹叙、数组包装都在这一步被顺带容忍），取最后一个合法形状。
- 归一化：`allow` 一律去掉 `reason`；`low + deny` 变 `medium + deny`（保留拒绝）；`high + allow` 变 `high + deny`（fail-closed）。
- 错误处理：provider 报错（限流、连接中断）不是协议问题——没有回复可读，也没有格式可纠，所以不消耗重试，直接走 `fallback`；失败原因会写进审批弹窗。`aborted` 原样透传，因为那是调用方自己取消的，不该在取消之后弹出一个审批框。
- 拒绝理由走另一个方向：`prepend` 的 `approval/request` 监听包住其它 answerer，拿到 `rejected` 后经 `ctx.userQuestions.ask()` 问一句，再把答案用 `agent.inject()` 送进下一步。注入的消息用本插件自己的 source kind（`rejection-reason`）+ `notice` 形式，所以它是一条上下文记录，不是一个会另起一轮的用户消息。

## 已知限制

- 仅 0.4.0 改审查请求的路由与输出处理；0.4.1 起只保留拒绝理由追问，不影响主模型，也不改变 Auto 模式本身的审查范围、沙箱与审批语义。
- 换到另一个 provider 会丢掉审查请求的前缀缓存，长会话下审查成本会上升。
- `run_code` 的审查范围随 DSH 版本而定（0.4.1 起整段程序按一个调用审查），本插件不改变它。
- 0.4.1 起插件完全跳过路由、`hint`、`repair`、`retry` 与 `fallback`；这些配置字段仅为 0.4.0 保留。审查模型选择、标准/严格规则与审计 route 都由 DSH 原生设置负责，不会再出现请求层改派造成的策略错配。
- 0.4.1 起审查器的拒绝是最终结果，不再转成审批卡，因此不会触发“拒绝后追问理由”；该追问只作用于用户实际拒绝的审批请求（例如审查故障后的整次回复确认）。
- 0.4.0 上 `retry` 每次最多追加 2 次审查请求，长会话下会放大审查成本。
- 拒绝理由是**追加的一步**，不是审批卡里的输入框：审批答复的词表封闭，插件没有顺手夹带文字的通道。代价是拒绝后多问一句，可以直接跳过。
- 追问不设超时：不回答、也不跳过时，这次拒绝会一直挂着（这一轮也因此停在那里）。取消这一轮就关掉问题，拒绝随即结算。
- 同一时刻只问一个问题：上一个理由还没答完时，后来的拒绝不再追问，直接按普通拒绝结算。
- 只对带 `callId` 的**工具调用**追问。应用授权、computer-use 授权这类没有关联调用的问题不改写。
- subagent 会话里的拒绝不追问：人工问题必须由 live root 会话持有。
- 追问文案只有中文：Host 侧拿不到浏览器的界面语言，按会话猜语言只会在最需要准确的地方猜错，所以这里只保留一种语言，文本就在 `src/reason.ts` 一个地方。
- 引用的审批理由同理取 `displayReason` 的中文文案，缺失才退到英文、再退到审计英文 `reason`；非中文界面里的引用可能和刚才卡片上的语言不一致。

## 开发

```sh
pnpm install
pnpm check   # 类型检查 + 代码检查 + 构建 + 单元测试 + 产物纯净度 + 语言卡片
pnpm test    # 重新构建客户端产物并跑测试
pnpm switch:dsh 0.4.0-rc.1  # 切换开发依赖到另一条 DSH 线（0.4.0-rc.1 或 0.4.1-alpha.1）
```

`dist/` 随仓库提交，CI 会重新构建并比对，产物漂移直接失败。发布流程与产物约定见 [开发说明](docs/development.md)。

客户端产物只能 `require` 外壳冻结模块表里的模块；`scripts/check-client-purity.mjs` 读取构建结果拒绝越界请求——这类错误不会在类型检查或测试阶段暴露，只会在运行时静默失效。

设置卡片直接使用外壳冻结模块表里的 `@deepseek-ai/dsh-client-ui-primitives`（`SettingsForm`、`Switch`、`Tag`、`Button`），所以它和 DSH 自带插件的表单是同一套组件与尺寸；字段行、下拉框和文本框由插件自己绘制，样式逐条对齐原生字段（见 `src/client/styles.ts`）。测试进程加载不了这个包，`tests/stubs/primitives.mjs` 是它与卡片之间的替身。

## 兼容性

- **支持策略。** 当前 0.4.0 线从选定的下限 `0.4.0-rc.1` 起算（`0.4.0-rc.2` 已发布且在范围内，但因刚发布仍保留上一个 RC 作为下限），下一线 0.4.1 支持到最新构建 `0.4.1-alpha.1`；`engines.dsh` 即 `>=0.4.0-rc.1 <0.5.0-0`。下一线出新构建时，把 compat CI 的目标切到它；当前线补出最后一个 RC、再下一线发布 alpha 后，把下限上调一线并删掉旧线的兼容垫片。这样 `next` 通道的用户有整条线的过渡时间，`alpha` 通道的用户升级也不会撞上未验证的破坏性改动。
- 同一份 `dist/` 支持 DSH `0.4.0-rc.1` 到 `0.4.1-alpha.1`。0.4.0 上插件覆盖审查路由并修复 JSON 协议输出；0.4.1 起插件把所有 `auto-review` 请求交给 DSH（包括模型选择、判断规则、verdict 校验与压缩），只保留拒绝理由追问。客户端按 Cordis 0.4 的 `remote:models` 服务键读取模型目录，并按 boot release 版本决定是否显示旧控件。审批事件与 `userQuestions.ask` 的请求形状未变。CI 对两条线分别验证。
- 在 0.4.0 上，`provider`/`model` 留空时路由由 DSH 决定（例如内置 `auxiliary-model-auto-review` 的设置，默认主模型）；填写这一对时以本插件为准。0.4.1 起统一使用 DSH 的自动权限模式设置。
- 仅改审查请求的路由与输出处理，不改变主模型、Auto 沙箱或审批语义。
- 与 DSH 自带的 `dsh-experimental-auto-review` 配合工作，不替换它。
- 设置页文案提供 en/zh；其余语言回退英文。

## 许可

[MIT](LICENSE)
