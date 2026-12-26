import { MarkdownView, TAbstractFile, TFile } from 'obsidian';
import type LatexReferencer from '../main';

type CacheListener = (filePath: string | null) => void;

/**
 * Non-blocking in-memory vault text cache.
 *
 * Eliminates synchronous `adapter.fs.readFileSync` calls on the main thread while
 * still allowing synchronous lookups inside CM6 decoration builders and link
 * providers. Uncached files are hydrated asynchronously via `vault.cachedRead`
 * and trigger registered listeners once available.
 */
export class VaultTextCache {
  private cache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string>>();
  private listeners = new Set<CacheListener>();
  private _version = 0;

  constructor(private plugin: LatexReferencer) {}

  public get version(): number {
    return this._version;
  }

  public registerEvents(): void {
    const { app } = this.plugin;
    this.plugin.registerEvent(
      app.vault.on('modify', (file: TAbstractFile) => {
        if (file instanceof TFile && file.extension === 'md') {
          void this.refresh(file);
        }
      })
    );
    this.plugin.registerEvent(
      app.vault.on('delete', (file: TAbstractFile) => {
        if (this.cache.delete(file.path)) {
          this.bumpVersion(file.path);
        }
      })
    );
    this.plugin.registerEvent(
      app.vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        const existing = this.cache.get(oldPath);
        if (existing !== undefined) {
          this.cache.delete(oldPath);
          this.cache.set(file.path, existing);
        }
        this.bumpVersion(file.path);
      })
    );
  }

  public onUpdate(listener: CacheListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Returns the live text for `fileOrPath` if available in an open MarkdownView
   * or in the in-memory cache. Never performs blocking disk I/O.
   *
   * If missing, schedules an async `vault.cachedRead()` hydration and returns `null`.
   */
  public getText(fileOrPath: TFile | string): string | null {
    const path = typeof fileOrPath === 'string' ? fileOrPath : fileOrPath.path;
    if (!path) return null;

    // 1. Live unsaved text from any open MarkdownView (including split/popout panes).
    const leaves = this.plugin.app.workspace?.getLeavesOfType?.('markdown') ?? [];
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === path) {
        if (typeof view.getViewData === 'function') {
          return view.getViewData();
        }
      }
    }

    // 2. Cached text hydrated via async vault.cachedRead.
    const cached = this.cache.get(path);
    if (cached !== undefined) {
      return cached;
    }

    // 3. Test-harness fallback for MockVault only (never touches adapter.fs).
    const file =
      typeof fileOrPath === 'string'
        ? this.plugin.app.vault?.getFileByPath?.(fileOrPath)
        : fileOrPath;
    if (!file) return null;

    const vaultTestHook = this.plugin.app.vault as unknown as {
      cachedReadSync?: (f: TFile) => string;
    };
    if (typeof vaultTestHook?.cachedReadSync === 'function') {
      const testText = vaultTestHook.cachedReadSync(file);
      if (typeof testText === 'string') {
        this.cache.set(path, testText);
        return testText;
      }
    }

    // 4. Schedule async hydration in background.
    void this.ensureLoaded(file);
    return null;
  }

  public setText(path: string, content: string): void {
    if (this.cache.get(path) === content) return;
    this.cache.set(path, content);
    this.bumpVersion(path);
  }

  public getCachedEntries(): ReadonlyMap<string, string> {
    return this.cache;
  }

  public async ensureLoaded(file: TFile): Promise<string> {
    const cached = this.cache.get(file.path);
    if (cached !== undefined) {
      return cached;
    }
    return this.refresh(file);
  }

  public async ensureFilesLoaded(files: TFile[]): Promise<void> {
    const missing = files.filter(f => !this.cache.has(f.path));
    if (missing.length === 0) return;
    await Promise.all(
      missing.map(f =>
        this.ensureLoaded(f).catch(() => {
          // Ignore individual read failures so other files still hydrate.
        })
      )
    );
  }

  public async refresh(file: TFile): Promise<string> {
    const existing = this.inFlight.get(file.path);
    if (existing) return existing;

    const promise = this.plugin.app.vault
      .cachedRead(file)
      .then(content => {
        const changed = this.cache.get(file.path) !== content;
        this.cache.set(file.path, content);
        if (changed) {
          this.bumpVersion(file.path);
        }
        return content;
      })
      .finally(() => {
        this.inFlight.delete(file.path);
      });

    this.inFlight.set(file.path, promise);
    return promise;
  }

  public clear(): void {
    this.cache.clear();
    this.inFlight.clear();
    this.listeners.clear();
    this._version = 0;
  }

  private bumpVersion(filePath: string | null): void {
    this._version++;
    for (const listener of this.listeners) {
      try {
        listener(filePath);
      } catch {
        // Never let a single subscriber break cache notifications.
      }
    }
  }
}

/**
 * Single Source of Truth non-blocking text reader.
 * Checks live unsaved MarkdownView buffers first (including split/popout panes),
 * then `plugin.vaultCache`, then `vault.cachedReadSync` (test harness only).
 */
export function getLiveOrCachedFileText(plugin: LatexReferencer, file: TFile): string | null {
  const leaves = plugin.app?.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    const view = leaf.view;
    if (
      view instanceof MarkdownView &&
      view.file?.path === file.path &&
      typeof view.getViewData === 'function'
    ) {
      return view.getViewData();
    }
  }

  if (plugin.vaultCache) {
    return plugin.vaultCache.getText(file);
  }

  const vaultTestHook = plugin.app?.vault as unknown as {
    cachedReadSync?: (f: TFile) => string;
  };
  if (typeof vaultTestHook?.cachedReadSync === 'function') {
    return vaultTestHook.cachedReadSync(file);
  }
  return null;
}
