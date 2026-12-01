# COROS data connection

A bundle for DeepSeek Harness that connects [COROS MCP](https://mcp.coros.com/mcp) and adds a COROS entry to the left sidebar.

## What it adds

- A **COROS panel entry** in the left sidebar (opens a central panel).
- A **`coros` MCP server row** (`@deepseek-ai/dsh-mcp-client`, streamable HTTP against `https://mcp.coros.com/mcp`). Once authorized, the agent sees `mcp__coros__*` tools for workouts, sleep and health data, and training plans.

## Connect

1. Open the COROS panel from the left sidebar.
2. Click **Connect COROS**; the panel shows a login link.
3. Open the link, sign in to your COROS account and authorize access.
4. The panel finishes the connection automatically; the MCP server connects with the fresh token.

Authorization is stored in the local credential store (`COROS_ACCESS_TOKEN` plus a grant record). **Disconnect** in the panel clears both. Tokens are refreshed automatically; COROS access tokens last 30 days and refresh tokens rotate on use.

## Notes and limits

- The connection requires a one-time interactive COROS login in a browser (COROS MCP uses OAuth 2.0).
- The agent cannot sign in on your behalf; login stays a user-only panel action.
- Data access is scoped to the authorizing COROS account.
