# Word Book

轻量、可自托管的个人词汇本。通过开放 API 收录和批量导入原文、译文与语言类型，记录学习事件、识别薄弱词，并提供多种导出格式。词条语言默认是英语（`en`），也可使用 BCP 47 语言标签记录其他语言，例如 `ja`、`fr` 或 `es-ES`。

## 运行

项目固定使用 Node.js `v22.23.1`。

```bash
fnm use
npm install
npm run dev
```

访问 `http://127.0.0.1:3000`。默认数据库为 `data/word-book.db`，通过 `DATABASE_PATH` 可修改路径。音频默认保存到数据库同级的 `media/` 目录，也可通过 `MEDIA_PATH` 单独指定。设置 `API_KEY` 后，除健康检查外的 API 必须携带 `Authorization: Bearer <token>` 或 `X-API-Key`。

## API

完整机器可读契约位于 [`/openapi.json`](http://127.0.0.1:3000/openapi.json)，本地文件为 `public/openapi.json`。

### 可保存的词条信息

通过 `POST /api/v1/words` 创建词条，或通过 `PATCH /api/v1/words/:id` 修改词条。创建时仅 `original` 必填；没有传入 `language` 时自动保存为英语 `en`。同一 `(language, original)` 已存在时返回 `409`；客户端重试创建请求应携带唯一的 `Idempotency-Key`，同一 key 重试返回原词条和 `200`。

| 字段 | 说明 | 创建时可写 |
| --- | --- | --- |
| `original` | 原文，例如 `retain` 或 `bonjour` | 否，必填 |
| `language` | 原文语言的 BCP 47 标签；默认 `en`，可填 `fr`、`ja`、`es-ES` 等 | 是 |
| `phoneticUs` / `phoneticUk` | 美式 / 英式音标 | 是 |
| `audioUsUrl` / `audioUkUrl` | 美式 / 英式发音的 HTTP(S) URL 或 `data:audio/...` 媒体 URI | 是 |
| `information` | 唯一固定信息组：词头、变体、义项级定义/翻译/语法/分类/例句/交叉引用、词形、搭配、习语、短语动词、词汇关系、词源、频率档案与来源 | 是 |
| `featureGroups` | 动态功能组：`[{key,version,data}]`。`key` 为唯一 kebab-case 标识，`version` 为正整数 | 是 |
| `status` | 学习状态：`new`、`learning`、`weak`、`mastered`、`ignored`；创建后可通过 PATCH 修改 | 否（仅 PATCH） |

学习事件通过 `POST /api/v1/words/:id/events` 单独保存，可记录 `added`、`lookup`、`review`、`correct`、`incorrect`、`mastered` 以及事件的 `occurredAt`、`source`、`metadata`。服务自动维护 `id`、`syncId`、学习统计、复习时间和创建/更新时间；所有日期均以东八区 `YYYY-MM-DD HH:mm:ss+08:00` 保存和返回。HTTP 响应统一使用 camelCase，数据库内部字段不会暴露。

推送或导入词条时，只要提供 `audioUsUrl` 或 `audioUkUrl`，服务会下载 HTTP(S) 地址或解码 `data:audio/...` 媒体数据到本地媒体目录（单文件最大 20 MB），网页播放使用本地 `/media/:syncId/us` 或 `/media/:syncId/uk` 地址。数据库仅保存原始字段文本等词条元数据，不保存媒体文件。

导入一个词条：

```bash
curl -X POST http://127.0.0.1:3000/api/v1/words \\
  -H 'Authorization: Bearer <API_KEY>' \\
  -H 'Idempotency-Key: <UNIQUE_KEY>' \\
  -H 'Content-Type: application/json' \\
  -d '{"original":"retain","phoneticUs":"/rɪˈteɪn/","information":{"lemma":"retain","entryType":"word","variants":[],"definitions":[],"forms":[],"collocations":[],"idioms":[],"phrasalVerbs":[],"relations":[],"etymology":null,"frequencyProfiles":[],"provenance":[]},"featureGroups":[{"key":"review-plan","version":1,"data":{"intervalDays":3}}]}'
```

批量导入多个单词。`POST /api/v1/imports` 支持 `generic-json` 或 `generic-csv`，使用预校验和 SQLite 事务；任一条无效时不会写入部分结果：

```bash
curl -X POST http://127.0.0.1:3000/api/v1/imports \\
  -H 'Authorization: Bearer <API_KEY>' \\
  -H 'Content-Type: application/json' \\
  -d '{"adapter":"generic-json","data":[{"original":"retain"},{"original":"bonjour","language":"fr"}]}'
```

`POST /api/v1/exports` 支持 `generic-json`、`generic-csv` 和 `baicizhan-text`。`baicizhan-text` 会按行输出 `word,`；工作台默认导出薄弱词，也可切换全部词条、学习中、已掌握或今日复习。

## CLI

```bash
npm link
word-book weak
word-book export baicizhan-text
```

## Docker 更新约定

Word Book 的外部端口固定为 `3000`，历史数据保存在 Docker 命名卷 `word-book_word-book-data` 中。

更新项目时，只能停止和重建本项目的 Compose 容器：

```bash
docker compose down
docker compose up -d --build
```

不要重启 Docker Desktop，不要停止其他项目容器，也不要使用 `docker compose down -v`、`docker volume rm word-book_word-book-data` 或其他删除数据卷的命令。完成后通过 `curl http://127.0.0.1:3000/api/v1/health` 检查服务。

## 开发质量

```bash
npm run check
npm test
```

## 数据迁移与后台任务

SQLite 结构通过 `migrations/` 中按序号排列的 SQL 文件升级；服务启动时会在同一事务内执行未应用的迁移，并记录到 `schema_migrations`。Drizzle schema 位于 `src/schema.ts`，新增表或字段时需同步提交对应的 SQL migration。

音频下载已改为持久化后台任务：写入词条会立即返回，`background_jobs` 中的任务由服务进程异步处理，失败最多重试三次，重启后未完成任务会继续执行。
