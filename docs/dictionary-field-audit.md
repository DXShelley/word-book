# 单词固定信息组字段审计

审计日期：2026-07-17。目标是将当前 Word Book 的固定信息组与英语学习词典的实际词条结构核对；不评估学习状态、复习计划和统计等功能数据。

## 当前契约

当前词典字段为 `original`、`language`、英/美音标与音频、`definitions`（`partOfSpeech -> senses -> definition/translations/labels/examples`）、`forms`、`collocations`、`phrases`、`synonyms`、`antonyms`、`wordFamily`、`etymology`、`frequency`、`levels`、`tags`、`notes`、`dictionarySource`。`featureGroups` 是扩展功能数据，不应承担词典事实。

## 一手资料

| 词典 | 官方词条 | 可直接确认的词条组成 |
| --- | --- | --- |
| Cambridge Dictionary | [take](https://dictionary.cambridge.org/dictionary/english/take) | 词头、词性、英/美 IPA 与音频、不规则词形、义项、义项引导词、定义、义项标签/地区、例句、SMART Vocabulary、短语块、短语动词和习语。 |
| Oxford Advanced Learner's Dictionary | [take](https://www.oxfordlearnersdictionaries.com/definition/english/take_1) | 词头、词性、BrE/NAmE IPA 与音频、词形表、义项定义、义项语法、用法标签、释义补充、例句/额外例句、同义词、主题与 CEFR、搭配、词源、习语、短语动词。 |
| Merriam-Webster | [take](https://www.merriam-webster.com/dictionary/take) | 词条通常呈现发音、变体、定义/义项、例句、同义词、词源、短语和相关内容。本次命令行访问受 Cloudflare 挑战拦截，故此项应在浏览器中复核，不以抓取结果作为细粒度字段证据。 |

Cambridge 与 Oxford 是本次字段判断的可重复一手依据。两者均把部分内容绑定到具体词性或具体义项，而非仅绑定词头。

## 覆盖情况

| 官方常见内容 | 当前状态 | 结论 |
| --- | --- | --- |
| 词头、词性、英/美发音、定义、例句、用法标签、词形、词源、搭配、短语、同反义词、词族 | 已有入口 | 保留，但其中若干字段的内部结构不足。 |
| 义项 CEFR、领域/主题、地区和语域 | 仅有顶层 `levels`、`tags` 与自由文本 `labels` | 不足。一个词的不同义项可有不同 CEFR、领域和用法限制，顶层归属会失真。 |
| 可数性、及物性、动词论元/句型、被动限制等语法 | 无 | 严重缺口。Oxford 将这些作为义项级语法信息展示；不能可靠地塞进标签。 |
| 释义补充（gloss）、用法说明（usage note） | 无 | 缺口。定义外的限制、辨析和补充说明不能由中文翻译代替。 |
| see also、compare、同义词辨析等交叉引用 | 无结构化归属 | 缺口。当前全词级 `synonyms` 无法说明它对应哪个义项或关系类型。 |
| 习语、短语动词的自身义项 | `phrases` 为 `{text,translation,note}` | 严重缺口。它们是有词性、多个义项、标签和例句的微型词条，不是一个文本标签。 |
| 搭配的句型/类别及义项归属 | `collocations` 为通用三文本字段 | 缺口。无法表示 `verb + noun` 等模式、例句或“属于义项 2”。 |
| 拼写/大小写/地区变体 | 无 | 缺口。例如英美拼写变体、可替代词形应可追踪到主词条。 |
| 字段、义项、例句的来源、链接、许可与采集时间 | 仅有 `dictionarySource` 字符串 | 严重缺口。既不能审计内容来源，也不能处理不同出版社、不同许可或本地化来源。 |
| 词频的语料、指标、排名/分档和来源 | 裸整数 `frequency` | 缺口。该值无单位，无法比较或复现。 |

## 应加入固定信息组的内容

以下是“信息组一次定义、全面覆盖”的最小必要补齐；应在下一版固定契约中一次性确定，而不放进 `featureGroups`。

1. 义项级 `grammar`：至少覆盖 `countability`、`transitivity`、`patterns`、`constraints`。这解决 noun countable/uncountable、verb transitive/intransitive、常见句型和 `no passive` 等核心词典事实。
2. 义项级 `levels`、`domains`、`usage`、`regions`：不要只在顶层放 `levels/tags/labels`。`usage` 与 `regions` 应是受控值，`domains` 为学科/主题；`labels` 可作为展示别名，但不应承载语义。
3. 义项级 `gloss`、`usageNotes`、`crossReferences`：分别承载补充释义、较长用法说明、`see also`/`compare`/`synonym note`，并显式记录关系类型和目标词条。
4. 稳定标识：为词性组和义项增加 `id`，并定义显示顺序。所有义项级例句、搭配、同反义词、交叉引用都通过该标识归属，避免后续重排导致引用错位。
5. `variants`：记录拼写、地区、大小写、缩略和替代形式及其与词头的关系。
6. `provenance`：以数组替代单一 `dictionarySource`，每项至少包含 `publisher`、`edition`、`url`、`retrievedAt`、`license`；需要时可在义项/例句层引用来源 ID。中文翻译及其例句译文也应有 `locale`、`provider/source` 与质量状态。
7. 结构化 `frequency`：至少为 `metric`、`corpus`、`value`、`rank` 或 `band`、`source`，禁止只保存无单位整数。

## 应重构而非仅新增的字段

1. `forms`：通用 `{text,translation,note}` 不能固定表达词形类别或各变体发音。应改为明确的 `form`、`kind`、`pronunciations`、`labels`、`sourceRef`。
2. `phrases`：拆分 `idioms` 与 `phrasalVerbs`，每项使用可定义的迷你词条结构（词性、义项、标签、例句、来源），而不是三段文本。
3. `collocations`：至少加入 `pattern`、`category`、`senseId`、`examples`；否则搭配与目标义项会错配。
4. `synonyms` / `antonyms`：至少加入 `senseId`、`relation`、`note`、`sourceRef`。同义关系不是整个词头的单一事实。
5. `wordFamily`：加入 `partOfSpeech`、`relation`（派生、屈折、复合等）和来源，不能仅依赖自由文本说明。
6. `etymology`：从字符串升级为含 `text`、`languages`、`period`、`sourceRef` 的固定对象；词源本身也是可核验内容。

## 不应加入固定词典信息组

`status`、`nextReviewAt`、查询/答题计数、同步标识、创建与更新时间是实体或学习功能元数据，不是词典事实。它们可保留在单词实体/功能组，但不应污染“信息组永不变”的词典契约。图片、词云、每日推荐等也不是所有词条都成立，不建议加入固定信息组。

## 决策建议

当前结构适合“展示一个基本词义”，但不足以作为一次定型的英语学习词典契约。优先级最高的是义项级语法、义项级等级/领域/用法、义项稳定 ID、短语动词/习语的定义结构，以及可审计的来源模型。先定这些结构，再迁移 `forms`、搭配和词汇关系；不要用动态功能组或自由文本 `note` 回避这些核心词典事实。
