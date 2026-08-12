# 声笺

声笺是一个运行在本机的文字转语音工作台。文件解析和编辑留在本机；合成时文本会发送至微软 Edge 在线朗读服务。

当前 v0.5 版本支持：

- 粘贴文本、新建多个文档，或批量导入 UTF-8 编码的 TXT / MD 文件；
- 获取并缓存在线中文音色；
- 调整并自动保存音色、语速、音调和音量；
- 试听文本开头最多 200 个字符；
- 自动按自然句切分朗读段，通过单工作线程顺序生成；
- 显示任务进度和预计剩余时间，支持取消、失败续跑和重新生成；
- 使用 SQLite 保存任务历史，支持删除任务和下载独立朗读段 MP3；
- 全部朗读段完成后调用本机 FFmpeg 无损拼接，并优先提供一个完整 MP3；
- 合并失败时保留全部朗读段，安装或修复 FFmpeg 后可以单独重新合并；
- 服务重启后恢复未完成任务，并提供超时和网络错误反馈。
- 多选完整音频并一次下载为 ZIP，自动处理同名文件；
- 将完整音频就绪的已完成任务归档到独立历史任务界面；
- 在历史任务中调整多个音频的顺序，并合并下载为一个新 MP3，原始音频保持不变；
- 没有活动任务时自动停止页面轮询，减少无意义的后台请求。

## 本地运行

首次安装依赖：

```bash
./scripts/setup.sh
```

完整 MP3 合并需要系统已安装 FFmpeg。macOS 可以执行：

```bash
brew install ffmpeg
```

以后使用一条命令启动前后端：

```bash
./scripts/dev.sh
```

然后打开 <http://127.0.0.1:5173>。

## 验证

```bash
cd app/server
../../.venv/bin/pytest
../../.venv/bin/mypy src

cd ../web
npm test
npm run build
```

## 项目结构

- `app/server`：FastAPI 本地服务与 `edge-tts` Provider。
- `app/web`：React + TypeScript 方案一生产界面。
- `prototypes/homepage-wireframe`：可丢弃的界面探索原型，不属于生产应用。
- `specs/basic-mvp.md`：基础版本的需求和验收边界。
- `specs/task-workflow.md`：v0.2—v0.5 任务工作流和 API 规格。
- `specs/output-management/`：v0.5 输出管理需求、技术设计和实施计划。

当前版本不包含 DOC / DOCX、字幕、其他音频格式转换或 2 万字压力验收。
