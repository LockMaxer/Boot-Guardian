# BootGuardian

Cross-platform boot and startup diagnostics with AI-assisted, approval-gated repair plans. Runs on **Linux**, **macOS**, and **Windows**.

---

## What it does

1. **Collects read-only diagnostics** — runs a fixed list of safe, read-only OS commands (journalctl, bcdedit /enum, diskutil list, system_profiler, etc.), redacts personal data, and displays the results.
2. **Sends to any AI provider** — Anthropic Claude, OpenAI, Google Gemini, Mistral, Groq, DeepSeek, xAI, Ollama (local), LM Studio (local), or any OpenAI-compatible endpoint.
3. **Returns a structured repair plan** — findings, root causes, and individually reviewable commands with risk levels, rollback notes, and dry-run variants.
4. **Executes only what you approve** — each command must be explicitly checked. Critical-risk commands need a second confirmation. Every execution is audit-logged.

**Nothing runs automatically. No boot-changing command executes without your explicit per-command approval.**

---

## Quick start

```bash
git clone <this-repo> boot-guardian
cd boot-guardian
npm ci
npm run dev        # dev mode with hot reload
npm test           # run unit tests
npm run dist:linux # build AppImage + .deb
npm run dist:win   # build NSIS + MSI (run on Windows or CI)
npm run dist:mac   # build DMG + zip (run on macOS or CI)
```

---

## Adding a provider

Go to **AI Providers → + Add Provider**.

| Provider | Kind | Base URL | Notes |
|---|---|---|---|
| Anthropic | `anthropic` | *(auto)* | Uses `ANTHROPIC_API_KEY` env or stored key |
| OpenAI | `openai-compatible` | `https://api.openai.com/v1` | Uses `OPENAI_API_KEY` env or stored key |
| Gemini | `gemini` | *(auto)* | Uses `GEMINI_API_KEY` env or stored key |
| Mistral | `openai-compatible` | `https://api.mistral.ai/v1` | Uses `MISTRAL_API_KEY` env or stored key |
| Groq | `openai-compatible` | `https://api.groq.com/openai/v1` | Uses `GROQ_API_KEY` env or stored key |
| DeepSeek | `openai-compatible` | `https://api.deepseek.com/v1` | Uses `DEEPSEEK_API_KEY` env or stored key |
| xAI | `openai-compatible` | `https://api.x.ai/v1` | Uses `XAI_API_KEY` env or stored key |
| Ollama | `openai-compatible` | `http://localhost:11434/v1` | Check **Local** — no key needed |
| LM Studio | `openai-compatible` | `http://localhost:1234/v1` | Check **Local** — no key needed |
| Custom | `custom-openai-compatible` | your URL | Any OpenAI-compatible endpoint |

API keys are stored via **Electron `safeStorage`** (OS keychain on macOS, DPAPI on Windows, libsecret on Linux). Keys are never sent to the renderer process. If OS secure storage is unavailable, the key is held in memory only and must be re-entered after restart.

---

## Safety model

| Layer | Control |
|---|---|
| **Collectors** | Fixed allowlist of read-only commands. No user input reaches the shell. |
| **Redaction** | Username, hostname, home directory, API keys, passwords, and MAC addresses are stripped before any data leaves the machine. |
| **AI output** | Every plan is validated against a Zod schema. Malformed responses are retried once, then rejected. |
| **Blocklist** | Main process hard-blocks: `rm -rf /`, `dd` to devices, `mkfs`, `bcdedit` mutations, `csrutil`, NVRAM writes, `shutdown`, `diskpart`, and more. |
| **Approval** | Each command has its own checkbox. Critical-risk commands need a separate typed confirmation. The blocklist runs server-side even if the UI is bypassed. |
| **Audit log** | Every approval and execution result is appended to `audit.jsonl` in the app's user data directory. |

---

## Architecture

```
Renderer (React)          Preload (contextBridge)         Main (Node)
─────────────────         ─────────────────────           ─────────────────────
  App.tsx          ←──    window.bootguardian       ←──    ipc.ts (zod-validated)
  RepairPlanView                                          ├── collectors/
  ProviderSettings                                        │   ├── linux.ts
  AuditLogView                                            │   ├── windows.ts
                                                          │   └── macos.ts
                                                          ├── providers/
                                                          │   ├── anthropic.ts
                                                          │   ├── openai.ts
                                                          │   └── gemini.ts
                                                          ├── commands/
                                                          │   ├── safety.ts   ← blocklist
                                                          │   └── runner.ts   ← execution
                                                          ├── settings/store.ts ← safeStorage
                                                          └── storage/audit.ts  ← audit.jsonl
```

**Security invariants:**
- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`
- CSP: `default-src 'self'`, no inline scripts
- API keys never leave the main process
- AI responses are never executed directly — they go through schema validation → blocklist → user approval

---

## Adding a new provider

1. Create `src/main/providers/myprovider.ts` implementing `ProviderAdapter`.
2. Register it in `src/main/providers/registry.ts`.
3. Add a preset in `src/main/settings/store.ts` → `DEFAULT_PROVIDERS`.
4. Add the env var name to `ENV_BY_PROVIDER`.
5. Write tests in `tests/providers.test.ts`.

## Adding a new OS collector

1. Add commands to the appropriate spec array in `src/main/diagnostics/collectors.ts`.
2. All commands must be read-only. If it modifies state, it does not belong in a collector.

---

## Building installers

Installers must be built on (or CI for) the target OS:

```bash
npm run dist:linux   # AppImage + .deb
npm run dist:win     # NSIS + MSI
npm run dist:mac     # DMG + zip (requires macOS)
```

For signed releases set `CSC_LINK` / `CSC_KEY_PASSWORD` (Windows) or `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` (macOS notarization).

---

## Privacy

- Diagnostic data is redacted before display and before any API call.
- Only the data you explicitly send to an AI provider leaves your machine.
- Use **Ollama** or **LM Studio** for fully local, offline analysis — no data leaves your machine.
- The audit log is stored locally at `~/.config/BootGuardian/audit.jsonl` (Linux), `~/Library/Application Support/BootGuardian/` (macOS), or `%APPDATA%/BootGuardian/` (Windows).

---

## Troubleshooting

**Provider test fails with 401** — check your API key or set the corresponding env var and restart the app.

**`pkexec` not found (Linux)** — install `policykit-1` or run the command manually with `sudo` after reviewing it in the app.

**Commands time out** — increase the timeout in `src/main/commands/runner.ts`. Some operations (e.g. `grub-install`) are slow on large disks.

**Plan parse error** — the AI returned malformed JSON. The app retries once automatically. If it still fails, try a different model or reduce the diagnostic bundle size.

---

## License

MIT