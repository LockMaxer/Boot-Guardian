# BootGuardian

[![CI](https://github.com/LockMaxer/Boot-Guardian/actions/workflows/ci.yml/badge.svg)](https://github.com/LockMaxer/Boot-Guardian/actions/workflows/ci.yml)

Boot Guardian is a desktop control center with its own native UEFI boot-manager application. The firmware component is the Guardian EXP standalone EFI executable and does not depend on GRUB. The desktop app also provides system diagnostics, external-drive inventory, AI-assisted repair planning, and approval-gated actions.

**Application scope:** Linux, macOS, and Windows  
**Current version:** 0.1.0 — early development (not a stable release)  
**Validated release packages:** Linux x86_64 AppImage and Debian package  
**Validated toolchain:** Node.js 22.12+, Electron 45.6.1, electron-builder 26.18.1

> **Important:** System diagnostics and drive discovery are read-only. Repair-plan execution is a separate feature and may change system configuration. Review every proposed command before approving it.
>
> **Release status:** The Linux x86_64 AppImage and Debian package have been built and launch/package-checked locally. They are not yet published as GitHub Release downloads. The latest automated release workflow ended before a job started; Windows and macOS installers have not been validated for this version. Check [Releases](https://github.com/LockMaxer/Boot-Guardian/releases) for actual downloadable assets.

## Features

- **System diagnostics:** collects selected boot, startup, service, event-log, and operating-system information. Raw collector output is not shown in the UI; it is redacted before provider analysis. Collection is read-only and starts only after a usable provider connection has been validated.
- **USB and external-drive inventory:** identifies removable devices, partitions, filesystems, capacity, mount state, and boot-related indicators. The inventory collector does not format, partition, mount, unmount, or write to drives.
- **Boot Manager:** includes Guardian EXP, a native UEFI application that reads firmware boot entries and discovers known EFI loaders on readable EFI filesystems, including Windows Boot Manager, systemd-boot, rEFInd, fallback applications, and .efi images under EFI/Linux (UKI candidates).
- **AI provider configuration:** supports cloud providers, local model servers, and custom OpenAI-compatible endpoints. A provider is not considered connected until its credentials and selected model have been validated.
- **Repair plans:** presents findings, possible causes, commands, risk levels, and rollback notes for review.
- **Approval and audit:** commands require explicit approval; critical-risk actions require an additional confirmation. Actions are recorded in the audit log.
- **Portable mode:** can run from removable media, with optional data storage beside the application.

Nothing in the repair workflow is approved automatically.

## Current implementation status

| Area | Implemented behavior | Validation boundary |
|---|---|---|
| Boot and startup diagnostics | Collects selected operating-system, boot, service, startup, and event information. | Collection is read-only; analysis is user-initiated and requires a validated provider. |
| USB and external drives | Lists removable devices, partitions, filesystems, capacities, and mount state. | Inventory does not mount, unmount, format, partition, or write to a device. |
| Boot Manager | Native UEFI x86_64 image that reads BootOrder/BootCurrent/Boot#### and scans readable EFI filesystems for Windows Boot Manager, systemd-boot, rEFInd, fallback EFI applications, and .efi files under EFI/Linux. | Prototype: loads EFI applications through firmware services. It does not install itself, write NVRAM/disks, alter BootOrder, boot arbitrary ISO files, or directly start a Linux kernel/initrd. Secure Boot requires a firmware-trusted signature. |
| AI providers | Supports built-in provider presets and custom OpenAI-compatible endpoints, with explicit connection validation. | A preset is not an authenticated connection; the user's endpoint, model, and credentials must validate. |
| Repair planning | Displays findings, suggested commands, risk levels, and rollback notes. | A proposal is not executed automatically. Every command requires approval; critical-risk commands require additional confirmation. |
| Security and privacy | Uses validated IPC inputs, a restricted preload bridge, credential isolation, diagnostic redaction, and an audit log. | Destructive disk/partition operations and selected boot-configuration changes are blocked by application rules. |
| Portable operation | Supports optional data storage beside the executable. | Portable data mode is opt-in; API keys are not written to the removable data directory. |
| Release packaging | Linux x86_64 AppImage and Debian packages have been built and locally checked. | No stable release is published. Windows/macOS packages, signing, and notarization remain unverified for this version. |

These boundaries describe the current 0.1.0 early-development build, not a guarantee that every machine or provider is supported.

## Continuous integration

Every push to `main` and every pull request runs the verification workflow on Node.js 22 and 24. The workflow installs the lockfile dependencies, runs the complete test suite, checks TypeScript, and builds the Electron application.

## Quick start

**Development requirement:** Node.js 22.12.0 or newer, with npm.

Clone the repository, install dependencies, and start the development app:

~~~bash
git clone https://github.com/LockMaxer/Boot-Guardian.git
cd Boot-Guardian
npm ci
npm run dev
~~~

Useful development commands:

~~~bash
npm test
npm run typecheck
npm run build
~~~

The verification workflow also builds the native UEFI image independently from the Electron desktop app. Locally, `npm run build:uefi` builds and validates both `GuardianEXP.efi` and `BOOTX64.EFI`. `npm run test:uefi:qemu` runs a disposable OVMF/QEMU smoke test: it creates a temporary FAT image, adds fixture files for Windows Boot Manager, systemd-boot, rEFInd, and a UKI candidate, scrolls through a list larger than one screen, chainloads a test EFI child, and verifies the child marker. The test does not access the machine physical EFI partition or change its real firmware variables. Drive-discovery tests use fixtures; they do not require a physical USB drive and do not modify real storage devices.

## AI providers

The provider catalogue contains configuration suggestions, not pre-authenticated connections.

| Provider | Connection type | API key |
|---|---|---|
| OpenAI | Cloud API | Required |
| Anthropic | Cloud API | Required |
| Google Gemini | Cloud API | Required |
| Mistral | OpenAI-compatible API | Required |
| Groq | OpenAI-compatible API | Required |
| DeepSeek | OpenAI-compatible API | Required |
| xAI | OpenAI-compatible API | Required |
| Ollama | Local server | Not required by default |
| LM Studio | Local server | Not required by default |
| Custom | OpenAI-compatible endpoint | Depends on the endpoint |

### Connection workflow

1. Select a provider suggestion or configure a custom endpoint.
2. Enter the provider key when one is required.
3. BootGuardian may inspect the key format to suggest a provider. This is only a local format hint; it does not authenticate the key.
4. Select **Validate connection**. The request is sent only to the provider and endpoint selected by the user. Keys are not tested against a series of unrelated services.
5. After successful validation, choose a model returned by that provider and save the connection.

A connection cannot be saved without a successful validation token. The token is signed for the running process, expires after 10 minutes, and is bound to the provider type, endpoint, model, and key that were validated. Changing those values requires validation again.

A ChatGPT subscription does not include an OpenAI API key. API access and billing are managed separately by each provider.

### Key storage and privacy

- When available, credentials are stored using Electron secure storage backed by the operating system.
- If secure storage is unavailable, a key is kept in memory for the current session only. It is not persisted to the portable data directory.
- The renderer receives only whether a provider has a key; saved key material is not returned to it.
- Diagnostic data is redacted before provider requests.
- Provider errors surfaced in the interface are scrubbed to avoid exposing key-shaped values.
- Provider-specific environment variables can be used as fallbacks for supported built-in providers: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `MISTRAL_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, and `XAI_API_KEY`. A custom provider does not automatically inherit another provider's environment key.

## USB and external drives

The drive inventory is intended for identification and inspection. It reports device and partition information such as:

- Device model, vendor, capacity, interface, and removable status.
- Partition paths, labels, filesystems, sizes, and mount information.
- EFI, BIOS boot, and other boot-related indicators when detectable.
- Read-only status where the operating system exposes it.

The collector uses platform-specific system information sources on Linux, Windows, and macOS. It does not attempt to repair a drive or change its partition layout. A device that is not mounted remains unmounted; BootGuardian does not mount it automatically.

## Interface and navigation

The desktop interface groups the product into five primary destinations: Overview, Boot Manager, Diagnostics, Tools, and Settings. Related secondary pages are presented inside their parent area: repair plans live under Diagnostics; USB drives, portable mode, and the audit log live under Tools; provider connections live under Settings. The sidebar can be collapsed, and secondary screens are loaded on demand so the initial renderer does not eagerly load every tool.

The interface is designed around a single boot-management workspace, a concise system overview, clear status indicators, and contextual actions. This reduces the number of top-level navigation choices without removing existing capabilities.

## Native UEFI Boot Manager

The native firmware component is built separately from Electron as `firmware/uefi/build/GuardianEXP.efi`. The build also emits `BOOTX64.EFI`, the standard x86-64 removable-media fallback filename. Guardian EXP reads standard UEFI variables `BootOrder`, `BootCurrent`, `Boot####`, and `SecureBoot` through Runtime Services. It also enumerates handles that expose the UEFI Simple File System protocol and checks for Windows Boot Manager (`EFI/Microsoft/Boot/bootmgfw.efi`), systemd-boot (`EFI/systemd/systemd-bootx64.efi`), rEFInd (`EFI/refind/refind_x64.efi`), a fallback application (`EFI/BOOT/BOOTX64.EFI` on volumes other than the one currently running Guardian EXP), and `.efi` images in `EFI/Linux` (UKI candidates). Selected files are resolved with `FileDevicePath()` and handed off through UEFI `LoadImage()` and `StartImage()`. If a child application returns, Guardian EXP returns to its menu.

Build on Ubuntu/Debian with GNU-EFI:

~~~bash
sudo apt-get install build-essential binutils gnu-efi qemu-system-x86 ovmf dosfstools mtools socat
npm run build:uefi
npm run test:uefi:qemu
~~~

GitHub Actions builds the UEFI image in a separate job, runs the isolated OVMF/QEMU chainload test, and uploads both EFI filenames as the bootguardian-uefi-x64 workflow artifact. The artifact is a development executable, not a firmware installer. The QEMU test creates a temporary FAT image and a disposable OVMF variable store under /tmp; it never accesses the physical EFI partition or host firmware NVRAM. Its test-only EFI applications write distinct markers: the test selects the Windows Boot Manager path, verifies that child ran, confirms that control returned to the Guardian EXP menu, then selects systemd-boot and verifies a second child ran. This validates the two chainload paths and menu resumption using test applications; it does not claim to boot a real Windows or Linux installation.

Secure Boot is not bypassed or disabled. When Secure Boot is active, the firmware enforces its signature policy. The CI artifact is currently unsigned and must not be described as Secure-Boot-ready.

The current prototype does not install files into an EFI System Partition, register or alter NVRAM entries, reorder BootOrder, write to disks, boot arbitrary ISO files, or directly load a Linux kernel/initrd. EFI/Linux images are treated as UKI candidates and loaded as EFI applications; this is not the same as implementing a general Linux kernel/initrd boot path. These capabilities remain separate work and require backups, reviewed operations, and recovery paths.

## Portable mode

Portable execution and portable data storage are separate settings:

- **Portable execution** means the application itself is running from removable media.
- **Portable data storage** means settings and logs are stored beside the application.

Portable data storage is opt-in. Enable it by creating an empty file named **BootGuardian.portable** beside the executable, or by launching with **BOOTGUARDIAN_PORTABLE=1**.

When enabled, application data is stored in **BootGuardian-Data/** beside the executable. The Portable view reports the detected mode, data location, writability, and credential-storage policy.

API keys are not written to removable media. If operating-system secure storage is unavailable, credentials remain in memory for that session and must be entered again after restarting the application.

## Security model

BootGuardian applies several separate controls:

| Area | Protection |
|---|---|
| Diagnostic collection | Fixed command allowlist; collected output is sanitized. |
| Drive inventory | Read-only collection; no device-writing operations. |
| Renderer-to-main IPC | Arguments are checked against Zod schemas. |
| Preload bridge | Exposes a limited set of application operations rather than unrestricted Electron IPC. |
| Renderer process | Uses context isolation, sandboxing, disabled Node integration, and a restrictive Content Security Policy. |
| Provider credentials | Key material is handled in the main process and is not returned to the renderer. |
| AI responses | Repair plans are validated against a schema before being shown for review. |
| Repair execution | Commands are checked against application safety rules; destructive disk/partition operations and selected boot-configuration changes are blocked. Every command still requires explicit per-command approval; critical-risk commands require a separate confirmation. |
| Audit | Approvals, executions, and provider changes are recorded in an append-only JSONL log. |

AI-generated text is not executed directly. A proposed command must pass application checks and receive the required user approval before execution.

## Visual identity and provider marks

The BootGuardian logo and application icons are original project artwork. Regenerate those application assets with:

~~~bash
npm run assets:icons
~~~

This script generates the BootGuardian product assets only; it does **not** generate provider logos.

The interface includes separately sourced provider marks for OpenAI, DeepSeek, and LM Studio. Other providers use neutral letter monograms rather than third-party logo artwork. Provider marks remain the property of their respective owners and are not relicensed as open-source artwork.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for source links and usage conditions. BootGuardian is an independent project and does not claim endorsement, sponsorship, or affiliation with those providers.

## Test suite

The current suite is verified by the local test run recorded with each project update; see CI for the current branch result. The CI workflow runs this suite on Node.js 22 and 24, then performs TypeScript validation and a production build.

Run the checks locally:

~~~bash
npm test
npm run typecheck
npm run build
~~~

CI is configured in `.github/workflows/ci.yml` and runs on pushes to `main` and pull requests targeting `main`.

Coverage includes cross-platform disk metadata parsing, Linux/Windows/macOS drive discovery, read-only drive reporting, provider validation and credential handling, IPC schemas, audit logging, and static rendering of the diagnostics workflow.

In particular, `drives-parse.test.ts` covers normalization and parsing of drive metadata, while `ui-smoke.test.tsx` checks that the diagnostics flow is gated on a validated provider and does not render raw collector output.

## Build installers

Build targets are defined in `package.json`. Desktop packaging scripts write their artifacts to `release/`. The native UEFI build writes GuardianEXP.efi and BOOTX64.EFI to `firmware/uefi/build/`:

~~~bash
npm run dist:linux      # AppImage and .deb
npm run dist:win        # NSIS installer and MSI
npm run dist:mac        # DMG and zip
npm run dist:portable   # Linux AppImage, Windows portable executable, macOS zip
~~~

The Windows command intentionally builds the NSIS and MSI installers; use **dist:portable** for the portable Windows executable. On Linux x86_64, `npm run dist:linux` generates `BootGuardian-0.1.0-linux-x86_64.AppImage` and `BootGuardian-0.1.0-linux-amd64.deb` in `release/`. Both Linux package formats were checked locally; the AppImage was launched for a UI smoke test and the Debian package metadata and contents were inspected. This does not replace testing on other distributions or hardware. Build and validate release packages on the target operating system or in CI configured for that platform. The build scripts do not configure code signing or macOS notarization automatically.

Code signing and macOS notarization require certificates and credentials configured for the relevant platform. Do not commit signing credentials, API keys, or other secrets to the repository.

## Privacy

Diagnostic output is redacted before it is displayed or sent to an AI provider. Analysis is user-initiated and is sent only to the validated provider selected in the workflow.

For local analysis, configure a local Ollama or LM Studio server and select that connection. Requests to a server running on the same machine can remain local; verify the server address and network exposure in your own environment.

Settings and logs use the operating-system application-data directory by default. In portable data mode, they are stored in **BootGuardian-Data/** beside the executable.

## Troubleshooting

**Provider authentication fails:** confirm that the key belongs to the selected provider and that the account has API access. A ChatGPT subscription is not an API key.

**The connection needs validation again:** changing the provider endpoint, model, or key invalidates the previous validation. Validate the updated configuration before running analysis.

**A local provider is unavailable:** check that the local model server is running, that its API is enabled, and that the configured endpoint matches the server.

**A drive appears as not mounted:** this is reported as device state. Mounting is deliberately outside the drive inventory workflow; use your operating system's normal disk-management interface.

**A repair plan is rejected:** the AI response may not match the required schema or may contain an unsupported command. Review the diagnostics and retry with a supported model; do not bypass the application's safety checks.

## License

No LICENSE file is currently present in this repository. The previous MIT label has been removed because the repository does not yet include a license granting reuse, modification, or redistribution rights. Add an appropriate LICENSE file before describing the project as MIT-licensed.
