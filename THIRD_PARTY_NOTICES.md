# 随附组件与第三方声明

QQ Codex 自有代码采用 [MIT 许可证](LICENSE)。下表对应 2.4.6 Windows x64 便携包，列出随附组件的独立许可。每项的版权、条件及免责声明以包内原文为准。重新分发时保留这些文件。

| 组件 | 便携包中的声明文件 |
| --- | --- |
| [Tencent QQ Bot Node.js SDK](https://github.com/tencent-connect/qqbot-nodejs) 1.1.0 · MIT | `node_modules/@tencent-connect/qqbot-nodejs/LICENSE` |
| [ws](https://github.com/websockets/ws) 8.23.4 · MIT | `node_modules/ws/LICENSE` |
| [Node.js](https://nodejs.org/) 24.16.0 · 含第三方声明 | `runtime/LICENSE.txt` |
| [Microsoft.Web.WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33) 1.0.4443.33 · SDK 运行组件 | `desktop/WebView2-LICENSE.txt` 和 `desktop/WebView2-NOTICE.txt` |

源码仓库通过 `package-lock.json` 固定 npm 依赖。Windows 构建脚本会取用经摘要核对的 WebView2 SDK 和 Node.js 运行时，并把上表中的文件放入便携包。TypeScript、Playwright 和类型声明仅供开发测试。

用户自行安装的 QQ、Codex 和 WebView2 Runtime 由各自提供方维护。名称和商标归各自权利人所有。使用第三方服务须遵循相应服务条款。
