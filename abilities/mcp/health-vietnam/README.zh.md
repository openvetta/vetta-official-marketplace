# Health Vietnam 健康科普与临床计算

此可选能力使 Vetta 通过 Streamable HTTP 免密钥直连 Health Vietnam 托管的远端服务：<https://healthvietnam.com/mcp>。无需注册账号、API Key 或安装本地运行环境。

在线 `tools/list` 公开 12 个只读工具（包含上游 `mcp/README.md` 重点介绍的 5 个核心医学指南、知识图谱、专科聚合、主题列表与工具推荐工具，以及 7 个临床公式计算、循证方法学、健康自测评分、越南医保薪资测算、医疗名录检索、医疗岗位与职业图谱工具），可通过服务调用 37 个无状态医学与健康公式。

配套开源仓库（<https://github.com/healthvietnam/healthvietnam.com>）还以 **CC-BY-4.0** 协议（[DOI 10.5281/zenodo.25181432](https://doi.org/10.5281/zenodo.25181432)）提供 5 个可安装 `SKILL.md` 临床与营养技能（`npx skills add healthvietnam/healthvietnam.com`）、16 个核心 WHO 亚太与国际临床计算器（网页目录共 41 个计算器与筛查工具）以及覆盖 28 个专科、961 个 A-Z 主题的 15 语种医疗健康目录。

所有结果仅作科普与循证参考，不能替代执业医师诊断。请勿向远端查询发送包含个人身份或隐私病历（PII/PHI）的数据，仅传入去标识化数值参数。
