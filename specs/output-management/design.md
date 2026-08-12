# 声笺 v0.5 输出管理设计

## 1. 设计目标

在不改变现有合成链路的前提下，为完整音频增加归档、批量交付和跨任务合并能力。任务与音频仍以 SQLite 和本地文件为唯一事实来源，不复制历史记录，不引入账号、云存储或新的在线服务。

## 2. 界面设计规格

### Purpose Statement

本次界面让批量生成用户从“等待结果”自然进入“整理输出”。工作台聚焦正在生成或仍需处理的合成任务；历史任务聚焦已经归档、可批量下载和可组合处理的完整音频。

### Aesthetic Direction

Industrial / utilitarian。延续声笺现有克制的本地生产工具气质，以明确状态、紧凑操作和稳定层级为主，不引入装饰性页面风格。

### Color Palette

- 主色 `#0F766E`：主要操作、选中状态和音频顺序编号。
- 页面底色 `#F5F7F6`：工作区背景。
- 表面色 `#FFFFFF`：面板与操作台。
- 正文色 `#172321`：标题和主要信息。
- 危险色 `#B42318`：永久删除和不可恢复提示。

这些颜色沿用现有品牌令牌，是对通用 UI 规则的项目级覆盖。

### Typography

沿用现有 `Avenir Next`、`PingFang SC` 和 `Microsoft YaHei` 字体链；数字序号沿用 `SFMono-Regular`。不新增网络字体，保证本地工作台无额外资源依赖。

### Layout Strategy

- 顶栏品牌右侧增加“工作台 / 历史任务”一级切换，与服务状态形成非对称三段布局。
- 工作台保留现有宽编辑区 + 窄语音设置区，下方合成任务增加批量选择工具条。
- 历史任务采用 `8 / 4` 非对称结构：左侧为可多选历史列表，右侧为固定音频处理台。
- 窄屏下历史列表与处理台改为上下排列；操作按钮保持至少 44px 触控高度。
- 图标继续统一使用 Lucide，不使用 Emoji。

## 3. 用户流程

```mermaid
flowchart LR
    A["批量创建合成任务"] --> B["完整音频就绪"]
    B --> C{"用户操作"}
    C -->|"批量下载"| D["下载一个 ZIP"]
    C -->|"清除已完成"| E["归档到历史任务"]
    E --> F["历史任务多选"]
    F --> G["调整音频顺序"]
    G --> H["合并并下载一个 MP3"]
```

## 4. 数据模型

### SQLite 迁移

`tasks` 表新增：

```sql
archived_at TEXT NULL
```

- 现有数据迁移后默认 `NULL`，继续显示在工作台。
- 归档使用 UTC ISO 8601 时间；取消归档不在 v0.5 范围内。
- `TaskSummary` 暴露 `archived_at: Optional[str]`，前端以其是否为空判断任务所在视图。
- 增加 `tasks_archived_at_idx`，支持两个视图稳定查询。

### 归档约束

可归档条件集中在仓储层：

```text
status = completed
merge_status = ready
full_audio_path 非空
archived_at IS NULL
```

归档只更新 `archived_at / updated_at`，不修改生成状态、合并状态和音频路径。

## 5. 后端模块边界

### TaskRepository / TaskManager

- `list_tasks(archived: bool)`：分别查询工作台或历史任务。
- `archive_completed()`：单事务归档所有符合条件的任务并返回数量。
- `complete_audio_sources(task_ids)`：保持输入 ID 顺序，原子验证任务存在、完整音频就绪且文件路径已登记。
- 现有生成、重试、重新合并与删除流程保持不变。

### OutputManager（新增）

负责输出集的交付与跨任务音频处理，不负责合成任务生命周期：

- `create_batch_archive(task_ids)`：创建临时 ZIP，处理安全文件名和同名序号。
- `merge_complete_audio(task_ids, title)`：把不同任务目录中的完整 MP3 以安全数字名暂存到临时目录，再复用 `AudioMerger` 按传入顺序合并。
- 返回 `TemporaryArtifact(path, filename, media_type)`；响应完成后调用 `cleanup()` 删除整个临时目录。
- 临时根目录位于 `app/server/data/tmp`，服务启动时清除上次异常退出遗留的临时目录。

### AudioMerger

维持“输入位于同一受控目录”的安全边界。跨任务合并由 `OutputManager` 使用硬链接暂存来源文件；硬链接不可用时退回复制，不把数据库路径直接写进 FFmpeg 清单。

## 6. HTTP API

### 查询与归档

- `GET /api/tasks?archived=false`：工作台任务，默认行为。
- `GET /api/tasks?archived=true`：历史任务。
- `POST /api/tasks/archive-completed`：归档全部符合条件的已完成任务。

响应：

```json
{ "archived_count": 3 }
```

### 批量下载

- `POST /api/outputs/batch-download`

请求：

```json
{ "task_ids": ["task-a", "task-b"] }
```

响应为 `application/zip`，文件名 `声笺-完整音频-YYYYMMDD-HHmmss.zip`。

### 多音频合并

- `POST /api/outputs/merge`

请求：

```json
{
  "task_ids": ["task-b", "task-a"],
  "title": "章节合集"
}
```

`task_ids` 的顺序即合并顺序。响应为 `audio/mpeg`，文件名由安全化后的 `title` 生成。

### 错误语义

- `404`：任务不存在或已登记音频文件缺失。
- `409`：任务状态不允许归档、下载、合并或删除。
- `422`：ID 数量、重复 ID 或标题不符合请求约束。
- `502`：FFmpeg 合并失败且用户可以修复后重试。

批量操作采用全有或全无校验，不返回部分 ZIP 或部分合并结果。

## 7. 前端结构

### 顶级状态

`App` 增加 `activeView: "workspace" | "history"`：

- `workspace` 渲染现有编辑器、语音设置和当前合成任务。
- `history` 渲染新的 `HistoryWorkspace`，进入视图时加载一次历史任务。

### 当前合成任务

- `useTaskHistory` 默认请求未归档任务。
- 仅当存在 `queued / running` 或 `merge_status=merging` 时每秒刷新；否则停止定时器。
- 完整音频就绪的任务显示复选框和“批量下载”。
- “清除已完成”调用归档接口，反馈归档数量并刷新当前列表。

### 历史任务

- `useArchivedTasks` 只在进入历史视图、手动刷新或执行历史操作后请求。
- 左侧历史列表支持全选、单选、单条下载、查看朗读段、重新生成和永久删除。
- 永久删除使用原生确认对话框明确提示本地音频不可恢复。
- 右侧音频处理台显示选中任务的有序列表；上下按钮调整顺序，顺序同时用于合并请求。
- 选择 1 条时只允许批量下载；选择 2—50 条时允许合并下载。

### 下载处理

POST 下载请求通过 Blob 和临时对象 URL 触发浏览器保存；操作完成后立即撤销对象 URL。文件名优先读取 `Content-Disposition`，无法解析时使用稳定后备名。

## 8. 安全与可靠性

- Pydantic 限制批量下载 1—50 个唯一任务 ID，音频合并 2—50 个唯一任务 ID。
- 输出文件名统一移除路径分隔符、控制字符和平台保留字符。
- ZIP 条目只使用安全文件名，不接受客户端提供的条目路径。
- 所有任务路径必须来自 SQLite，且文件必须存在；客户端不能提交文件系统路径。
- 合并与 ZIP 临时目录使用随机目录名，不使用标题作为目录名。
- `FileResponse` 使用后台清理回调；异常路径使用 `finally` 清理。
- 合并来源和 ZIP 来源不删除、不修改。

## 9. 测试策略

已确认的公共测试边界：

1. **HTTP API**
   - 数据迁移与归档筛选。
   - 清除已完成只归档完整音频已就绪的任务。
   - 批量 ZIP 内容、顺序无关交付、同名唯一化和全有或全无错误。
   - 多音频按请求顺序合并、来源保留、失败语义与响应后清理。
2. **FFmpeg 系统边界**
   - 暂存输入顺序、合并错误映射、动态探测 FFmpeg 和临时文件清理。
3. **React 用户流程**
   - 两个一级视图切换。
   - 清除已完成并从当前列表消失。
   - 历史任务选择、排序、批量下载、合并下载和永久删除确认。
   - 无活动任务时停止每秒轮询。

## 10. 兼容与版本

- API 与前端版本升级为 `0.5.0`。
- 现有 `GET /api/tasks` 默认返回未归档任务，保证工作台现有调用继续工作。
- 现有单任务下载、分段下载、重新生成和删除端点保持不变。
- README 和任务工作流规格同步更新归档与输出处理能力。
