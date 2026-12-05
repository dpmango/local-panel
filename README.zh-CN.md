[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

# Local Panel

Local Panel 是一款 macOS 本地开发仪表盘。你可以查看哪个进程占用了端口、哪个后台任务消耗了最多的 CPU，以及 API 是否通过了健康检查。打开项目即可查看日志、资源用量历史和软件版本。

[文档（英文）](https://dpmango.github.io/local-panel/) · [快速入门（英文）](docs/guide/getting-started.md) · [界面指南（英文）](docs/guide/interface.md) · [版本与 CVE（英文）](docs/guide/software.md) · [俄语文档](https://dpmango.github.io/local-panel/ru/)

[Docker Compose 监控（英文）](docs/guide/monitoring.md#docker-compose)

## 快速启动

需要 macOS、[Bun](https://bun.sh/)、[Node.js](https://nodejs.org/) 22.12 或更高版本，以及 Apple 命令行工具。可选的菜单栏应用需要 macOS 13 或更高版本。

在仓库目录中运行：

```sh
bun install
bun run build
bun run start
```

打开 [127.0.0.1:8480](http://127.0.0.1:8480)，并保持服务运行。在 `~/projects` 下启动一个开发进程，也可运行 `bun run start --projects-root "$HOME/code"` 指定其他工作目录。在**设置 → 项目**中打开该项目的配置，然后点击**自动配置监控**，即可为运行中的组件查找可用的检查。运行 `open "data/Local Panel Menu.app"` 即可打开菜单栏应用。

设置和历史记录保存在本机的 SQLite 数据库中。新数据库默认启用联网版本与 CVE 检查，查询时会发送公开软件包的名称和版本。可在**版本与 CVE**中关闭联网检查。[网络与隐私（英文）](docs/guide/software.md#network-and-privacy)

## 界面演示

以下截图展示开发版面板中的只读演示环境。完成构建后运行 `bun run demo`，打开 [127.0.0.1:8481](http://127.0.0.1:8481)，即可交互浏览五个虚构项目。进程、日志、图表和 CVE 结果均为演示数据。演示环境不会扫描本机或发起联网检查。

**概览。** 对比项目的 CPU 和内存用量，从仪表盘直接打开项目、排查健康检查异常或筛选 CVE。[视频](docs/public/showcase/dashboard.mp4)

![五个项目的概览，包含 CPU 和内存用量排名、健康检查异常、后台任务和 CVE 摘要](docs/public/showcase/dashboard.jpg)

**macOS 菜单栏。** 查看 CPU 和内存用量，点击图标打开项目概览。[截图与说明](docs/guide/macos.md#menu-bar-companion) · [视频](docs/public/showcase/menu-bar.mp4)

**AI。** 对比本地应用和命令行工具的 CPU、常驻内存和进程数，并查看 codeburn 的 Token 用量与 API 等效费用。[AI 页面与截图（英文）](docs/guide/interface.md#ai)

**项目。** 查看 Email Outreach 的主要进程和后台进程、资源用量历史、运行时版本和健康检查结果。

![选中 Email Outreach 的项目页面，显示 CPU 和内存趋势、运行时版本及进程状态](docs/public/showcase/projects.jpg)

更多截图和操作说明见[端口、日志与历史记录（英文）](docs/guide/interface.md)和 [CVE 详情（英文）](docs/guide/software.md)。

[参与贡献（英文）](CONTRIBUTING.md) · [更新日志（英文）](CHANGELOG.md) · [安全报告（英文）](SECURITY.md) · [MIT 许可证](LICENSE)
