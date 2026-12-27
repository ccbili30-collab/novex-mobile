# 诺文前端卡测试平台

在自己的电脑上试卡。无需安装诺文电脑端，也不用提供模型密钥。独立下载包已包含前端卡开发工具和示例模板。

1. 安装 [Node.js 24（脚本运行环境）](https://nodejs.org/)，完整解压下载包。
2. 在解压目录运行 `node start.mjs --lab-only`。也可在独立测试包里双击 `Start.cmd`（视窗系统启动文件）或 `Start.command`（苹果电脑启动文件）。如果系统未允许双击，请用前面的命令。
3. 访问 [本机测试页](http://127.0.0.1:5175)，点「试用示例卡」。也可以把可信的 `.novex.zip`（互动卡压缩包）或单个 `.html`（网页文件）拖到左侧。
4. 在卡片里发送第一句话，在右侧输入模拟助手回复。观察两边的消息，打开「卡片状态」查看变化。用横屏、深色、安全区和键盘选项检查控件是否被遮住。
5. 点「重载」检查存档能否读回。点关闭按钮再打开卡片会建立新的测试。测试结束后，在终端按 `Ctrl+C`（中断运行）。

测试工具只模拟当前页面，模型、绘图、语音和真实会话配置均不可用。右侧错误列表可显示脚本异常、回调失败和丢失的资源。没有初始错误仍要实际操作卡片。

连接助手时，参考[开发工具说明](https://github.com/ccbili30-collab/novex-mobile/tree/main/novex-card-mcp)。看到「可接收开发工具预览」后即可发起预览。同一服务只向最后连接的标签页推送。端口被占用时设置 `NOVEX_LAB_PORT`（测试端口），并将工具的 `NOVEX_LAB_URL`（测试地址）改成对应的 `http://127.0.0.1:端口`。

[拉取完整源码](https://github.com/ccbili30-collab/novex-mobile) · [获取新版](https://github.com/ccbili30-collab/novex-mobile/releases/latest) · [Apache License 2.0（阿帕奇第二版开源许可）](https://github.com/ccbili30-collab/novex-mobile/blob/main/LICENSE)
