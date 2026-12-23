# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**. If that button is not available, open an issue that only asks for a private contact, without any details. Do not describe an unfixed vulnerability in public.

Include the affected surface (library, HTTP server, CLI, MCP server, Python client or web terminal), the version or commit, and steps to reproduce.

## Supported versions

Fixes are made on the `main` branch.

## Design

- No runtime dependencies.
- Outbound requests go only to a fixed HTTPS host allowlist; redirects are checked on every hop and the response size is limited.
- The HTTP server binds to `127.0.0.1` by default, is read-only, rate limited and uses request timeouts.
- The MCP server communicates over stdio only.
