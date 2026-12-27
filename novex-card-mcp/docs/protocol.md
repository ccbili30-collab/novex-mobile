# Novex 前端卡公开开发协议（v0.3.39）

适用于 Novex（诺文手机版）的安卓客户端、电脑本机部署版和前端卡测试平台。测试平台使用模拟回复，不访问真实故事、会话设置、语音或绘图服务。协议版本与软件版本独立。

---

## 1. `.novex.zip` 目录规范

```text
my-card.novex.zip
├── structure.json              # 必填：卡片元数据与设定模块树（v2）
├── docs/*.md                   # 可选，须由 contents 引用的设定文本
├── LICENSE / NOTICE            # 可选：开源协议声明
└── stage/                      # 必填：前端卡舞台目录
    ├── index.html              # 必填：页面入口
    ├── initial-state.json      # 可选：初始共享状态（JSON 对象）
    ├── tools.json              # 可选：声明给大模型的语义工具（JSON 数组）
    ├── assets/...              # 可选：图片、字体、音视频、JSON、WASM 等静态资源
    └── ...                     # 可选：Vite / React / Vue / Next.js 静态导出的任意分片目录
```

### 模式自动判定
- **单文件模式**：`stage/` 下仅有 `index.html`（及可选 `initial-state.json` 初始状态、`tools.json` 工具声明）。
- **多文件离线包模式**：`stage/` 下包含其他文件，包括 `assets/*`（素材）、`.js`、`.mjs`、`.css`、`.wasm`、子目录页面等静态资源时，宿主自动将其解压并挂载到每卡独占的离线源（Isolated Origin），支持 ES Module、动态 chunk 与相对/根路径资源加载（如 `./assets/...`、`/_next/...`）。

---

## 2. 硬性体积、文件数与静态门禁

| 门禁项 | 统一阈值 | 说明 |
| :--- | :--- | :--- |
| 单个 `.novex.zip` 压缩包上限 | **128 MB** | 超过 50 兆字节时打包工具给出提醒 |
| 解压后 `stage/` 总大小上限 | **256 MB** | 超限立即中止导入 |
| 解压后 `stage/` 文件总数上限 | **2,000 个** | 防海量零碎文件拖慢导入与删除 |
| 单个文件体积上限 | **32 MB** | 建议大图转 WebP、音频转 MP3/OGG、字体做 WOFF2 子集化 |
| 单文件模式 `stage/index.html` 上限 | **16 MB** | 超过请改用多文件模式 |
| 卡片结构、正文（`.md`）、初始状态和工具定义 | 各 **16 MB** | 连同单文件页面和旧版内嵌图片，合计最多 48 MB（兆字节） |
| 自动忽略项 | `*.map`、`__MACOSX/**`、`.DS_Store` | 打包与解压时自动剔除 |

---

## 3. 离线沙盒、安全区与路由规则

1. **卡片资源离线运行**：宿主强制启用严格离线 CSP（内容安全策略），仅允许加载本卡离线源（`'self'`）及 `data:` / `blob:`；**严禁任何外链 CDN**（Google Fonts、unpkg、jsDelivr、cdnjs、esm.sh）与服务端 `/api/*` 请求。
2. **目录默认页解析**：请求 `/` 映射到 `index.html`；请求 `/foo` 或 `/foo/` 依次尝试 `foo/index.html` → `foo.html`；不存在返回 `404`。
3. **全屏覆盖与安全区避让**：
   - 宿主始终给前端卡 `inset: 0` 全屏视口（非沉浸式由顶/底栏覆盖，不挤压视口）。
   - 宿主通过 CSS 变量注入安全区与软键盘高度：
     - 顶部避让：`var(--nv-safe-top, 0px)`（切勿重复叠加顶距）
     - 底部与软键盘避让：`padding-bottom: calc(8px + max(var(--nv-ime-bottom, 0px), var(--nv-safe-bottom, 0px)))`
   - 仅在运行时检测到 `window.NovexStage` 时隐藏网页端自绘的假状态栏。
4. **输入框常驻**：聊天/交互输入框 DOM 应独立常驻，避免状态刷新时销毁重建导致打字中断。

---

## 4. `window.NovexStage` 公开能力契约（v0.3.39）

宿主在加载入口 HTML 时会自动注入 `window.NovexStage`（无需卡片自行引入外部脚本，也不要依赖 URL query/hash 传参）。完整 TypeScript 类型见 `novex://docs/types`。

- **状态与消息**：
  - `getState()` / `onUpdate(fn)`：获取并订阅最新快照（含 `sessionId`、`sessionContext` 人设与用户身份、`messages` 含 `phase`/`error`/`channelId`/`toolCalls`、`state`、`isStreaming`、`safeArea`）。
  - `send(text, patch?, options?)`：发送消息触发宿主大模型回复；需要限制模型能读取的消息频道时传 `options: { channelId: 'char:<id>', visibleChannels: ['char:<id>'] }`。
  - `patchState(patch)`：更新纯本地共享状态（不触发模型回复）。
  - `stop()` / `exit()`：中止流式生成 / 请求退出舞台。
- **持久化存储（按故事与卡片标识区分）**：
  - `storage.get(key)` / `set(key, value)` / `remove(key)` / `keys(prefix?)` / `clear()`
  - 仅传纯 JSON 值（写入前用 `JSON.parse(JSON.stringify(v))` 剥离 `undefined`）；单键上限 **1,500,000 字节（按 UTF-8 文本编码计）**，超长数据请使用版本化分片原子切换。
- **宿主多模态与会话能力（卡内零配置复用）**：
  - `media.generateImage({ prompt, size? })` → `{ dataUrl?: string }`
  - `voice.synthesize({ text, voiceId? })` → `{ dataUrl?: string; mimeType?: string }`（推荐，拿到 `dataUrl` 转 `Blob` 缓存播放）
  - `voice.speak({ text, voiceId? })` / `voice.stop()`
  - `session.getSettings()` / `session.updateSettings(patch)`
- **导航与外观**：
  - `setCanGoBack(boolean)` / `onBack(fn)`：分级返回（后注册先执行，首个返回 `true` 立即停止冒泡）。
  - `setStatusBarStyle('light' | 'dark')`：同步真机状态栏图标明暗。
  - `assetUrl(path)`：解析卡内静态资源路径。

---

## 5. `structure.json` v2 最小必填结构

```json
{
  "experiment": "novex-content-exchange",
  "version": 2,
  "card": {
    "id": "my-card-id",
    "kind": "WORLD",
    "name": "卡片名称",
    "modules": []
  },
  "contents": {}
}
```

- `contents[refKey]` 可为内联字符串，也可为 `{ "path": "docs/overview.md" }` 指向压缩包内相对路径的 UTF-8 Markdown 文件（禁止绝对路径或 `..`）。

---

## 6. 必须遵守的 6 条实战红线（v0.3.39）

1. **卡内零配置复用宿主能力**：不要让用户在前端卡内填写 API Key、生图密钥或语音密钥；统一调用 `NovexStage.send`、`media.generateImage`、`voice.synthesize`。
2. **严禁跨对话共享本地存储**：不同对话打开同一张多文件卡时共用同一离线 origin，必须以按故事与卡片隔离的 `NovexStage.storage` 为唯一真源，切对话时清理本地 IndexedDB/localStorage 残留。
3. **区分「空存档」与「读取失败」**：`storage.get` 超时或异常时禁止当成空存档清表；写入前剥离嵌套 `undefined`。
4. **严格离线、零外连**：禁止任何外部 CDN 和 `/api/*` 请求。
5. **全屏覆盖 + 宿主安全区**：用 `--nv-safe-top` / `--nv-safe-bottom` / `--nv-ime-bottom` 避让，不重复叠加顶距，宿主环境下隐藏假状态栏。
6. **模型回复与工具去重**：等待 `NovexStage.send` 回复时只匹配本轮新建的 `assistant` 消息，遇到 `phase === 'error'` 立刻报错结束；消费 `toolCalls` 时只消费逐条消息上的 `m.toolCalls`，避免与顶层 `snapshot.toolCalls` 重复执行。
