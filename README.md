# 朗读工作台

> 一个本地运行、面向长文本与多文档的 Edge TTS 语音生成工作台。

[![Release](https://img.shields.io/badge/version-0.5.0-0f766e)](https://github.com/Cai-zhiji/edge-tts-voice-studio)
[![Python](https://img.shields.io/badge/Python-3.9%2B-3776ab?logo=python&logoColor=white)](https://www.python.org/)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/license-MIT-172321)](LICENSE)

朗读工作台（Edge TTS Voice Studio）把文本编辑、语音预设、分段生成、任务恢复、完整音频合并和历史管理集中在一个浏览器界面中。应用在本机保存任务记录与音频文件，使用 `edge-tts` 调用微软 Edge 在线朗读服务生成语音。

本项目不是微软官方产品，也不隶属于 Microsoft 或 `edge-tts` 项目。

## 主要功能

### 文档与语音

- 在一个输入集合中创建、切换和编辑多个文档；
- 批量导入 UTF-8 编码的 TXT / Markdown 文件；
- 加载中文在线音色，并展示语言、性别和声音特点；
- 调整语速、音调和音量，最近一次语音预设保存在浏览器中；
- 试听当前文档开头最多 200 个字符。

### 稳定生成

- 按自然句边界拆分朗读段，避免一次提交过长文本；
- 使用单工作线程顺序生成，降低同时请求在线服务的压力；
- 展示合成任务进度和预计剩余时间；
- 支持取消、失败续跑、重新生成和服务重启后恢复；
- 已完成的朗读段会保留，重试时不会重复生成成功部分。

### 音频交付与历史管理

- 朗读段全部完成后，通过本机 FFmpeg 无损拼接为完整 MP3；
- FFmpeg 合并失败时保留朗读段，可修复环境后单独重新合并；
- 多选完整音频并批量下载 ZIP，同名文件自动追加序号；
- 把完成的合成任务归档至独立历史任务界面；
- 历史任务支持单选、全选、批量删除和按文件名自然排序；
- 可调整多条完整音频的顺序，并合并下载为一个新 MP3；
- 没有活动任务时停止页面轮询，减少后台请求。

## 运行效果与工作流程

```mermaid
flowchart LR
    A["输入或导入文档"] --> B["选择中文音色与参数"]
    B --> C["创建合成任务"]
    C --> D["按自然句拆分朗读段"]
    D --> E["顺序调用 Edge 在线朗读服务"]
    E --> F["FFmpeg 合并完整 MP3"]
    F --> G["下载、归档或跨任务合并"]
```

## 技术架构

```mermaid
flowchart TB
    UI["React + TypeScript + Vite"] -->|HTTP / JSON| API["FastAPI 本地服务"]
    API --> DB["SQLite 任务记录"]
    API --> Provider["edge-tts Provider"]
    Provider --> Online["Microsoft Edge 在线朗读服务"]
    API --> Segments["本地朗读段 MP3"]
    Segments --> FFmpeg["FFmpeg 无损拼接"]
    FFmpeg --> Output["完整 MP3 / ZIP / 合并音频"]
```

| 模块 | 技术 | 作用 |
| --- | --- | --- |
| Web | React、TypeScript、Vite | 文档编辑、语音设置、任务与历史界面 |
| API | FastAPI、Pydantic、Uvicorn | 参数校验、任务 API 和文件下载 |
| TTS Provider | edge-tts | 获取音色并请求在线朗读服务 |
| 任务仓储 | SQLite | 保存任务、朗读段和恢复状态 |
| 音频处理 | FFmpeg | 拼接任务朗读段和跨任务完整音频 |

## 环境要求

- Python 3.9 或更高版本；
- Node.js 18 或更高版本，以及 npm；
- FFmpeg（只有生成、合并完整 MP3 时需要）；
- 可访问微软 Edge 在线朗读服务的网络环境。

项目不需要申请 API Key。

### 安装 FFmpeg

macOS：

```bash
brew install ffmpeg
```

Ubuntu / Debian：

```bash
sudo apt update
sudo apt install ffmpeg
```

Windows 可以从 [FFmpeg 官方下载页](https://ffmpeg.org/download.html) 选择构建版本，并确保 `ffmpeg` 已加入 `PATH`。

安装后执行以下命令确认：

```bash
ffmpeg -version
```

## 快速开始

### 1. 克隆稳定分支

```bash
git clone https://github.com/Cai-zhiji/edge-tts-voice-studio.git
cd edge-tts-voice-studio
```

### 2. 安装依赖

macOS 或 Linux（需要 zsh）：

```bash
./scripts/setup.sh
```

脚本会创建 `.venv`、安装锁定的 Python 依赖，并安装前端依赖。若没有 FFmpeg，脚本会提示，但朗读段生成仍可使用。

Windows PowerShell 或需要手动安装时：

```powershell
py -m venv .venv
.\.venv\Scripts\python -m pip install -r app/server/requirements.lock
Set-Location app/web
npm ci
Set-Location ../..
```

### 3. 启动应用

macOS 或 Linux：

```bash
./scripts/dev.sh
```

Windows 或手动启动时，分别打开两个终端。

终端一：

```powershell
.\.venv\Scripts\python -m uvicorn voice_studio.main:app --app-dir app/server/src --host 127.0.0.1 --port 8000
```

终端二：

```powershell
Set-Location app/web
npm run dev
```

浏览器打开 <http://127.0.0.1:5173>。

## 使用方法

1. 在“整理文档”中粘贴文本，或批量导入 TXT / MD 文件；
2. 检查文档标题和内容，删除不需要生成的文档；
3. 选择中文音色，调整语速或展开更多声音设置；
4. 使用“试听当前文档”快速确认声音；
5. 点击“生成 MP3”，每个非空文档会创建一个合成任务；
6. 等待任务完成后下载完整 MP3，或展开朗读段分别下载；
7. 将完成任务移入历史任务，再进行批量下载、排序、跨任务合并或删除。

## 本地数据与隐私

应用默认把本地数据写入以下目录：

```text
app/server/data/       # SQLite 数据库
app/server/outputs/    # 朗读段、完整音频和任务输出
```

这两个目录已加入 `.gitignore`，不会被提交到 Git 仓库。

需要注意：

- 文档编辑、任务记录和生成后的音频保存在本机；
- 合成时，当前朗读段文本和语音参数会通过 `edge-tts` 发送到微软在线朗读服务；
- 请勿提交不适合发送至第三方在线服务的敏感、机密或受限制内容；
- 使用者应自行遵守相关服务条款、当地法律和内容授权要求。

## 项目目录

```text
.
├── app
│   ├── server
│   │   ├── src/voice_studio   # FastAPI、Provider、任务仓储与音频处理
│   │   └── tests              # 后端单元测试与 API 测试
│   └── web
│       └── src                # React 页面、组件、API 客户端与前端测试
├── scripts
│   ├── setup.sh               # 一键安装依赖
│   └── dev.sh                 # 一键启动前后端
├── specs                      # 功能规格与设计决策
├── .github/workflows/ci.yml   # GitHub Actions 持续集成
├── LICENSE
└── README.md
```

运行时数据库、音频、虚拟环境、前端依赖和构建产物都不会进入仓库。

## HTTP API 概览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 本地服务健康状态 |
| `GET` | `/api/voices?locale=zh-CN` | 获取中文音色 |
| `POST` | `/api/preview` | 生成短文本试听 |
| `POST` | `/api/tasks` | 创建合成任务 |
| `GET` | `/api/tasks` | 获取工作台任务 |
| `GET` | `/api/tasks?archived=true` | 获取历史任务 |
| `POST` | `/api/tasks/archive-completed` | 归档已完成任务 |
| `POST` | `/api/tasks/{id}/cancel` | 取消任务 |
| `POST` | `/api/tasks/{id}/retry` | 续跑失败或取消任务 |
| `POST` | `/api/tasks/{id}/regenerate` | 使用原参数重新生成 |
| `POST` | `/api/tasks/{id}/merge` | 重新合并任务完整音频 |
| `DELETE` | `/api/tasks/{id}` | 删除非活动任务和本地音频 |
| `GET` | `/api/tasks/{id}/audio` | 下载完整 MP3 |
| `GET` | `/api/tasks/{id}/segments/{position}/audio` | 下载单个朗读段 |
| `POST` | `/api/outputs/batch-download` | 批量下载完整音频 ZIP |
| `POST` | `/api/outputs/merge` | 按顺序合并多个完整音频 |

完整任务状态、参数和约束请参阅 [`specs/task-workflow.md`](specs/task-workflow.md)。

## 开发与验证

后端：

```bash
cd app/server
../../.venv/bin/pytest
../../.venv/bin/mypy src
```

前端：

```bash
cd app/web
npm test
npm run build
```

### 分支约定

| 分支 | 用途 |
| --- | --- |
| `main` | 稳定、经过测试、方便直接克隆使用 |
| `develop` | 日常开发与下一版本集成，功能完成后通过 Pull Request 合入 `main` |

建议从 `develop` 创建功能分支：

```bash
git switch develop
git pull
git switch -c feature/your-feature
```

## 当前边界

- 编辑器最多接收 20,000 个字符，但项目没有把 20,000 字压力测试作为自动化验收；
- 当前只导入 TXT 和 Markdown，不支持 DOC / DOCX；
- 不生成字幕，不提供 WAV 等其他音频格式转换；
- 项目依赖在线朗读服务，不是离线 TTS 引擎；
- 任务使用单工作线程，目标是稳定和可恢复，而不是高并发吞吐。

## 参与贡献

欢迎提交 Issue 和 Pull Request。提交代码前请：

1. 从 `develop` 创建功能分支；
2. 保持变更聚焦，并补充与行为相匹配的测试；
3. 确保后端 `pytest`、`mypy` 与前端测试、构建全部通过；
4. 在 Pull Request 中说明用户场景、实现方式和验证结果；
5. 不要提交生成音频、SQLite 数据库、个人文档或服务凭据。

## 致谢

本项目建立在许多优秀的开源项目之上，特别感谢：

- [`rany2/edge-tts`](https://github.com/rany2/edge-tts)：提供无需浏览器即可使用 Microsoft Edge 在线朗读服务的 Python 客户端，是本项目的核心语音 Provider；
- [FastAPI](https://github.com/fastapi/fastapi) 与 [Uvicorn](https://github.com/encode/uvicorn)：提供类型清晰、轻量高效的本地 HTTP 服务；
- [React](https://github.com/facebook/react)、[Vite](https://github.com/vitejs/vite) 与 [TypeScript](https://github.com/microsoft/TypeScript)：构成前端开发与构建基础；
- [FFmpeg](https://github.com/FFmpeg/FFmpeg)：负责朗读段与跨任务音频的可靠拼接；
- [Lucide](https://github.com/lucide-icons/lucide)：提供一致、克制的界面图标。

也感谢这些项目的维护者、贡献者与社区。请同时遵守各依赖项目自身的许可证和使用条款。

## 许可证

本项目使用 [MIT License](LICENSE) 开源。
