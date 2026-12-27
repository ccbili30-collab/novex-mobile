import { getCopy, type Locale, type ManualChapter } from './locales'
import { memoryCopy } from './memory'

type Topic = [id: string, short: string, title: string, lead: string, ...rows: [string, string][]]
const zh: Topic[] = [
  ['start','开始','接通第一个模型','只做卡和阅读不需要密钥。要收到回复，请先选择愿意把对话交给它处理的服务商。',
    ['1　添加服务','打开「我的 → 模型与联网」。点已有供应商或「添加供应商」，选预设，核对接口协议和服务地址，再填接口密钥。切换厂商预设会清空旧密钥。'],
    ['2　选模型','点「拉取模型」，启用想用的型号。拉不到列表时，可在「模型代号」中填服务商提供的完整代号并添加。点「设为当前默认」，回到「故事」发一句话。'],
    ['3　切换与备用','点输入栏附近的模型名切换。只想保存配置就点「保存」。要在主服务不可用时重试，先给备用服务勾选「加入故障自动切换」，再开总开关。备用服务也会收到这轮资料，已经开始输出或执行写入后不保证重试。'],
    ['模型配置','打开模型详情，按服务能力选择智能配置或手动核对输入类型、上下文窗口、最大输出、思考和联网。试探会发送测试请求，可能计费。窗口是一次能读写的总量，最大输出只限制回复。']],
  ['reminder','每轮附言','让助手每次都记得一件事','比如，冒险中总忘了时间。写一句「每次结尾另起一行，写出故事日期和所在地点。」',
    ['1　在哪里写','进这段故事，点右上角「⋯ → 会话设置 → 模型与注入」，滑到「文风」下方的「每轮附言」。填入提醒，直接返回，不用点「保存系统提示词」。若提示存储异常，请先复制内容，腾出空间后再改并重开核对。'],
    ['2　怎么验证','发「我推开门」，下一轮再发「往前走」。两次都会把附言交给模型，聊天气泡仍只显示你的原话。续写也会带上，具体是否照做取决于模型。附言会占用本轮容量，不会触发卡片关键词。'],
    ['3　怎么停','回同一栏清空内容，从下一次发送起停止。旧回复不改，其他故事不会跟着改。不要在这里写密码或密钥。'],
    ['每次开新局都用','在卡片的「开局规则 → 每轮提醒」里填写并保存。从这张卡开始新故事会带上它。已经开局的故事仍在「每轮附言」里单独改。']],
  ['memory','记忆','哪些事能带到下一段故事','每轮附言只管本局。动态记忆树收录这段故事的线索。跨会话记忆用来保存你希望其他故事也知道的事。',
    ['默认关闭','打开「我的 → 跨会话记忆 → 新记一条」。写「我叫小满，喜欢喝桂花茶」，关键词填「点单、喝茶」，点「保存」再打开「在不同故事中使用」。只要本轮原话里有其中一个词就会带上。换个故事发「帮我点单」试试，再说「出发吧」作对照。留空关键词就每轮带上。'],
    ['从已有故事挑一条','「会话设置 → 扮演与卡 → 动态记忆树 → 查看 / 管理」中点「存入跨会话记忆」，检查正文、关键词后保存。只保存选中的副本，不会自动复制其他聊天。最多 12 条，每条正文 400 字，关键词栏共 100 字。'],
    ['修改或忘掉','在「我的 → 跨会话记忆」逐条编辑或点两次删除。关掉开关保留条目，停止后续带入。若在等待时更改本轮使用的记忆，后续重试或工具追问会停止。已发出的请求和旧回复无法收回。删原故事不删另存的副本。只在本机保存，不进备份，不跨设备同步。带互动舞台的故事不使用这些记忆。'],
    ['只记在本局','动态记忆树里点「手动记一条」，写标题、正文和触发词。触发词用顿号隔开，需在本轮原话中出现。也可把自动记忆间隔设为 4，每四轮对话尝试额外请求模型提炼，填 0 停止。提炼失败可点重试。自动条目跟随原消息分支。']],
  ['chat','发消息','对话、工作和附件','用顶栏「对话」推剧情，用「工作」让助手做卡、改卡和整理设定。切换保留文字，回到对话后不重放工作工具记录。对话也能按需查设定。',
    ['输入与停止','点输入框旁的展开按钮写长文。生成时点停止，已显示的部分可以保留。切到别的故事前不用发出草稿，文字、附件和引用留在原故事。'],
    ['图片和文档','点附件按钮选「上传图片」或「上传文件」。点文档看提取全文，扫描件可能没有文字。发图片要选能读图的模型，长文可能截断。发送前可移除附件。'],
    ['思考和联网','在模型选择面板按需开思考、调等级或联网，能力随具体模型而变。没有原生搜索时可在「模型与联网」配置深度求索搜索。联网会把问题交给搜索服务。'],
    ['旧消息','点消息调出操作，可复制、修改、重试或继续生成。修改自己的发言可选「仅保存」或「保存并重发」。更多操作里点「引用回复」，在输入框上方检查或取消引用。']],
  ['history','故事','找回、分叉和整理','左上角打开对话列表。筛选标题，或在当前故事的右上角选择「搜索对话」找一句原文。',
    ['整理','在列表中打开一行的更多操作，可以重命名、置顶、归档或删除。归档后仍可找回。批量操作前核对选择，删除故事也会移除对应互动进度。'],
    ['走另一条路','在消息的更多操作中选「从此分叉新会话」，原故事不变。重新生成产生的不同回答可用消息旁的分支箭头切换。'],
    ['删到哪里','「仅删此条」保留后文。「删除此条及后续」会移除从这里开始的后文，再点一次确认。需要两条路线时先分叉。'],
    ['移动和阅读','用回顶、回底和侧边滑动条定位，必要时展开更早消息。点对话空白进入沉浸，左上角退出。点书本进入「阅读与场景」，可翻段、调字号和纸色、加入对话，把喜欢的一段「摘到画页」。']],
  ['rules','本局设置','调整身份、文风和游戏规则','「我的 → 默认助手」设默认名称、回复语言和全局基础提示词。指定角色卡或独立系统提示词时，全局角色设定可能让位。',
    ['扮演与卡','在「⋯ → 会话设置」加入或移除卡片。改「我的身份」的名字、头像与设定，或换「对方称呼」。这里只影响当前故事。'],
    ['模型与注入','改「当前系统提示词」后点「保存系统提示词」。长设定可先点「一键提纯」，看过拆出的规则和文风再应用。会用到当前设定与近期对话。用「恢复全局默认」撤回独立提示词。'],
    ['文风和温度','文风可以写「第一人称，短句，多写声音」。温度低通常更稳定，高则更多变化。部分推理模型固定温度。'],
    ['骰子和账本','在「注入」中开检定骰子，提示模型在不确定动作时写百分骰、目标和结果。状态账本让模型在结尾跟踪物品、线索、关系等。两者都由模型写，重要数值请核对。'],
    ['现实信息','打开「模型与注入 → 注入现实信息」。日期与时间、时区与语言、设备与屏幕、网络与电量、IP（网络地址）与地区可以分别开关，也可以同时开启。查看预览再发送。查地区会联网，开启的资料会进入模型请求。']],
  ['cards','做卡','从名字到第一场故事','在「卡册工坊」新建世界卡或角色卡。可以自己从第一节写起、套章节提纲，或请助手一起创作。',
    ['名字与简介','加档案图、名字、简介和标签。简介会进入对话，秘密留在有条件的正文。标题写「地点 / 港口」可以分组。'],
    ['设定何时出现','章节里的书本按钮可选「始终带入」「提到时带入」或「按需查阅」。始终带入每轮给正文。提到时带入只看本轮原话，填入多个关键词时命中一个即可。按需查阅先给目录，助手需要时再读正文。'],
    ['请助手改卡','从目标卡的更多操作选「请助手改卡」，说清要改的章节。回卡册看保存结果。要保留两版，先「新建副本」。'],
    ['开新局或同步','点「开始新故事」用最新原卡。已开局后改原卡，不会改动旧故事。在旧故事的会话设置点「同步更新」，对照两版后选「本故事使用卡册版」。原对话和开局规则不变。'],
    ['移除和删除','从故事移除会拿掉本局卡片版本，卡册原件仍在。删卡册原件时，已开始的故事保留本局版本和进度。']],
  ['art','排版','做封面、画页和跳转','在卡面点「设计封面」，换主图或只用文字。题字可以跟随名称、简介，也可以自写。自写题字只显示在画面上。',
    ['放入与调整','添加画页、文字、图片或装饰。长按摆放，拉右下角调大小。画页中可双指缩放和旋转，用图层调前后、显隐、锁定、透明度。撤销或重做后记得保存。'],
    ['让画面可以点','把章节「放到卡面」，选题签与配图。给图层设「点按跳转」，选其他卡片、故事或章节，进预览轻触验证。目标删除后需重新连接。'],
    ['多页与分享','可加页、复制本页、设为封面或全屏欣赏。「导出这页图片」适合只给人看画。「导出整张卡」包含素材和设定，分享前检查隐藏内容和链接。']],
  ['stage','互动卡','导入、试玩和排错','在「卡册工坊 → 导入」选择可信的 .novex.zip（互动卡压缩包），点「开始新故事 → 互动」。如果输入框挡住按钮，点画面边缘的「进入沉浸」，用完点「退出沉浸」再切回对话。',
    ['使用范围','单页和多文件卡都可以在安卓或电脑本机部署版使用。多文件资源保存在设备或本机部署目录，请保留原包。换机重导原卡包会生成新卡，不能自动接回旧故事的互动进度。互动卡可以请求发送消息、读故事内容或调用已配置的扩展能力。'],
    ['调试','工作模式中可请助手修改互动卡。出现运行错误时查看报错，决定是否发给助手处理。看到「撤销上次前端修改」时可以撤销最近一次改动。'],
    ['自己做卡','电脑本机版在「我的 → 关于与更新」可直接打开「前端卡测试平台」，点「试用示例卡」或拖入文件。用模拟回复检查消息、横屏、键盘遮挡和运行错误，不用提供故事和模型密钥。']],
  ['local','本机部署','在自己的电脑上用手机版和制卡工具','从「我的 → 关于与更新 → 历史版本与电脑下载 → 打开链接」进入下载页。只用模拟对话试卡，无需密钥。',
    ['下载哪一个','选 Novex-local（手机版完整包）可以同时用手机版和测试平台。只试卡选 Novex-card-lab（独立测试包）。两个包都含前端卡工具，单独接入助手也可只下 novex-card-mcp（制卡工具）。'],
    ['怎么启动','电脑先装 Node.js 24（脚本运行环境）。完整解压手机版或测试包，在解压目录用终端运行 node start.mjs（启动服务），在浏览器打开终端显示的地址。默认手机版端口是 5174，测试平台是 5175。关掉终端会停止服务。'],
    ['让助手做卡','把工具目录里的 src/server.mjs（服务入口）完整路径填进助手的 MCP（模型上下文协议）配置，用 node（运行命令）启动。目录内的 README.md（使用说明）有配置示例。请助手先创建和检查卡片，再打包、预览。'],
    ['测试与预览','先打开测试页，看到「可接收开发工具预览」再让助手发送预览。也可以直接把未解压的卡包拖进去。输入一句模拟回复，检查收发、报错和重载后的状态。更新前请备份，换浏览器或端口会看到另一份资料库。']],
  ['services','图像与语音','分别配置生图和朗读','「我的 → 模型与联网 → 扩展能力模型」里分别打开「生图模型」或「语音模型」。',
    ['设置','添加供应商，填写接口地址与密钥，获取或手填模型代号。语音可填音色编号。保存并设为当前启用。两种服务各用自己的配置。'],
    ['使用','在支持的对话中请助手生成图片，或点回复的朗读按钮播放、停止。互动卡也可能发起调用。文字或画面描述会交给所选服务，可能额外计费。']],
  ['context','容量与用量','长故事快装不下时','点输入区的容量环，查看系统与卡片、历史和本轮各占多少。词元是模型处理文字时的计量单位，估算和实际账单可能有差异。',
    ['压缩','消息够多后选择保留最近多少条，点「立即压缩」。较早内容会整理成摘要，细节可能丢失。原分支仍保留。分割线用来界定后续发送的历史范围。'],
    ['缓存','连续请求开头相同时，部分服务可以复用已读的内容。改系统设定、卡片、早期消息或换模型都可能影响命中。缓存不能代替存档。'],
    ['查用量','「我的 → 用量与缓存」看输入、输出、轮数和分服务统计。「重置用量统计」只清本地计数，服务商账单不变。']],
  ['appearance','外观与后台','调整阅读体验和通知','「我的 → 外观与阅读」切换极净现代或暖纸书卷，选明暗、强调色、字体、字号、行距和字距。跟随系统会随设备切换。不会改动画好的卡面。想恢复明亮薄荷色，选「极净现代」。用过自选色时，再点「强调色」旁的「跟随风格」。',
    ['本局外观','「会话设置 → 扮演与卡」可选头像气泡或纯净阅读。设置本局背景后，调文字深浅、雾气蒙版和模糊度。清除即可恢复。'],
    ['回复提醒','「我的 → 后台与通知」开启后台不打断、申请通知权限，再发测试通知。系统休眠、关闭页面或省电策略都可能中断生成。'],
    ['主动联系','在「会话设置 → 模型与注入」中设节奏、触发念头并「试发一条」。试发会使用模型。当前版本能保存节奏和全局免打扰时段，尚未自动定时唤醒。请勿当作定时提醒。']],
  ['backup','导入与备份','换机前先留好原件','打开「我的 → 数据导入与导出」。同一台电脑换浏览器、地址或端口也可能进入不同资料库。清除网站数据或卸载前先导出。',
    ['导入旧对话','选对话文件或支持的压缩包，搜索、勾选并确认导入。支持深度求索导出包等格式。导入后重开检查分支和内容，确认存好前请保留原件。'],
    ['分享一局','故事右上角「⋯」可导出 Markdown（便于阅读的文本）或 JSON（结构化数据）。卡册数据可按勾选导出。单独导出不能取代完整备份。'],
    ['备份和恢复','「导出完整备份」保存故事、卡册、模型配置和互动存档。请检查导出文件确实已生成，文件可能含明文密钥，只留给自己。跨会话记忆、扩展服务本机设置和多文件卡包另存。恢复会关闭跨会话记忆并替换当前库，先备份再选可信文件。旧备份不含外观时保留现有外观。'],
    ['安卓更新','在「我的 → 关于与更新」点「检查更新 → 软件内更新」。首次安装若系统询问，允许诺文安装应用，返回后确认更新。也可在「最新版安卓安装包」点「直接下载」或复制链接到系统浏览器。覆盖安装前建议备份，切勿先卸载。'],
    ['电脑更新','在「历史版本与电脑下载」下载新版后沿用同一地址与浏览器，保留数据目录。']],
]
const en: Topic[] = [
  ['start','Connect','Get a first reply','You can make cards and read offline. To chat, choose a provider you trust with your messages.',
    ['Connect','Open Me → Models & Search. Choose a provider or add one. Check the protocol, base URL and API key. Changing presets clears the old key.'],
    ['Choose a model','Fetch models and enable one, or add the exact model ID. Choose Set as Default and send a message in Stories. Use the model name near the composer to switch.'],
    ['Configure','Check input types, context size, output limit, reasoning and search in model details. Probes can cost money. Enable fallback both on a backup provider and in the main list to retry eligible failures. That provider receives the request too.']],
  ['reminder','Per-turn note','Keep a reminder in this story','Try “End each reply with the date and location in the story.”',
    ['Set it','Open ⋯ → Session → Model & Inject → Per-turn note, below writing style. Type the note and go back. Saving the system prompt is a separate action. If storage fails, copy the text, free some space and check again after restarting.'],
    ['Try it','Send “Open the door”, then “Walk ahead”. Both requests include the note, as do continuations. It uses context, leaves the transcript unchanged and does not trigger keyword chapters. The model may still miss an instruction.'],
    ['Stop or reuse','Clear the field to stop on the next turn. To start new stories with it, edit the card’s Story defaults → Each turn. Existing stories keep their own notes.']],
  ['memory','Memory','Decide what carries over','Cross-chat memory is off by default. It never automatically copies your conversation history.',
    ['Add','Me → Cross-chat memory → Add a note. Write “I prefer tea”, add “order, breakfast”, save and turn on sharing. Ask for breakfast in a different story. Leave keywords blank to include the note every turn.'],
    ['Save a copy','In Session → Role & Cards → Live Memory Tree, save a copy after reviewing the text and keywords. Up to 12 notes of 400 characters each, with up to 100 characters for keywords. No sharing in stories with interactive stages.'],
    ['Manage','Edit or confirm deletion in Me. Switching off keeps the notes and stops future sharing. Editing an active note can stop pending retries and follow-up requests. Sent requests cannot be recalled. Copies survive story deletion. They stay on this device and are excluded from backups.'],
    ['Story only','In the tree, add a title, text and comma-separated triggers. A trigger must occur in your own message. Set the interval to 4 for an extra model request every four chat turns or 0 to stop. Extracted memories follow their branch. Tap a failed extraction to retry.']],
  ['chat','Chat','Talk or work','Use Chat to play or look up chapters. Work can edit cards and settings. When you switch back, text stays and work tool logs are omitted.',
    ['Messages','Expand the composer for longer writing. Stop generation to keep partial text. Each story retains its draft, quote and pending attachments.'],
    ['Files','Attach a picture or file. Tap a document to inspect extracted text. Scans may be empty and long documents truncated. Use an image-capable model for pictures.'],
    ['Reasoning and search','Adjust reasoning or search in the model picker when supported. Configure DeepSeek search in Models & Search if native search is unavailable. Search sends your question to a search service.'],
    ['Revisit','Tap messages to copy, edit, retry, continue or quote. Choose between saving only and saving and resending. Remove a quote above the composer.']],
  ['history','History','Find or fork a story','Use the top-left list to filter stories and ⋯ to search within one.',
    ['Organize','Rename, pin, archive or delete from the row menu. Review batch selections. Deleting a story removes its interactive progress.'],
    ['Branches','Fork a new conversation from the message menu without changing the original. Use arrows for alternate replies. Confirm deletion of one message or the entire following branch.'],
    ['Read','Jump to the top or bottom, scrub and load earlier messages. Tap blank space for immersion. Open the book for reading and scenes, change size and paper, reply or save excerpts to artwork.']],
  ['rules','Session','Set roles and rules','Me → Default Assistant controls name, language and base prompt. A character or a custom session prompt can supersede the default persona.',
    ['Role & Cards','Attach or remove cards and override names, portraits and your role description for this story.'],
    ['Model & Inject','Save the current system prompt explicitly. Preview purification before applying it. It can send settings and recent messages to the model. Restore the global prompt to undo customization.'],
    ['Writing','Try “Short first-person sentences” for style. Lower temperatures tend to be steadier. Some reasoning models lock temperature. Dice and ledger ask the model to describe checks and track state. Verify important numbers.'],
    ['Environment','Enable only the time, locale, device, network, battery or region fields you want in requests. Region lookup uses the network.']],
  ['cards','Cards','Make a world or character','In Card Studio start from a name, outline or conversation with the assistant.',
    ['Write','Add a portrait, introduction, tags and chapters. Group titles like Places / Port. Keep secrets out of the introduction.'],
    ['Visibility','The book control sets always included, keyword-triggered or on-demand chapters. Any listed keyword in your current message suffices. On-demand sends titles first and lets the model look up text.'],
    ['Versions','Ask the assistant to edit from the intended card. Duplicate first to keep two versions. New stories use the latest card. Review and sync older stories individually in Session. Previous messages and opening rules stay unchanged. Removing a card from a story leaves the original. Deleting the original leaves existing stories.']],
  ['art','Design','Compose and share artwork','Design the cover with a picture or type. Custom captions are visual only.',
    ['Layers','Add pages, images, text and decorations. Drag, resize, rotate and reorder layers. Set opacity, visibility and locks. Undo or redo and save.'],
    ['Links','Link a layer to a card, chapter or story. Test in preview. Reconnect removed targets.'],
    ['Share','Duplicate pages, set a cover and view full screen. Export a picture for viewing only. Whole-card exports can include hidden settings and assets.']],
  ['stage','Interactive','Test an interactive card','Import a trusted .novex.zip in Card Studio, start a story and use the interactive tab to switch views. Enter immersive mode at the edge of the screen if the composer covers a button.',
    ['Files','Android and the local server support single and multi-file cards. Keep original archives. Reimporting creates a new card and cannot automatically reconnect old progress. Cards may see story content, send messages or use configured services.'],
    ['Debug','In Work, review errors before sharing them with your assistant. Undo the last stage edit when available. Get the tools from the repository in About. On the local server, open the card lab directly from About. Try mock replies, rotation and errors without your real chat or keys.']],
  ['local','Local setup','Run the app and test cards on a computer','Open the releases page in Me → About & Updates. No API key is needed for the simulated conversation.',
    ['Choose a download','Novex-local includes the app and lab. Novex-card-lab runs the lab alone. Both include the tools. Download novex-card-mcp on its own to connect an assistant.'],
    ['Start','Install Node.js 24 and fully extract the local or lab package. Run node start.mjs there. Open the printed URLs in a browser. The defaults are 5174 for the app and 5175 for the lab. Keep the terminal open.'],
    ['Connect an assistant','Configure MCP to run node with the full path to src/server.mjs in the tool folder. See README.md for an example. Ask the assistant to create, validate, package and preview a card.'],
    ['Preview','Open the lab first and wait for it to connect, then request a preview. You can also drop a zipped card onto the page. Try a simulated response, check errors and reload to inspect saved state. Back up before updating. A new browser or port opens a separate library.']],
  ['services','Media','Configure images and speech','In Models & Search choose the image or voice service.',
    ['Configure','Add a provider, URL and key, fetch or type a model ID, optionally enter a voice ID, save and activate.'],
    ['Use','Ask for an image or tap the speech control on a reply to start or stop. Stages may also invoke these services. Sent descriptions or text can incur fees.']],
  ['context','Context','Make room for long stories','Open the context ring to inspect system, cards, history and current usage. Token counts are estimates.',
    ['Compact','Choose how many recent messages to keep and compact when available. A summary may lose details. The original branch stays. A divider limits earlier history.'],
    ['Cache','Reusable opening text can reduce cost. Changing settings, history or models can break reuse. Resetting local stats in Me → Usage & Cache does not change billing.']],
  ['appearance','Display','Read comfortably','In Me select modern or paper styling, light, dark or system appearance, accent, font, size and spacing. Artwork is unchanged. For the original bright mint, select Pure Modern and reset any custom accent with Use style color.',
    ['Story','In Role & Cards choose bubbles or clean reading and adjust wallpaper, text tone, mask and blur.'],
    ['Background','Request notification permission and test completion alerts. Sleep or closing the app may interrupt generation. Model & Inject lets you test proactive contact manually. Schedules and quiet hours are stored but automatic wake-ups are not running.']],
  ['backup','Backups','Move or share your data','Me → Import & Export. Back up before clearing site data or uninstalling. A new browser, address or port opens separate storage.',
    ['Import','Select a supported file such as a DeepSeek export, filter, select and confirm conversations. Check imported branches and keep originals.'],
    ['Share','Export the current conversation as Markdown or JSON from ⋯ or select individual cards. Neither replaces a full backup.'],
    ['Restore','Complete backups include cards, stories, progress and provider settings, potentially plaintext keys. Keep them private. Save original bundles separately. Device-only cross-chat notes and media settings are excluded. Restoring switches off cross-chat memory and replaces the library. Older backups without appearance keep current styling.'],
    ['Android updates','Open About → Check Updates → Update In-App. If prompted, allow installation from this app and return to confirm. You can also use Download APK or copy its link into your browser. Back up first and install over your existing app.'],
    ['Computer updates','Use Releases and desktop downloads. Keep the browser, address and local data folder when updating.']],
]

// Index the actual settings labels as well as common words a reader might use.
// Both the index and searches stay on this device.
function buildIndex(locale: Locale, topics: Topic[]) {
  const c = getCopy(locale)
  const m = memoryCopy[locale]
  const labels: Record<string, string[]> = {
    start: [c.meRowConnectTitle, c.baseUrlLabel, c.apiKeyLabel, c.protocolLabel, c.providerAddModelLabel, '供应商', '接口密钥', 'API', '模型配置'],
    reminder: [c.sessionRemindLabel, '每轮提醒', '每回合附言', '每次提醒', '附言', 'per turn note', 'per turn notes'],
    memory: [m.title, m.use, m.add, m.share, c.memoryTreeCaption, c.memoryTreeAddBtn, c.memoryTreeIntervalLabel,
      '跨对话记忆', '长期记忆', '共享记忆', '记忆树', '自动记忆', 'cross session memory'],
    chat: [c.modeTalk, c.modeWork, c.composerExpandBtn, c.composerAttachLabel, c.composerUploadFile, c.composerUploadImage, c.thinkingEffortLabel, '附件', '发送文件'],
    history: [c.actionForkSession, c.previewTopbarSearch, c.readerTitle, c.sessionGroupArchived, c.sessionPinAction, '分支', '分叉', '沉浸阅读'],
    rules: [c.meRowDefaultsTitle, c.sessionTabModel, c.sessionTabRole, '会话设置', c.storyDice, c.storyLedger, c.systemPromptLabel, c.sessionStyleLabel, c.sessionTempLabel,
      c.realitySection, c.realityMasterTitle, c.realityTimeTitle, c.realityTimezoneTitle, c.realityDeviceTitle, c.realityBatteryTitle, c.realityIpTitle],
    cards: [c.cardStartChatBtn, c.cardUpdateAvailableBadge, '角色卡', '世界卡', '角色设定'],
    art: ['卡面设计', '封面', '图层', '画页', '自定义排版'],
    stage: [c.stageEnterBtn, c.immersiveEnterLabel, '前端卡', '互动卡', '导入卡包', 'novex.zip'],
    local: [c.aboutLabLabel, c.aboutReleasesLabel, 'MCP', '模型上下文协议', '制卡工具', '测试平台', '安装手机版', '电脑部署', '本地部署', 'self hosting', 'card lab'],
    services: ['绘图', '画图', '生图', '生成图片', '朗读', '语音合成', 'TTS', 'text to speech'],
    context: [c.meRowUsageTitle, c.ctxKeepRecentLabel, c.ctxCachedLabel, c.dividerLabel, '上下文', '压缩上下文', 'token', 'tokens'],
    appearance: [c.meRowAppearanceTitle, c.accentResetDefault, '薄荷色', '恢复薄荷色', '默认薄荷', '恢复默认色', 'mint', c.meRowBackgroundTitle, c.sessionBgLabel, c.backgroundKeepAlive, c.backgroundNotify, c.notificationPermissionLabel,
      c.accentColorLabel, c.themeModeLabel, c.surfaceLabel, '深色模式', '黑夜模式', '主动联系', '免打扰'],
    backup: [c.meRowBackupTitle, c.meRowAboutTitle, c.aboutCheckUpdateBtn, c.aboutApkLabel, c.aboutInAppUpdateBtn, c.aboutApkBtn, 'APK', '下载链接', '下载最新版', '最新版本', '更新软件', '手机更新', '升级', c.previewExportMd, c.previewExportJson, c.importLegacyChatsBtn,
      c.exportFullBackupBtn, c.importFullBackupBtn, c.exportSelectedCardsBtn, '迁移', '换手机', '换电脑', '恢复备份'],
  }
  return topics.map(([id, shortTitle, title, summary, ...rows]) => {
    const chapter: ManualChapter = { id, shortTitle, title, summary, bullets: rows.map(([label, desc]) => ({ label, desc })) }
    const names = [shortTitle, title, ...rows.map(([label]) => label), ...labels[id]].map(normalize)
    return { chapter, names, body: normalize([summary, ...rows.flat()].join(' ')) }
  })
}

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

const index = { zh: buildIndex('zh', zh), en: buildIndex('en', en) }

export function getUserManualChapters(locale: Locale, query = ''): ManualChapter[] {
  const topics = index[locale]
  if (!query.trim()) return topics.map(t => t.chapter)
  const full = normalize(query)
  if (!full) return []
  // Prefer the literal label. If that misses, keep the subject of a short question.
  const search = (q: string) => {
    const words = q.split(' ').filter(Boolean)
    if (!words.length) return []
    return topics.map(({ chapter, names, body }) => {
      const score = words.reduce((sum, word) => sum + (names.includes(word) ? 5 :
        names.some(name => name.includes(word)) ? 3 : body.includes(word) ? 1 : -Infinity), 0)
      return { chapter, score: score + (names.includes(q) ? 10 : 0) }
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score).map(item => item.chapter)
  }
  const direct = search(full)
  if (direct.length) return direct
  const question = full
    .replace(/请问|我想知道|我的|想要|怎么样|怎样|如何|怎么|在哪里|在哪儿|在哪|哪里|是什么|能不能|可以|为什么|找不到|有没有|吗$|呢$/g, ' ')
  const label = normalize(question)
  const subject = question
    .replace(/使用|启用|停用|开启|打开|关闭|关掉|取消|接入|设置|配置|操作|添加|用$|关$|开$/g, ' ')
    .replace(/\b(how|where|can|do|i|to|the|a|my|use|enable|disable|turn on|turn off|set up)\b/g, ' ')
  const main = normalize(subject)
  if (!main) return []
  if (label !== full && topics.some(topic => topic.names.includes(label))) return search(label)
  return main !== full ? search(main) : []
}
