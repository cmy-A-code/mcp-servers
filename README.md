# mcp-servers

Self-contained stdio MCP servers (Node.js, zero or minimal deps):

| Folder | What it does |
| --- | --- |
| `osm-mcp/` | Global geocoding, reverse geocoding, routing and nearby search via OpenStreetMap (no API key). |
| `travel-helper/` | Exchange rates, plug/voltage and emergency numbers (no API key). |
| `qweather-bridge/` | QWeather direct bridge (API host + key via env/args). |
| `tmap-bridge/` | Tencent Map WebService bridge (API key via env/args). |

Run each with `node <folder>/server.js` and configure it as a stdio MCP server in your client.
API keys are supplied at runtime — nothing is embedded in the code.

## License

MIT
