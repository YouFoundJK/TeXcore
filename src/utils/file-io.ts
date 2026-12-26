import { Editor, MarkdownView, Pos, TFile } from 'obsidian';

import LatexReferencer from '../main';
import { isEditingView, locToEditorPosition } from 'utils/editor';
import { insertAt, splitIntoLines } from 'utils/general';

export abstract class FileIO {
  constructor(
    public plugin: LatexReferencer,
    public file: TFile
  ) {}
  abstract read(): Promise<string>;
  abstract setLine(lineNumber: number, text: string): Promise<void>;
  abstract setRange(position: Pos, text: string, expectedOriginal?: string): Promise<void>;
  abstract insertLine(lineNumber: number, text: string): Promise<void>;
  abstract getLine(lineNumber: number): Promise<string>;
  abstract getRange(position: Pos): Promise<string>;
}

export class ActiveNoteIO extends FileIO {
  /**
   * File IO for the currently active markdown view.
   * Uses the Editor interface instead of Vault.
   * (See https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines#Prefer+the+Editor+API+instead+of+%60Vault.modify%60)
   * @param editor
   */
  constructor(
    plugin: LatexReferencer,
    file: TFile,
    public editor: Editor
  ) {
    super(plugin, file);
  }

  async read(): Promise<string> {
    return this.editor.getValue();
  }

  async setLine(lineNumber: number, text: string): Promise<void> {
    this.editor.setLine(lineNumber, text);
  }

  async setRange(position: Pos, text: string, expectedOriginal?: string): Promise<void> {
    const from = locToEditorPosition(position.start);
    const to = locToEditorPosition(position.end);
    if (expectedOriginal !== undefined && this.editor.getRange(from, to) !== expectedOriginal) {
      return;
    }
    this.editor.replaceRange(text, from, to);
  }

  async insertLine(lineNumber: number, text: string): Promise<void> {
    this.editor.replaceRange(`${text}\n`, { line: lineNumber, ch: 0 });
  }

  async getLine(lineNumber: number): Promise<string> {
    return this.editor.getLine(lineNumber);
  }

  async getRange(position: Pos): Promise<string> {
    const from = locToEditorPosition(position.start);
    const to = locToEditorPosition(position.end);
    const text = this.editor.getRange(from, to);
    return text;
  }
}

export class NonActiveNoteIO extends FileIO {
  _data: string | null = null;

  /**
   * File IO for non-active (= currently not opened / currently opened but not focused) notes.
   * Uses the Vault interface instead of Editor.
   */
  constructor(plugin: LatexReferencer, file: TFile) {
    super(plugin, file);
  }

  async read(): Promise<string> {
    return this.plugin.app.vault.cachedRead(this.file);
  }

  async setLine(lineNumber: number, text: string): Promise<void> {
    await this.plugin.app.vault.process(this.file, (data: string): string => {
      const eol = data.includes('\r\n') ? '\r\n' : '\n';
      const lines = splitIntoLines(data);
      lines[lineNumber] = text;
      return lines.join(eol);
    });
  }

  async setRange(position: Pos, text: string, expectedOriginal?: string): Promise<void> {
    await this.plugin.app.vault.process(this.file, (data: string): string => {
      if (
        expectedOriginal !== undefined &&
        data.slice(position.start.offset, position.end.offset) !== expectedOriginal
      ) {
        return data;
      }
      return (
        data.slice(0, position.start.offset) + text + data.slice(position.end.offset, data.length)
      );
    });
  }

  async insertLine(lineNumber: number, text: string): Promise<void> {
    await this.plugin.app.vault.process(this.file, (data: string): string => {
      const eol = data.includes('\r\n') ? '\r\n' : '\n';
      const lines = splitIntoLines(data);
      insertAt(lines, text, lineNumber);
      return lines.join(eol);
    });
  }

  async getLine(lineNumber: number): Promise<string> {
    const data = await this.plugin.app.vault.cachedRead(this.file);
    const lines = splitIntoLines(data);
    return lines[lineNumber];
  }

  async getRange(position: Pos): Promise<string> {
    const content = await this.plugin.app.vault.cachedRead(this.file);
    return content.slice(position.start.offset, position.end.offset);
  }
}

/**
 * Automatically judges which of ActiveNoteIO or NonActiveNoteIO
 * should be used for the given file.
 */
export function getIO(
  plugin: LatexReferencer,
  file: TFile,
  activeMarkdownView?: MarkdownView | null
) {
  const active = activeMarkdownView ?? plugin.app.workspace.getActiveViewOfType(MarkdownView);
  if (active && active.file?.path === file.path && isEditingView(active)) {
    return new ActiveNoteIO(plugin, file, active.editor);
  }
  const leaves = plugin.app.workspace?.getLeavesOfType?.('markdown') ?? [];
  for (const leaf of leaves) {
    const view = leaf.view;
    if (view instanceof MarkdownView && view.file?.path === file.path && isEditingView(view)) {
      return new ActiveNoteIO(plugin, file, view.editor);
    }
  }
  return new NonActiveNoteIO(plugin, file);
}
