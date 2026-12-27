# 诺文前端卡开发工具

把它接到支持 MCP（模型上下文协议）的助手，或者用命令直接做卡。四个工具负责创建、检查、打包和本机预览。服务本身只用 Node.js（脚本运行环境）内置能力，不用安装其他依赖。工具版本 0.3.50，兼容 0.3.39 前端卡协议。

- [单独下载工具](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.50/novex-card-mcp-0.3.50.zip)
- [下载测试平台](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.50/Novex-card-lab-0.3.50.zip)或[下载手机版和测试平台合集](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.50/Novex-local-0.3.50.zip)

## 三分钟做一张卡

安装 [Node.js 24（脚本运行环境）](https://nodejs.org/) 后，在含本说明的目录运行。仅使用开发工具也支持 20 及以上版本。

```sh
node test/mcp.test.mjs
node example.mjs
```

第一条启动真实的标准输入输出服务，检查工具和文档，并用临时目录跑完测试。第二条在空的 `harbour`（雾港）目录创建示例，并打印卡包路径。已有同名非空目录时会停止，换个名字用 `node example.mjs my-card` 即可。

打开测试平台所在目录，运行 `node start.mjs --lab-only`，浏览器访问 [本机测试平台](http://127.0.0.1:5175)。把生成的 `.novex.zip`（互动卡包）拖进去，试着发一句话，再在右侧写一句模拟回复。测试页与真实故事、模型配置分开。测试页只模拟消息，不接入付费模型、语音、绘图或真实会话设置。

## 接入助手

找到客户端的本机工具配置，按它的格式填写启动命令 `node` 和 `src/server.mjs`（服务入口）的**绝对路径**。下例供采用 `mcpServers`（协议服务列表）格式的客户端使用。把示例路径换成实际路径，视窗系统可用正斜线，例如 `D:/Tools/novex-card-mcp/src/server.mjs`。

```json
{
  "mcpServers": {
    "novex-card": {
      "command": "node",
      "args": ["/absolute/path/novex-card-mcp/src/server.mjs"]
    }
  }
}
```

如果图形客户端找不到 `node`（运行命令），也填入它的绝对路径。重启客户端，在工具列表中确认能看到以下四项。直接运行服务时它会等候输入，不会弹出网页。

| 工具 | 传什么 | 得到什么 |
| --- | --- | --- |
| `novex_card_init`（创建） | `targetDir` 目标目录，可选 `template` 模板、`cardId` 标识、`cardName` 名称 | 含卡片说明和入口的项目。默认拒绝覆盖非空目录 |
| `novex_card_validate`（检查） | `projectDir` 项目根目录，可选 `stageDir` 页面目录 | 单页或多文件模式、体积、错误和提醒 |
| `novex_card_pack`（打包） | 同上，可选 `outputPath` 输出路径 | 检查通过后生成 `.novex.zip`，默认写到项目根目录 |
| `novex_card_preview`（预览） | `zipPath` 卡包、`htmlPath` 单页、`stageDir` 已构建页面目录三选一 | 将选定内容发送给本机测试页，返回初始化期间收到的错误 |

可以对助手说「在一个新目录做一张叫雾港的互动卡，先看前端卡协议，用单文件模板创建。检查并打包后，送到我已经打开的测试页，汇报页面返回的错误。」

- `single-html`（单页模板）可以直接修改 `stage/index.html`（网页入口）。`multi-file-vite`（多文件构建模板）要先进入新项目运行 `npm install` 和 `npm run build`（安装依赖并构建）。修改源码后重新构建。`stage/` 是构建输出，不要把原稿存进去。
- 预览前打开测试页并保持可见。`control`（预览选项）可传 `{"action":"rotate","landscape":true}`（横屏）或 `{"action":"ime","open":true}`（模拟键盘）。错误列表 `stageErrors` 只代表启动时的观察结果，之后的点击、返回、重载与长时间运行仍要实测。
- `SIMULATOR_OFFLINE` 表示本机服务未连接，`OPEN_LAB_PAGE` 表示尚未打开测试页，`LAB_BUSY` 表示上一次预览还未结束。多个标签页时最新打开的一页接收请求。自定义端口后，在客户端设置 `NOVEX_LAB_URL`（测试页地址），例如 `http://127.0.0.1:5275`。
- 工具以本机账户权限读写文件。仅将可信目录交给助手，发布前查看卡包文件列表。工具会跳过隐藏配置、符号链接、映射文件等内容，不能代替人工检查密钥、素材授权或脚本行为。

## 相关文档

- [前端卡协议](docs/protocol.md)对应 `novex://docs/protocol`（协议资源）
- [接口类型声明](docs/novex-stage.d.ts)对应 `novex://docs/types`（类型资源）
- [助手制作指南](SKILL.md)对应 `novex://docs/skill`（技能资源）
- [Apache License 2.0（阿帕奇第二版开源许可）](LICENSE)
