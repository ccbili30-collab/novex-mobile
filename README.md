# Novex · 诺文手机版

[English（英文说明）](README.en.md) · [下载 0.3.52](https://github.com/ccbili30-collab/novex-mobile/releases/tag/v0.3.52) · [做一张自己的卡](docs/卡面与故事.md)

在安卓手机或自己的电脑上使用诺文，写角色、排卡面、开故事，或在独立测试页里调试互动卡。只做卡、看说明和模拟回复无需模型密钥。真实对话使用你选择的模型服务。

| 想做什么 | 下载 | 怎么开始 |
| --- | --- | --- |
| 在安卓手机上使用 | [直接下载最新版安卓安装包](https://github.com/ccbili30-collab/novex-mobile/releases/latest/download/Novex.apk) | 用手机浏览器打开，安装时无需解压。已有原版请覆盖安装 |
| 在电脑上使用手机版 | [手机版、本机测试平台和开发工具](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex-local-0.3.52.zip) | 解压，在目录里运行 `node start.mjs` |
| 只试卡 | [独立测试平台，含开发工具](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex-card-lab-0.3.52.zip) | 解压，运行 `node start.mjs`，点「试用示例卡」 |
| 给助手加上做卡能力 | [MCP（模型上下文协议）工具和测试](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/novex-card-mcp-0.3.52.zip) | 参考[工具配置](novex-card-mcp/README.md) |
| 先拿一张卡体验 | [雾港来信 · 示例卡](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/harbour.novex.zip) | 不用解压，拖到测试页或从卡册导入 |

## 安卓安装与更新

用系统浏览器下载 [0.3.52 安卓安装包](https://github.com/ccbili30-collab/novex-mobile/releases/download/v0.3.52/Novex.apk)，支持安卓 8.0 及以上。手机上无需电脑或脚本运行环境。安装后打开「我的 → 使用说明书」即可查看第一步。

已有原版时，在「我的 → 关于与更新」点「检查更新 → 软件内更新」，按系统提示确认安装。首次更新如果跳到授权页，允许诺文安装应用后返回。旧版可能需要再点一次「软件内更新」。若发现不了新版，可点本页的下载链接。0.3.52 起，软件内也能直接下载或复制安装包链接。

建议更新前先备份。**请勿卸载旧版。** 若提示签名冲突，请先核对原先安装的版本。单独的「诺文·卡册」测试版与原版不共用存档。

## 在电脑上第一次打开

1. 安装 [Node.js 24（脚本运行环境）](https://nodejs.org/)。下载电脑本机版或独立测试平台，完整解压。它们已经构建好，无需安装前端依赖。
2. 在解压目录打开终端运行 `node start.mjs`。也可以双击 `Start.cmd`（视窗系统）或 `Start.command`（苹果电脑），会尝试自动打开浏览器。系统阻止双击时使用终端命令。
3. 使用近期的 Chrome（谷歌浏览器）或 Edge（微软浏览器）打开[手机版](http://127.0.0.1:5174)或[前端卡测试平台](http://127.0.0.1:5175)。单独测试包只开后一个地址。保持终端运行，按 `Ctrl+C`（中断运行）停止。
4. 打开「我的 → 使用说明书」搜索功能名，也能直接搜「每轮附言怎么使用」「如何开启跨会话记忆」或「怎么接入 MCP（模型上下文协议）」。要收到真实回复，进入「我的 → 模型与联网」添加供应商，核对服务地址、协议、密钥和模型，点「设为当前默认」。备用模型也可能收到本轮内容，服务可能计费。

### 附言和记忆有什么区别

| 使用场景 | 做法 |
| --- | --- |
| 只让这一局每次结尾写日期 | 故事右上角「⋯ → 会话设置 → 模型与注入 → 每轮附言」。填入「结尾另起一行写出故事日期。」返回即保存，清空后下一轮停用。 |
| 让同一张卡开出的新故事都这样写 | 卡片「设定 → 开局规则 → 每轮提醒」。原有故事仍单独设置。 |
| 只想记住本局的线索 | 会话设置的「扮演与卡 → 动态记忆树」可手动记录或设置自动整理间隔。 |
| 想在不同故事里记住喜欢的饮料 | 「我的 → 跨会话记忆 → 新记一条」，写「喜欢白桃茶」，关键词填「点单、饮料」，保存并开启。空关键词表示每轮使用。也可从动态记忆树中挑一条另存。 |

**跨会话记忆默认关闭。** 只用你明确保存的条目，最多 12 条，每条正文 400 字。开启后，符合条件的内容会随本轮对话交给模型。互动舞台故事不使用它。关闭保留条目，删除或关闭不能撤回已经发出的资料。只存在当前设备，不进入备份，恢复备份时开关会关闭。

<p><img src="docs/images/manual.png" alt="搜索每轮附言的说明" width="285"> <img src="docs/images/memory.png" alt="在不同故事里按关键词使用一条记忆" width="285"></p>

## 先试卡，再带进故事

在[本机测试页](http://127.0.0.1:5175)拖入卡包或单页，模拟对话、切换横屏、检查安全区、键盘和报错。重载会保留当前测试进度。测试页不调用真实对话、绘图或语音模型。只启动测试平台用 `node start.mjs --lab-only`。

![独立测试平台中的示例对话](docs/images/card-lab.png)

在手机版的「卡册工坊 → 导入」选择原卡包，点「开始新故事 → 互动」。点画面边缘的「进入沉浸」可以操作被输入栏挡住的控件。**只导入可信卡片**，卡片可以看到故事内容、发送消息和请求已配置的扩展服务。

[测试页说明](docs/lab.md) · [开发工具与助手接入](novex-card-mcp/README.md) · [卡包格式](novex-card-mcp/docs/protocol.md) · [卡片运行原理](docs/stage-bundle-protocol.md)

## 本机资料和更新

- 服务只监听 `127.0.0.1`（本机回环地址）。请勿把端口转发到公网。需要换端口时设置 `NOVEX_PORT`（手机版端口）和 `NOVEX_LAB_PORT`（测试端口），两个端口要不同。工具的 `NOVEX_LAB_URL`（测试页地址）应与终端打印的测试页地址一致。
- 网页版的故事、卡册与设置保存在当前浏览器和网站地址下。多文件卡资源另存于用户主目录的 `.novex-data/bundles/`（卡包目录）。更新前先备份，解压新版到新目录，继续用同一浏览器、地址、端口和用户目录。
- 「我的 → 数据导入与导出」的完整备份可能含**明文密钥和私有对话**，请勿上传分享。另留原卡包。备份不含多文件资源，重导原包会新建卡片，不能自动接回旧互动进度。清除网站数据或卸载应用前先核对备份。
- 本机服务转发浏览器发起的模型请求。远程服务请用 HTTPS（加密网页连接），本机模型也可使用 `http://127.0.0.1:端口`。工具、测试平台与模型供应商可以分别使用。
- 「主动联系」可以保存节奏并手动试发，本版尚无定时唤醒。

## 从源码运行

准备 Git（版本管理工具）、Node.js 24（脚本运行环境）和 pnpm 11（依赖管理器）。在终端执行以下命令，首次运行会按锁文件安装依赖并构建界面。

```sh
git clone https://github.com/ccbili30-collab/novex-mobile.git
cd novex-mobile
node start.mjs
```

拉取更新或改过源码后用 `node start.mjs --build` 重建。请勿把真实密钥写进源码。开发预览可参考 [空白配置](chat-web/.env.example)，浏览器可看见这些值。

### 测试

在仓库根目录运行。网页检查包括工程规则、类型、单元测试和构建。

```sh
pnpm --dir chat-web install --frozen-lockfile
pnpm --dir chat-web run verify
node --test tests/server.test.mjs
node novex-card-mcp/test/mcp.test.mjs
```

若要运行[浏览器端到端检查](tests/browser.mjs)，另装 Chrome（谷歌浏览器），在仓库根目录运行 `npm install --no-save --package-lock=false playwright-core`（浏览器测试工具），然后运行 `node tests/browser.mjs`。测试会启动临时本机服务和模拟模型，使用一次性浏览器资料。

### 安卓构建

使用苹果电脑或 Linux（开源操作系统）上的 Bash（命令解释器），准备上述网页工具、JDK 17（爪哇开发工具包）、Gradle 8.10.2（安卓构建工具）、Android SDK（安卓开发工具包，平台 35 和构建工具 35.0.0）、Python 3（脚本解释器）、rsync（文件同步）和 unzip（解压工具）。设置 `JAVA_HOME`、`ANDROID_HOME`（开发工具目录），确保 `gradle`（构建命令）可用或用 `GRADLE` 指定可执行文件。

```sh
bash android-host/build-apk.sh
```

脚本构建并验证 `Novex-debug.apk`（本地调试安装包）。调试签名属于你的构建环境，不能保证覆盖其他签名的安装包。使用自有签名构建时，在本机设置 `NOVEX_KEYSTORE`（密钥库路径）、`NOVEX_KEY_ALIAS`（签名别名）、`NOVEX_STORE_PASS`（密钥库口令）和 `NOVEX_KEY_PASS`（签名口令），运行 `bash android-host/build-apk.sh --release`，生成关闭调试的 `Novex.apk`（安卓安装包）。请勿把密钥或口令放入仓库。

正式发布使用干净副本，在上述网页验证与正式构建通过后运行 `python3 scripts/package-release.py`（分发打包）。脚本要求包含与原版同签名、同版本、同网页内容的安卓包，并将其纳入校验清单。固定保留 `Novex.apk` 文件名，以便手机直达最新版本。发布时还需在[旧版发布站](https://github.com/ccbili30-collab/novex/releases)同步同一份安装包，并在下载核对后更新该站的 `mobile.json`（手机版更新清单）。只测试电脑包时加 `--web-only`（仅网页），不要将此结果作为完整新版发布。

## 许可

原创部分采用 [Apache License 2.0（阿帕奇第二版开源许可）](LICENSE)。参阅[项目声明](NOTICE)、[网页依赖及许可全文](android-host/app/src/main/assets/licenses/web.txt)和[安卓依赖清单](docs/android-libraries.txt)。
