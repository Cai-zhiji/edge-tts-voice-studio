# 声笺

声笺是一个运行在本机的文字转语音工作台。文件解析和编辑留在本机；合成时文本会发送至微软 Edge 在线朗读服务。

当前基础版本支持：

- 粘贴文本或导入 UTF-8 编码的 TXT / MD 文件；
- 获取并缓存在线中文音色；
- 调整语速、音调和音量；
- 试听文本开头最多 200 个字符；
- 生成并下载 24 kHz、48 kbps、单声道 MP3；
- 显示本地服务状态、加载反馈和可恢复错误。

## 本地运行

首次安装依赖：

```bash
./scripts/setup.sh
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
- `specs/basic-mvp.md`：当前基础版本的需求和验收边界。

当前版本不包含批量任务、字幕、DOCX、音频合并、任务恢复或 FFmpeg 转换。
