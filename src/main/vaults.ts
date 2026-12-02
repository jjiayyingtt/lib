import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { VaultInfo } from '@shared/types'

interface RegistryFile {
  vaults: VaultInfo[]
  last?: string
}

/** Remembers which folders the user has opened as libraries, like Obsidian's vault list. */
export class VaultRegistry {
  private file: string
  private data: RegistryFile = { vaults: [] }

  constructor(userDataDir: string) {
    this.file = path.join(userDataDir, 'vaults.json')
  }

  async load(): Promise<void> {
    try {
      this.data = JSON.parse(await fs.readFile(this.file, 'utf8')) as RegistryFile
    } catch {
      this.data = { vaults: [] }
    }
  }

  private async save(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    await fs.writeFile(this.file, JSON.stringify(this.data, null, 1), 'utf8')
  }

  list(): VaultInfo[] {
    return [...this.data.vaults].sort((a, b) => b.lastOpened - a.lastOpened)
  }

  last(): string | undefined {
    return this.data.last
  }

  async touch(vaultPath: string): Promise<VaultInfo> {
    const p = path.resolve(vaultPath)
    let v = this.data.vaults.find((x) => path.resolve(x.path) === p)
    if (!v) {
      v = { path: p, name: path.basename(p) || p, lastOpened: Date.now() }
      this.data.vaults.push(v)
    }
    v.lastOpened = Date.now()
    this.data.last = p
    await this.save()
    return v
  }

  async forget(vaultPath: string): Promise<void> {
    const p = path.resolve(vaultPath)
    this.data.vaults = this.data.vaults.filter((x) => path.resolve(x.path) !== p)
    if (this.data.last && path.resolve(this.data.last) === p) delete this.data.last
    await this.save()
  }

  async clearLast(): Promise<void> {
    delete this.data.last
    await this.save()
  }
}
