# 用大模型完善英语学习词条的可行性、风险与成本

研究日期：2026-07-17。结论针对本仓库的英语学习词典词条（定义、中文释义、例句、词形、搭配、短语、词汇关系、词源、标签等），而不是让模型替代已授权的出版词典。

## 结论

**可行，但只能作为“候选内容生成 + 质量控制”链路，不能把模型输出当作词典事实直接批量入库。**

对于有可靠来源的词头、词性、词形和义项骨架，模型很适合补齐中文学习释义、难度适配的原创例句、展示文案和格式归一；这些任务的收益高、可自动检验的比例也高。对于义项边界、语法限制、搭配、语域/地区标签、CEFR、词频、词源、同反义关系和短语动词义项，模型可以提出候选，但必须用获授权的结构化词典或语料验证，或由编辑审核后才能发布。

不能以“模型看起来答对”为准确度标准。NIST 将生成式 AI 的 **confabulation** 定义为模型自信地产生错误或虚假内容，并指出文本输出尤其容易出现该问题；这正对应词典产品中最危险的“貌似专业但不可追溯”的错误。[NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)（第 2.2 节）

因此，产品上可接受的准确度不是一个全局百分比，而应按字段、来源和审核状态承诺：

| 内容类别 | 是否适合 LLM 首次生成 | 发布门槛 |
| --- | --- | --- |
| 中文释义草稿、学习提示、原创例句译文 | 是 | 结构校验、敏感性/重复检测；抽样人工审查。 |
| 基于已授权义项骨架的例句 | 是 | 不得改变义项；自动检查目标词、词性、语法和语义贴合度，低置信度转人工。 |
| 词形、发音、词性、义项切分 | 否，最多做候选 | 必须来自词典/形态学资源，或人工确认。 |
| 搭配、短语动词、习语、同反义词、语域、CEFR、词频、词源 | 否，最多做候选 | 逐项保留权威来源并校验；无来源不得标为事实。 |

## 为什么不能直接信任模型

1. **事实幻觉与义项错配。** 模型可能给出不存在的义项、把低频/过时义项当常用义，或把搭配与错误义项绑定。NIST 明确把这类自信错误称为 confabulation；结构化 JSON 只能限制字段形状，不能证明字段为真。[NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)
2. **学习危害比一般问答更高。** 词条会被长期存储、复习和导出，单次错误会反复强化；尤其是可数性、及物性、介词搭配、语域和例句自然度，错误会直接伤害产出能力。当前仓库的字段审计也确认这些信息需要义项级归属与来源，而不是词头级自由文本。[现有字段审计](dictionary-field-audit.md)
3. **版权与许可风险。** 出版词典的定义、例句、例句翻译、音频、词源编排和数据库结构通常受版权、数据库权或合同条款保护。让模型“根据 Oxford/Cambridge 补全”并不自动取得再发布许可，且可能近似复述受保护文本。Cambridge 的官方入口明确将 Dictionary data 作为可授权用于语言处理和其他应用的数据；Oxford Languages 则以 API/定制数据集提供其专家维护的语言数据。[Cambridge data licensing](https://dictionary.cambridge.org/us/license.html)，[Oxford Languages](https://languages.oup.com/)。NIST 将版权/知识产权、训练数据记忆和第三方权利侵害列作 GAI 风险；发布前需要针对数据源做尽调与侵权响应流程。[NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)（Intellectual Property 风险与治理建议）
4. **来源污染与提示注入。** 若把网页、用户笔记或未信任的抓取文本直接拼进提示词，内容可包含指令、错误事实或版权文本，诱导模型越过生成约束。应把外部内容当作不可信数据，隔离为引用字段，禁止其拥有系统/开发者指令优先级。
5. **隐私与供应商数据处理。** 用户的私有笔记、学习记录和导入文本若送入第三方 API，需依据供应商的数据保留与训练政策、地区和合同条款进行数据分类。NIST 将泄露、未授权使用和再识别列为 Data Privacy 风险。[NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)（第 2.4 节）
6. **偏差与语言变体。** 模型往往偏向高频美式英语或训练数据中的主流写法，可能错误抹平 BrE/NAmE、正式/非正式、冒犯性和学科语域差异。不能因输出流畅就自动替换权威标签。

## 推荐的实现边界

采用“**权威事实在前，LLM 补充在后**”的流水线：

1. 从已取得使用和再发布授权的词典 API、开放词汇资源或自建语料取得 `lemma`、词性、义项 ID、词形及其 `sourceRef`；不要抓取网页来构建可发布词典。
2. 以一个已确认的 `senseId` 为最小生成单元，让模型只生成指定字段，例如中文学习释义、原创例句、例句译文和学习提示；提示中明确禁止新增义项、词性、事实标签与来源声明。
3. 使用 JSON Schema 严格输出，并设置每字段长度、语言、枚举值、例句必须包含目标词形等机械规则。供应商的 Structured Outputs 可帮助模型遵循 JSON Schema，但官方文档也说明它处理不了“值是否真实”的业务语义，仍需应用层验证。[OpenAI Structured Outputs 文档](https://platform.openai.com/docs/guides/structured-outputs)
4. 实施双层质检：程序规则（schema、重复、违禁声称、目标词覆盖、长度、来源完整）+ 独立的模型/人工复核（义项一致、中文准确、例句自然、无版权近似复述）。复核模型与生成模型不应共享同一提示或仅让其“自我打分”。
5. 给每个生成字段存储 `provider`、`model`、`promptVersion`、`generatedAt`、`sourceRefs`、`validationStatus`、`reviewer`、`reviewedAt` 和 `confidence`。未审核内容只显示为“AI 草稿”，不要与已授权词典事实混排。
6. 上线前建立分层评测集：高频词、多义词、短语动词、英美变体、学术/敏感词、专名和用户常错词；由双人或仲裁编辑标注。按字段报告 precision、严重错误率、人工退回率、来源缺失率和每个通过词条的成本；达到预定门槛才扩大覆盖。

NIST 对生成式 AI 的治理建议包括测量与评估、记录 human oversight 角色，以及把知识产权与数据隐私纳入供应商/采购评估；上述设计将这些原则映射到词条工作流。[NIST AI 600-1](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)（MEASURE / MANAGE 行动项）

## 成本模型与量级

以下仅为 **API 推理成本的可复算示例**，不含授权词典/语料、存储、队列、观测、人工编辑、税费和汇率；价格随时可能变化，采购前必须以供应商价格页复核。[OpenAI API Pricing](https://openai.com/api/pricing/)

假设每个词条一次生成输入 `1,200` tokens、输出 `1,000` tokens；再用一次独立校验输入 `600`、输出 `250` tokens。以下以“输入 USD 0.25 / 百万 tokens、输出 USD 2.00 / 百万 tokens”的**预算假设**举例（上线当日必须从价格页和实际选用模型重新取价）：

| 项目 | 单词条成本 | 100 万词条成本 |
| --- | ---: | ---: |
| 生成 | USD 0.00230 | USD 2,300 |
| 独立模型校验 | USD 0.00065 | USD 650 |
| 合计（未含重试与人工） | **USD 0.00295** | **USD 2,950** |

公式为 `N * ((Tin_gen * Pin + Tout_gen * Pout + Tin_check * Pin + Tout_check * Pout) / 1,000,000)`。若输入/输出翻倍，费用近似翻倍；长词源、多个例句和大量搭配会显著推高输出 token。选择更便宜模型会降 API 费，但通常提高抽检、回退与人工成本，不能只比较每百万 token 单价。

### 真正的成本风险

* **最大不确定项通常是内容授权和人工质检，而非 token。** 商业词典 API 的再发布、缓存、翻译、音频和商业规模条款需逐家询价；没有授权时，低 API 成本不能抵消侵权或下架风险。
* **重试与无效生成会放大账单。** 需设置每词条 token 上限、最大重试次数、幂等键、按词条成本日志、每日/每月预算上限和异常熔断；缓存已确认的义项骨架及相同请求。
* **批量与缓存仅是优化，不是预算依据。** 如果供应商当期支持 Batch 或 cached input，可降低特定请求价格，但其适用条件、延迟和价格应在实施时逐项确认，不应预先把折扣写进业务承诺。
* **人工复核必须入预算。** 以“只审核风险字段/低置信度项”的抽检策略启动，先用 1,000--5,000 个有金标准的词条测出退回率，再按实际每条审核时间估算扩容成本。

## 建议的 Go / No-Go 标准

可以做小规模试点，但不建议直接全库完善。试点通过后再扩大，最低应满足：

* 有书面确认的源数据与再发布许可，或所有发布内容均为可合法使用的自建/开放来源；
* 所有词典事实能定位到 `sourceRef`，模型内容有清晰状态和版本追溯；
* 高风险字段默认不由模型定稿；
* 在盲测集上分别公布字段级指标，并把“严重学习错误”设为阻断指标，而不是只看总体满意度；
* 设置 API 与人工的总预算、速率限制、审计日志、删除/更正流程，以及供应商数据处理审查；
* 有编辑回滚能力：模型版本、提示版本或来源变更后，可以定位并撤回对应批次。

在这些条件具备时，LLM 完善词条的准确度对“辅助学习内容”可以接受，且有明确的成本上限；对“权威词典事实”，准确度与法律可接受性都不能靠 LLM 本身担保，应以授权数据源和编辑治理担保。

## 一手资料

* [NIST AI 600-1: Artificial Intelligence Risk Management Framework: Generative Artificial Intelligence Profile](https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf)，美国国家标准与技术研究院，2024。
* [OpenAI API Pricing](https://openai.com/api/pricing/)，模型输入、输出、缓存与 Batch 的当前计费页；访问日期 2026-07-17。
* [OpenAI Batch API](https://platform.openai.com/docs/guides/batch)，离线批处理的时效和价格折扣规则；访问日期 2026-07-17。
* [OpenAI Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs)，JSON Schema 输出约束的功能与限制；访问日期 2026-07-17。
* [Cambridge Dictionary data licensing](https://dictionary.cambridge.org/us/license.html)，官方词典数据授权入口；访问日期 2026-07-17。
* [Oxford Languages](https://languages.oup.com/) 与 [Language data for AI](https://languages.oup.com/solutions/language-data-for-ai/)，官方语言数据、API 与 AI 数据解决方案入口；访问日期 2026-07-17。
* [Oxford Advanced Learner's Dictionary: take](https://www.oxfordlearnersdictionaries.com/definition/english/take_1) 与 [Cambridge Dictionary: take](https://dictionary.cambridge.org/dictionary/english/take)，用于理解权威学习词典内容具有义项级结构，不能以模型自由文本替代；访问日期 2026-07-17。
