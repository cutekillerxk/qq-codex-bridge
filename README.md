<div align="center">

# <img src="docs/images/qq-codex.svg" width="27" height="27" alt=""> QQ Codex

把自己的 QQ 机器人连到电脑上的 Codex，出门后也能用手机接着聊。

**[下载 Windows x64 便携版 2.4.8](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.8/QQ-Codex-Bridge-2.4.8.zip)**

[配置 QQ 机器人](docs/qq-bot-setup.md) · [继续电脑上的对话](#桌面续聊) · [自动推送](#自动推送)

---

你在电脑上用 Codex 写了份换书会邀请。刚出门，书店就通知你活动改期了。<br>
打开 QQ，给机器人发 `找海风书店的会话`。

[![QQ 找到了两条对话，第一条是书店首页文案，第二条是换书会邀请](docs/images/qq-history.png)][history]

第二条就是那份邀请。发 `切换到第二个`，再说「改到周日下午两点」。<br>
不用重发原稿，Codex 改了时间，地点和换书规则都没变。

[![Codex 找到原来的邀请，改了时间，保留了地点和换书规则](docs/images/qq-resume.png)][resume]

<sub>QQ 私聊实拍，内容为虚构示例。点图可放大。</sub>

</div>

## 下载并打开工作台

工作台跑在你平时用 Codex CLI 的 Windows 电脑上，不用租服务器。QQ 只需在手机上登录，目前只支持私聊。

[下载便携包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.8/QQ-Codex-Bridge-2.4.8.zip)。程序未签名，运行前可以先[核对校验值](docs/开发与验收.md#校验下载)。

右键点击下载的 ZIP 文件，选 **全部提取**。打开 `QQ-Codex-Bridge` 文件夹，双击 `QQ Codex.exe`。

### 配置 QQ 机器人

点工作台里的 **从零开始**，跟着[图文教程](docs/qq-bot-setup.md)操作。已经有机器人？直接看[第 3 步，获取 AppID 和 AppSecret](docs/qq-bot-setup.md#3-填编号和密钥)。

1. 在电脑上打开 [QQ 开放平台](https://q.qq.com/#/apps)，用手机 QQ [扫码登录](docs/qq-bot-setup.md#1-登录平台)。
2. 在「我的机器人」里点[创建机器人](docs/qq-bot-setup.md#2-创建机器人)，填好昵称。看到「设置 AI 服务」时先别关网页。
3. 滚到页面底部，点 [查看手动连接参数](docs/qq-bot-setup.md#3-填编号和密钥)，再往下滚一点。把 AppID 和 AppSecret 填进工作台。**别把密钥发到 QQ。**
4. 用创建机器人的 QQ 号，在手机上点「机器人已成功创建」的通知，[进入私聊](docs/qq-bot-setup.md#4-打开私聊)。找不到通知就搜机器人的昵称。
5. 回到工作台，点 [测试 QQ 凭据](docs/qq-bot-setup.md#5-连接工作台)。通过后点 **保存更改**，等左下角显示「QQ 已连接」。
6. 把工作台「私聊绑定」里的[整行配对指令](docs/qq-bot-setup.md#6-绑定账号)发给自己的机器人。收到「绑定成功」后，发 `怎么用` 试试。

[试聊两轮](docs/qq-bot-setup.md#试聊两轮) · [收不到回复怎么办](docs/qq-bot-setup.md#卡住了怎么查) · [从旧版升级](#升级和本机数据)

## 桌面续聊

打开 Codex 桌面端，在工作台里改两处设置。

1. 在 **项目与权限** 里打开「允许查看历史会话」。添加常用项目，或选「当前 Codex 账号的本地会话」查看所有项目，然后保存。
2. 点 **Codex**，打开「启动时自动连接，切换后直接续聊」。保存后，确认左下角显示「Codex 已连接」。

在 QQ 里发 `查看历史会话`，按编号选一条，比如 `切换到第二个`。机器人会发来标题和摘要。确认选对了，就可以接着问。

> **桌面续聊时，以原会话的权限为准。** 即使工作台设成了只读，Codex 也可能按你在 QQ 里的要求修改文件。

回到电脑上，打开同一条对话，原稿和在 QQ 里改好的邀请都在。

[![工作台里同一条会话的两版邀请，时间从周六下午三点改成了周日下午两点](docs/images/chats.png)][workbench]

[查看工作台原图][workbench]（截图来自 v2.4.3） · [跟着图解设置](docs/qq-bot-setup.md#双向同步与自动推送)

## 自动推送

自动推送默认关闭。打开后，你可以在电脑上让 Codex 跑测试，在手机上等结果。

在 **Codex → QQ 私聊推送** 里打开「自动推送当前会话的新回复」并保存。给机器人发一次 `推送状态`，确认工作台显示「推送中」。

- 只有标着 **QQ 当前** 的对话会推送。切换会话后，推送也跟着切换。预览其他对话不影响推送。
- 只推送最终答复。已经在 QQ 里收到的回复不会重复推送。
- 发 `暂停推送` 可以暂时关掉提醒，想再打开就发 `恢复推送`。
- 离线或暂停期间的消息不会补发。想回看，在原会话里发 `查看结果`。

工作台和 Codex 桌面端都要开着。电脑可以锁屏，但别断网或休眠。

[试一次双向同步](docs/配置与排错.md#验证双向接续) · [收不到推送怎么办](docs/配置与排错.md#自动推送)

## 日常使用

平时直接说想让 Codex 做什么就行，不用记指令。

| 想做什么 | 在 QQ 里发 |
| --- | --- |
| 找一条旧对话 | `昨天的会话` 或 `找论文会话` |
| 继续之前的工作 | `继续上次的论文修改` |
| 先预览，再切换 | `看看第三个`，确认后发 `接着这条聊` |
| 切回刚才的对话 | `回到上一个` |
| 看看之前聊了什么 | `上次聊到哪了` 或 `查看详情` |
| 查进度和结果 | `进度怎么样` 或 `查看结果` |
| 收藏常用的对话 | `收藏当前会话`，以后发 `查看收藏` |
| 换个话题 | `新建会话` |

[查找和预览](docs/配置与排错.md#历史与预览) · [全部指令](docs/配置与排错.md#兼容指令)

## 常见问题

- **机器人没回消息？** 看工作台左下角有没有「QQ 已连接」和「已绑定主人」。[检查收发设置](docs/配置与排错.md#qq-不回消息)
- **只能看到示例项目？** 点「调整范围」，添加你平时用的项目文件夹，保存后再查一次。[选择会话范围](docs/配置与排错.md#项目与权限)
- **工作台显示「QQ 待选择」？** 重新选一次会话，或者发 `留在当前会话`。确认标题后再把刚才的要求发一遍。
- **标题里有「副本」？** 发 `回到原会话` 就能切回去，两边的消息各自保留。

[更多常见问题](docs/配置与排错.md#常见情况)

## 升级和本机数据

任务结束后，从系统托盘退出旧版，把新版完整解压到新文件夹。继续用原来的 Windows 账号和机器人，保持「接入环境」不变，就能沿用之前的配置、绑定和推送设置。

数据默认保存在 `%LOCALAPPDATA%\QQCodexBridge`。

[2.4.8 版本说明](https://github.com/cutekillerxk/qq-codex-bridge/releases/tag/v2.4.8) · [更新日志](CHANGELOG.md) · [源码包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.8/QQ-Codex-Bridge-2.4.8-source.zip) · [校验清单](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.8/SHA256SUMS.txt)

---

[开发](docs/开发与验收.md) · [架构](docs/架构复盘.md) · [贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [反馈](https://github.com/cutekillerxk/qq-codex-bridge/issues)

[MIT 许可证](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md) · 社区项目，与腾讯和 OpenAI 无官方关联。

[history]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/qq-history.png
[resume]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/qq-resume.png
[workbench]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/chats.png
