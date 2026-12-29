<div align="center">

# <img src="docs/images/qq-codex.svg" width="27" height="27" alt=""> QQ Codex

用手机 QQ 续聊 Codex 桌面会话

**[↓ 下载 Windows x64 便携版 2.4.5](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.5/QQ-Codex-Bridge-2.4.5.zip)**

[快速上手](#下载并打开工作台) · [配置机器人](docs/qq-bot-setup.md) · [桌面续聊](#桌面续聊)

---

在 QQ 发 `找海风书店的会话`。<br>
第二条是周六的换书会邀请。

[![QQ 搜索结果。第一条是书店首页文案，第二条是周六下午三点的换书会邀请](docs/images/qq-history.png)][history]

发 `切换到第二个`，先看摘要。<br>
接着说「改到周日下午两点」。

[![切回换书会对话，Codex 先回顾周六的邀请，再按要求改到周日，保留地点和换书规则](docs/images/qq-resume.png)][resume]

<sub>QQ 私聊实拍 · 虚构示例 · 点图可放大</sub>

</div>

## 下载并打开工作台

准备一台能运行 Codex CLI 的 Windows 电脑和手机 QQ。电脑不用登录 QQ，也不用租服务器。

[下载便携包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.5/QQ-Codex-Bridge-2.4.5.zip)（未签名）→ [核对校验值](docs/开发与验收.md#校验下载) → 右键 **全部提取**。打开里面的 `QQ-Codex-Bridge` 文件夹，双击 `QQ Codex.exe`，点 **从零开始**。

**[第一次用 QQ 机器人，跟着六步图解操作](docs/qq-bot-setup.md)** · [已有机器人，从第 3 步开始](docs/qq-bot-setup.md#3-获取凭据)

1. [注册平台](docs/qq-bot-setup.md#1-注册平台)　电脑打开 [QQ 开放平台](https://q.qq.com/#/apps)，手机 QQ 扫码登录。
2. [创建机器人](docs/qq-bot-setup.md#2-创建机器人)　在「我的机器人」点 **创建机器人**，填昵称。看到「设置 AI 服务」先留在这一页。
3. [获取凭据](docs/qq-bot-setup.md#3-获取凭据)　滚到底，点 **查看手动连接参数**，再向下滚。把 AppID 和 AppSecret 填进工作台。**不要把密钥发到 QQ。**
4. [设置私聊](docs/qq-bot-setup.md#4-设置私聊)　用创建机器人的 QQ 打开消息列表，找机器人昵称或「机器人已成功创建」通知，进入私聊。
5. [连接工作台](docs/qq-bot-setup.md#5-连接工作台)　点 **测试 QQ 凭据**，通过后点 **保存更改**，等到「QQ 已连接」。
6. [绑定验证](docs/qq-bot-setup.md#6-绑定验证)　把「私聊绑定」里的整行指令发给自己的机器人。收到「绑定成功」再发 `怎么用`。

[试聊两轮](docs/qq-bot-setup.md#试聊两轮) · [收不到回复](docs/qq-bot-setup.md#卡住了怎么查) · [旧版升级](#升级和本机数据)

## 桌面续聊

新安装的工作台默认只读。要续聊桌面会话，先打开这两项设置。

- **项目与权限**　添加原项目文件夹，打开「允许查看历史会话」并保存。
- **Codex**　打开「启动时自动连接，切换后直接续聊」，保存后确认「Codex 已连接」。

> **桌面续聊沿用原会话权限。** 即使工作台设为只读，桌面端也可能修改文件。

出门前，确认电脑联网，工作台和 Codex 桌面端都在运行。可以锁屏，别让电脑休眠。

[设置图解](docs/配置与排错.md#桌面接续) · [双向测试](docs/配置与排错.md#验证双向接续) · [外出检查](docs/配置与排错.md#外出前检查)

## 找回旧会话

- `查看历史会话` 列出最近的对话，按编号切换。
- `继续上次的论文修改` 按主题找。匹配多条时，先选编号，等机器人发来摘要再提要求。

工作台里标着 **QQ 当前** 的就是手机上选中的会话。换书会从**周六下午三点**改到**周日下午两点**，两版邀请都在。

[![QQ Codex 工作台左侧选中换书会，右侧显示周六下午三点的原稿和周日下午两点的改稿](docs/images/chats.png)][workbench]

<div align="center">

[查看工作台原图][workbench] · 实拍于 v2.4.3

</div>

## 日常使用

| 查找与切换 | 当前会话 |
| --- | --- |
| `找论文会话` | `上次聊到哪了` |
| `昨天的会话` | `查看详情` |
| `看看第三个` | `更早的消息` |
| `接着这条聊` | `进度怎么样` |
| `回到上一个` | `看看任务动态` |
| `新建会话` | `查看结果` |
| `查看收藏` | `收藏当前会话` |

发 `看看第三个` 预览原文。<br>
确认后发 `接着这条聊` 切换。

[历史与预览](docs/配置与排错.md#历史与预览) · [全部指令](docs/配置与排错.md#兼容指令)

## 常见问题

- **QQ 不回消息** 检查「QQ 已连接」和「已绑定主人」。
- **找不到会话** 核对 Codex 账号和项目目录，别选成上一级文件夹。
- **QQ 待选择** 发 `留在当前会话` 或重新选择。确认标题后重发正文。
- **没收到结果** 发 `查看结果` 前先确认还在原会话，避免重复提交。

[收发排查](docs/配置与排错.md#qq-不回消息) · [历史范围](docs/配置与排错.md#项目与权限) · [更多问题](docs/配置与排错.md#常见情况)

## 升级和本机数据

等任务结束，**从系统托盘退出旧版**，将新版完整解压到新文件夹。沿用同一 Windows 用户、机器人和接入环境，配置与绑定会保留。数据默认放在 `%LOCALAPPDATA%\QQCodexBridge`。

[版本说明](https://github.com/cutekillerxk/qq-codex-bridge/releases/tag/v2.4.5) · [源码包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.5/QQ-Codex-Bridge-2.4.5-source.zip) · [校验清单](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.5/SHA256SUMS.txt)

---

[开发](docs/开发与验收.md) · [架构](docs/架构复盘.md) · [贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [反馈](https://github.com/cutekillerxk/qq-codex-bridge/issues)

[MIT 许可证](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md) · 社区项目，与腾讯和 OpenAI 无官方关联。

[history]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/qq-history.png
[resume]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/qq-resume.png
[workbench]: https://raw.githubusercontent.com/cutekillerxk/qq-codex-bridge/main/docs/images/chats.png
