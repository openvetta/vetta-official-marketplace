# Health Vietnam

This optional Ability connects Vetta to the zero-auth remote Health Vietnam MCP server at <https://healthvietnam.com/mcp> (Streamable HTTP). No account, email, API key, or local runtime is required.

Live `tools/list` exposes 12 read-only tools (the 5 core medical guide, knowledge-graph, hub, topic, and tool-recommendation tools highlighted in upstream `mcp/README.md`, plus 7 specialized clinical calculator, methodology, health-screener, Vietnam salary/insurance, directory, healthcare-jobs, and career-graph tools) and 37 stateless calculators callable via MCP.

The companion repository (<https://github.com/healthvietnam/healthvietnam.com>) also publishes 5 installable `SKILL.md` clinical and nutrition skills (`npx skills add healthvietnam/healthvietnam.com`), 16 core WHO Asia-Pacific and international clinical calculators (41 calculators and screeners on the web directory), and a 15-language healthcare directory across 28 specialties and 961 A-Z health topics under **CC-BY-4.0** ([DOI 10.5281/zenodo.25181432](https://doi.org/10.5281/zenodo.25181432)).

This endpoint provides educational and clinical-reference calculations only and does not replace licensed medical advice. Do not send personally identifiable health records (PII/PHI) in queries; use de-identified numeric parameters only.
