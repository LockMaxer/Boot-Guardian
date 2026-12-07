import { promises as fs } from 'node:fs'
import path from 'node:path'

export class JsonlAuditLog {
  constructor(private readonly filePath: string) {}

  async append(entry: Record<string, unknown>): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    await fs.appendFile(this.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
  }
}