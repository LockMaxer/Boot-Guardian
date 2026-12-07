# BootGuardian

Cross-platform boot and startup diagnostics with AI-assisted, approval-gated repair plans, removable-device identification, and portable deployment. Runs on **Linux**, **macOS**, and **Windows**.

---

## What it does

1. **Collects read-only diagnostics** — runs a fixed allowlist of safe, read-only OS commands (`journalctl`, `bcdedit /enum`, `diskutil list`, `system_profiler`, `lsblk`, …), redacts personal data, and displays the results.
2. **Identifies removable storage** — a dedicated **USB & External Drives** section lists pendrives, external HDDs/SSDs, SD cards and card readers with their partitions, filesystems, capacity, mount state and boot characteristics. Identification only: nothing is ever formatted, partitioned, mounted or written.
3. **Connects to an AI provider you configure yourself** — the app ships a catalogue of *suggestions*, not connections. You paste an API key, BootGuardian validates it against that one provider, lists the models it can actually use, and only then lets you save the connection.
4. **Returns a structured repair plan** — findings, root causes, and individually reviewable commands with risk levels, rollback notes, and dry-run variants.
5. **Executes only what you approve** — each command must be explicitly checked. Critical-risk commands need a second, separate confirmation. Every execution is audit-logged.

**Nothing runs automatically. No boot-changing command executes without your explicit per-command approval.**

---

## Quick start

```bash
cd boot-guardian
npm ci
npm run dev          # dev mode with hot reload
npm test             # 390 tests across 21 files
npm run typecheck
npm run dist:linux   # AppImage + .deb
npm run dist:win     # NSIS + MSI + portable .exe
npm run dist:mac     # DMG + zip
npm run dist:portable  # AppImage + Windows portable + macOS zip
```

---

## AI providers — suggestions, not connections

Earlier versions seeded a list of providers that *looked* available without any key. They were suggestions, and presenting them as connections was misleading. BootGuardian now does the opposite:

**Nothing is usable until you configure it and it validates against the live service.**

### The configuration flow

| Step | What happens |
|---|---|
| 1 | Pick a provider from the catalogue (or paste a key first and let BootGuardian suggest one). |
| 2 | Paste your API key. BootGuardian inspects the **format** and reports which provider it looks like — **informational only; no request is sent**. |
| 3 | If the format is ambiguous (a bare `sk-` key matches both OpenAI and DeepSeek) or unrecognised, you choose the provider by hand. |
| 4 | Press **Validate connection**. The key is sent to **exactly one** endpoint — the provider you chose. It is never fanned out across services to see which one accepts it. |
| 5 | BootGuardian reports whether authentication was accepted, and which provider it is. |
| 6 | It fetches the models that key can actually use, and you pick one. |
| 7 | Changing the model invalidates the validation, so you validate again with the model you chose. |
| 8 | **Save** — and only now does the connection exist. |

A validation token is issued only after the live service accepts the key. It is HMAC-signed with a per-process secret, expires after 10 minutes, and is bound to the exact `(kind, baseUrl, model, key)` tuple. `ProviderStore.save` refuses any input without a valid token, so a connection cannot be persisted without a real, successful validation.

### Connection states

Every connection shows exactly one state, and the UI never presents a provider as usable unless it is `connected`:

| State | Meaning |
|---|---|
| `not_configured` | No key supplied yet. |
| `awaiting_validation` | A key is present but has not been tested. |
| `validating` | A request is in flight. |
| `connected` | The live service accepted the key. |
| `invalid_key` | Authentication was rejected (HTTP 401/403). |
| `provider_unavailable` | The endpoint or model was not reachable or does not exist. |
| `connection_error` | Network-level failure (DNS, refused, timeout, TLS). |

Every failure state has a **Test again** button.

### Provider catalogue

These are *suggestions* — recipes that pre-fill an endpoint, a default model and a key-format hint. None is a working connection.

| Provider | Kind | Base URL | Key format |
|---|---|---|---|
| OpenAI | `openai-compatible` | `https://api.openai.com/v1` | `sk-…`, `sk-proj-…`, `sk-svcacct-…` |
| Anthropic | `anthropic` | *(auto)* | `sk-ant-…` |
| Google Gemini | `gemini` | *(auto)* | `AIza…` |
| Mistral | `openai-compatible` | `https://api.mistral.ai/v1` | no distinctive prefix — chosen by hand |
| Groq | `openai-compatible` | `https://api.groq.com/openai/v1` | `gsk_…` |
| DeepSeek | `openai-compatible` | `https://api.deepseek.com/v1` | `sk-…` (ambiguous with OpenAI) |
| xAI | `openai-compatible` | `https://api.x.ai/v1` | `xai-…` |
| Ollama | `openai-compatible` | `http://localhost:11434/v1` | no key needed (local) |
| LM Studio | `openai-compatible` | `http://localhost:1234/v1` | no key needed (local) |
| Custom | `custom-openai-compatible` | your URL | any OpenAI-compatible endpoint |

**A ChatGPT Plus/ChatGPT subscription does not include an API key.** You need a key from the provider's own developer platform.

### Key security

- Keys are encrypted with **Electron `safeStorage`** (macOS Keychain, Windows DPAPI, Linux libsecret).
- Keys **never** cross the IPC boundary toward the renderer. `saveProvider` accepts one; `listProviders` reports only `hasApiKey`.
- Keys are never written to logs, never embedded in source, and never sent to any third-party identification service.
- Every error message that can reach the renderer is scrubbed of anything key-shaped (`src/main/providers/errors.ts`).
- Where OS secure storage is unavailable, the key is held **in memory for this session only** and is never written to disk — including a portable data directory on a pendrive.
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, … are still honoured as a fallback for a connection that stores no key of its own.

---

## USB & External Drives

A dedicated section identifies attached storage. **It is strictly read-only.**

| Platform | Tools used |
|---|---|
| Linux | `lsblk -b -J`, `findmnt -P -n`, `udevadm info`, `/sys/block/*` attributes, `blkid` |
| Windows | `Get-Disk`, `Get-Partition`, `Get-Volume`, `Get-CimInstance Win32_DiskDrive` |
| macOS | `diskutil list -plist`, `diskutil info -plist`, `df -k -P` |

Each device reports: model, vendor, serial, kind (`usb-flash` / `external-hdd` / `external-ssd` / `sd-card` / `card-reader` / `removable-other` / `internal`), interface (`usb` / `thunderbolt` / `nvme` / `sata` / `sd` / `virtual`), capacity, sector sizes, removable flag, and its partitions — each with device path, label, filesystem, size, used/free space, mount point, mount state, and EFI/boot flags. Boot indicators (EFI system partition, BIOS boot partition, mounted at the active boot path, ISO 9660 media) are reported descriptively so you can see *why* a pendrive may or may not boot.

The view rescans every five seconds and diffs consecutive scans, so plugging in or pulling out a pendrive is reported as *connected* / *disconnected* rather than just re-rendering.

**What BootGuardian never does here:** format, partition, mount, unmount, write to a device, or run an automatic repair. `src/main/drives/types.ts` holds a `FORBIDDEN_DRIVE_COMMANDS` blocklist that no collector may violate, and it is asserted in the test suite.

---

## Portable deployment

BootGuardian can run from a pendrive. Two things are deliberately kept apart:

- **Running portably** — the executable lives on removable media (AppImage, a Windows portable folder, an unpacked macOS `.app`).
- **Storing data portably** — settings and logs are written next to the executable instead of the OS user-data directory.

The second is **strictly opt-in**. Merely running from a pendrive never silently starts writing your data onto it. To opt in, either:

- create an empty file named `BootGuardian.portable` next to the executable, **or**
- launch with `BOOTGUARDIAN_PORTABLE=1`.

Settings and logs then go to `BootGuardian-Data/` beside the executable. The **Portable** tab shows the detected mode, the data directory, whether it is writable, and the secrets policy in force.

**API keys are never written to removable media.** On a portable run without OS secure storage they stay in memory for the session and must be re-entered after restart.

```bash
npm run dist:portable   # AppImage + Windows portable .exe + macOS .app.zip
```

---

## Safety model

| Layer | Control |
|---|---|
| **Collectors** | Fixed allowlist of read-only commands. No user input reaches the shell. |
| **Drive scanning** | Separate read-only allowlist plus `FORBIDDEN_DRIVE_COMMANDS`. No collector writes to a device. |
| **Redaction** | Username, hostname, home directory, API keys, passwords, and MAC addresses are stripped before any data leaves the machine. |
| **IPC boundary** | Every handler validates its arguments with Zod (`src/main/validation/ipc-schemas.ts`). The renderer is untrusted input. |
| **Preload** | A frozen allowlist of channels. No arbitrary `ipcRenderer` access, no key ever returned. |
| **Renderer isolation** | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, CSP with `object-src 'none'`, navigation and `window.open` denied. |
| **AI output** | Every plan is validated against a Zod schema. Malformed responses are retried once, then rejected. |
| **Provider validation** | A connection cannot be saved without a signed, expiring validation token bound to the exact endpoint, model and key. |
| **Blocklist** | The main process hard-blocks `rm -rf /`, `dd` to devices, `mkfs`, `bcdedit` mutations, `csrutil`, NVRAM writes, `shutdown`, `diskpart`, and more — server-side, even if the UI is bypassed. |
| **Approval** | Each command has its own checkbox. Critical-risk commands need a separate typed confirmation. |
| **Audit log** | Every approval, execution, provider save and provider deletion is appended to `audit.jsonl`. |

---

## Architecture

```
Renderer (React)            Preload (frozen allowlist)      Main (Node)
────────────────           ────────────────────────         ─────────────────────
App.tsx              ←──   window.bootguardian       ←──   ipc.ts (Zod-validated)
├ ProviderSettings         (no key ever returned)          ├── portable.ts        ← portable mode
├ DrivesView                                               ├── drives/
├ PortableView                                             │   ├── linux.ts
├ RepairPlanView                                           │   ├── windows.ts
└ AuditLogView                                             │   ├── macos.ts
                                                           │   ├── plist.ts       ← dependency-free
                                                           │   └── parse.ts
                                                           ├── providers/
                                                           │   ├── catalog.ts    ← suggestions only
                                                           │   ├── validate.ts   ← one endpoint only
                                                           │   ├── validation-token.ts
                                                           │   ├── anthropic.ts / openai.ts / gemini.ts
                                                           │   └── errors.ts     ← key scrubbing
                                                           ├── commands/
                                                           │   ├── safety.ts     ← blocklist
                                                           │   └── runner.ts     ← execution
                                                           ├── diagnostics/
                                                           │   ├── collectors.ts
                                                           │   └── redact.ts
                                                           ├── settings/store.ts ← safeStorage + tokens
                                                           ├── storage/audit.ts
                                                           └── validation/ipc-schemas.ts

shared/  types.ts · format.ts · drive-diff.ts   (used by main and renderer)
```

**Security invariants:**
- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`
- CSP: `default-src 'self'`, `object-src 'none'`, no inline scripts
- API keys never leave the main process
- AI responses are never executed directly — they go through schema validation → blocklist → user approval
- Drive identification is read-only by construction

---

## Visual identity

Original artwork generated by `scripts/generate-icons.mjs` (pure Node, no dependencies, no network):

- `src/renderer/assets/providers/<id>.png` — one 256×256 icon per provider, in that provider's accent colour
- `src/renderer/assets/bootguardian/logo.png` — the BootGuardian shield logo
- `src/renderer/assets/bootguardian/icon.png` — Linux/macOS application icon
- `src/renderer/assets/bootguardian/icon.ico` — Windows multi-resolution icon

These are **original** icons, not brand marks. Regenerate them with:

```bash
npm run assets:icons
```

They are imported by the renderer, so Vite emits them into `dist/renderer/assets` and electron-builder ships them inside the asar archive — they work in dev and in a packaged build alike.

---

## Tests

```bash
npm test           # vitest run
npm run typecheck  # tsc --noEmit
```

| File | Covers |
|---|---|
| `provider-detection.test.ts` | Key-format detection, specificity ranking, ambiguity, no key echo |
| `provider-store.test.ts` | Validation is mandatory, token binding, secret handling, state persistence, env fallback, local providers |
| `validation-token.test.ts` | Issue/verify, expiry, tampering, forged signatures, tuple binding |
| `ipc-schemas.test.ts` | The renderer-facing IPC boundary rejects malformed input |
| `drive-diff.test.ts` | Plug-in / pull-out / mount-change detection without hardware |
| `format.test.ts` | Byte and duration formatting |
| `portable.test.ts` | Opt-in detection, data-directory resolution, secrets policy |
| `safety.test.ts` | Command blocklist and per-command approval |
| `schema.test.ts` | Repair-plan schema validation |
| `sanitize.test.ts` | Diagnostic redaction |
| `drives-linux.test.ts` | Linux disk discovery, device classification, partitions, mount data and failure handling |
| `drives-windows.test.ts` | Windows disk, partition and volume parsing and classification |
| `drives-macos.test.ts` | macOS diskutil plist parsing and drive classification |
| `drives-live-scan.test.ts` | Repeated scans and plug/unplug change detection |
| `plist.test.ts` | macOS plist parsing and malformed-input handling |
| `audit.test.ts` | Append-only audit log, permissions, concurrency and newline escaping |
| `provider-endpoint.test.ts` | Provider endpoint routing and validation-token binding |
| `security-fixes.test.ts` | Regression coverage for connection gating, key changes and read-only drive flags |

Drive collectors are tested against **fixtures**, not hardware: no test formats, partitions, mounts or writes to a real device, and no test requires a pendrive to be plugged in.

---

## Building installers

Installers must be built on (or CI for) the target OS:

```bash
npm run dist:linux     # AppImage + .deb
npm run dist:win       # NSIS + MSI + portable
npm run dist:mac       # DMG + zip
```

For signed releases set `CSC_LINK` / `CSC_KEY_PASSWORD` (Windows) or `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` (macOS notarization). A macOS `.icns` is not generated by this repo, so macOS builds fall back to the default icon unless you supply one.

---

## Privacy

- Diagnostic data is redacted before display and before any API call.
- Only the data you explicitly send to an AI provider leaves your machine.
- Use **Ollama** or **LM Studio** for fully local, offline analysis — no data leaves your machine.
- The audit log and settings live in `~/.config/BootGuardian/` (Linux), `~/Library/Application Support/BootGuardian/` (macOS), or `%APPDATA%/BootGuardian/` (Windows) — or, in portable mode, beside the executable.

---

## Troubleshooting

**Provider test fails with 401** — the key was rejected. Generate a new one from the provider's own developer platform; a ChatGPT subscription does not include API access.

**"This connection has not been validated yet"** — you changed the endpoint, model or key after validating. Press **Validate connection** again.

**`pkexec` not found (Linux)** — install `policykit-1`, or run the command manually with `sudo` after reviewing it in the app.

**A pendrive shows `not-mounted`** — BootGuardian reports this but never mounts it for you. Mount it from your desktop environment or with `udisksctl mount -b /dev/sdX1`.

**Commands time out** — increase the timeout in `src/main/commands/runner.ts`. Some operations (e.g. `grub-install`) are slow on large disks.

**Plan parse error** — the AI returned malformed JSON. The app retries once automatically. If it still fails, try a different model or reduce the diagnostic bundle size.

---

## License

MIT
