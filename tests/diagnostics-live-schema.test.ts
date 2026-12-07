import { describe, expect, it } from 'vitest'
import { collectDiagnostics } from '../src/main/diagnostics/collectors'
import { redactBundle } from '../src/main/diagnostics/redact'
import { diagnosticBundleSchema } from '../src/main/validation/ipc-schemas'

/**
 * Live contract test between the collector and the IPC boundary.
 *
 * `diagnosticBundleSchema` is deliberately strict — a strict schema that does
 * not match what the collector actually produces is worse than no schema at
 * all, because it fails closed on every real diagnostic run. This test runs the
 * real, read-only collectors on the executing host and pushes the result
 * through the exact parse the `bg:analyze` handler performs, then through the
 * redactor. It is the only thing that catches a schema tightened past reality.
 *
 * Safety: `collectDiagnostics` only *reads*. Its Linux spec is `uname`,
 * `cat /proc/cmdline`, `cat /etc/os-release`, `lsblk`, `findmnt`,
 * `efibootmgr -v`, `ls`, `cat /etc/fstab`, `systemctl`, `journalctl` — every
 * one a query. It never formats, partitions, mounts or writes to any device.
 * `tests/drives-readonly.test.ts` enforces that contract statically over the
 * source so a regression fails even where the collector cannot run.
 */

describe('live diagnostics bundle crosses the IPC boundary (this host)', () => {
  it('produces a bundle the schema accepts and the redactor can process', async () => {
    const bundle = await collectDiagnostics()

    // A live host is not guaranteed to print its home directory in diagnostic
    // output. Add a deterministic probe to an in-memory capture so this test
    // always verifies that the real host path is redacted without assuming
    // that a collector happens to emit it.
    const homeProbe = bundle.sections[0]?.captures[0]
    if (!homeProbe) throw new Error('The live collector did not return a command capture')
    homeProbe.stdout += '\nHOME_PATH_PROBE=' + bundle.homedir + '\n'

    // The parse the real handler performs. If this throws, the app is broken:
    // every `bg:analyze` call would be rejected before it reached a provider.
    const parsed = diagnosticBundleSchema.parse(bundle)
    expect(parsed.sections.length).toBeGreaterThan(0)

    // The redactor is re-run over the parsed bundle rather than trusting the
    // `redacted` flag, and it calls `.split()` on every capture's stdout and
    // stderr. A capture shape the schema admits but the redactor cannot read
    // would throw here.
    const redacted = redactBundle(parsed as typeof bundle)
    expect(redacted.redacted).toBe(true)
    expect(redacted.username).toBe('<user>')

    // Redaction must actually have replaced something, or the test is vacuous:
    // a bundle whose homedir never appears in any capture proves nothing.
    const text = JSON.stringify(redacted.sections)
    expect(text).toContain('<home>')
  }, 120_000)

  it('redacts the host identity out of the collector output', async () => {
    const bundle = await collectDiagnostics()
    const redacted = redactBundle(bundle)

    const serialized = JSON.stringify(redacted)
    expect(serialized).not.toContain(bundle.homedir)
    expect(serialized).not.toContain(bundle.hostname)
  }, 120_000)
})

