<div align="center">

# <img src="docs/images/qq-codex.svg" width="27" height="27" alt=""> QQ Codex

用手机 QQ 继续电脑上的 Codex 对话。

**[↓ 下载 Windows x64 便携版 2.4.3](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.3/QQ-Codex-Bridge-2.4.3.zip)**

[QQ 机器人教程](docs/qq-bot-setup.md) · [桌面续聊](#桌面续聊) · [排错](#常见问题) · [升级](#升级和本机数据)

</div>

## 下载并打开工作台

需要一台能运行 Codex CLI 的 Windows 电脑和手机 QQ。不用租服务器，电脑上也不用登录 QQ。

1. 完整解压[便携包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.3/QQ-Codex-Bridge-2.4.3.zip)，双击 `QQ Codex.exe`，点 **从零开始**。
2. 在 [QQ 开放平台](https://q.qq.com/#/apps) 创建机器人。已有机器人可直接[获取凭据](docs/qq-bot-setup.md#3-获取凭据)。
3. 在工作台填入 AppID 和 AppSecret，选 **WebSocket**，点 **测试 QQ 凭据**，通过后点 **保存更改**。
4. 看到「QQ 已连接」后，把「私聊绑定」里的整行指令发到[机器人私聊](docs/qq-bot-setup.md#手机上找到机器人)。**别发密钥。** 绑定后试发 `怎么用`。

## 桌面续聊

- **项目与权限**　添加原会话的项目文件夹，打开「允许查看历史会话」并保存。
- **Codex**　打开「启动时自动连接，切换后直接续聊」，保存后确认「Codex 已连接」。

在 QQ 发 `查看历史会话`。想接着第三条聊，就发 `切换到第三个`。看到「已切换到」和摘要后，直接提问。

出门前，确认电脑联网，工作台和 Codex 桌面端都在运行。可以锁屏，别让电脑休眠。

> **桌面续聊沿用原会话权限。** 即使工作台设为只读，桌面端也可能修改文件。[设置图解与双向测试](docs/配置与排错.md#桌面接续)

## 日常使用

| 操作 | QQ 消息示例 |
| --- | --- |
| 找会话 | `找论文会话`　`昨天聊了什么` |
| 看摘要 | `第三个的摘要`　`上次聊到哪了` |
| 预览 | `看看第三个`　`接着这条聊` |
| 查进度 | `进度怎么样`　`查看结果` |
| 翻记录 | `查看详情`　`更早的消息` |
| 收藏 | `收藏当前会话`　`查看收藏` |
| 换话题 | `新建一个会话`　`回到上一个` |

也可以直接说 `继续上次的论文修改`。如果有多个匹配，先选编号，等切换成功再发具体要求。

[工作台截图](docs/images/chats.png) · [全部指令](docs/配置与排错.md#兼容指令) · [外出前检查](docs/配置与排错.md#外出前检查)

## 常见问题

- **QQ 不回消息**　检查「QQ 已连接」和「已绑定主人」。[按收发状态排查](docs/配置与排错.md#qq-不回消息)
- **找不到会话**　核对 Codex 账号和项目目录，别选成上一级文件夹。[检查历史范围](docs/配置与排错.md#项目与权限)
- **QQ 待选择**　重新选一条，或发 `留在当前会话`。确认标题后重发正文。
- **没收到结果**　回到原会话发 `查看结果`，先别重复提交。[更多问题](docs/配置与排错.md#常见情况)

## 升级和本机数据

等任务结束，**从系统托盘退出旧版**，将新版完整解压到新文件夹。沿用同一 Windows 用户、机器人和接入环境，配置与绑定会保留。数据默认放在 `%LOCALAPPDATA%\QQCodexBridge`。

便携包约 34 MB，未签名。[校验方法](docs/开发与验收.md#校验下载) · [SHA256SUMS.txt](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.3/SHA256SUMS.txt) · [版本说明](https://github.com/cutekillerxk/qq-codex-bridge/releases/tag/v2.4.3) · [源码包](https://github.com/cutekillerxk/qq-codex-bridge/releases/download/v2.4.3/QQ-Codex-Bridge-2.4.3-source.zip)

---

[开发](docs/开发与验收.md) · [架构](docs/架构复盘.md) · [贡献](CONTRIBUTING.md) · [安全](SECURITY.md) · [反馈](https://github.com/cutekillerxk/qq-codex-bridge/issues)

[MIT 许可证](LICENSE) · [第三方许可](THIRD_PARTY_NOTICES.md) · 社区项目，与腾讯和 OpenAI 无官方关联。
