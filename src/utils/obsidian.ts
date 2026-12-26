import { App, MarkdownView, Modifier, Notice, Platform, Pos, TFile } from 'obsidian';
import { locToEditorPosition } from 'utils/editor';
import { LeafArgs } from '../declarations';

///////////////////
// Markdown view //
///////////////////

export async function openFileAndSelectPosition(
  app: App,
  file: TFile,
  position: Pos,
  ...leafArgs: LeafArgs
) {
  // @ts-ignore
  const leaf = app.workspace.getLeaf(...leafArgs);
  await leaf.openFile(file);
  if (leaf.view instanceof MarkdownView) {
    // Editing view
    const editor = leaf.view.editor;
    const from = locToEditorPosition(position.start);
    const to = locToEditorPosition(position.end);

    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);

    // Reading view: thank you NothingIsLost (https://discord.com/channels/686053708261228577/840286264964022302/952218718711189554)
    leaf.view.setEphemeralState({ line: position.start.line });
  }
}

////////////
// Others //
////////////

export function getModifierNameInPlatform(mod: Modifier): string {
  if (mod === 'Mod') {
    return Platform.isMacOS || Platform.isIosApp ? '⌘' : 'ctrl';
  }
  if (mod === 'Shift') {
    return 'shift';
  }
  if (mod === 'Alt') {
    return Platform.isMacOS || Platform.isIosApp ? '⌥' : 'alt';
  }
  if (mod === 'Meta') {
    return Platform.isMacOS || Platform.isIosApp ? '⌘' : Platform.isWin ? 'win' : 'meta';
  }
  return 'ctrl';
}

export function generateEqId(prefix?: string, length: number = 8): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const prefixPart = prefix ? `${prefix}-` : '';
  let result = `eq-${prefixPart}`;
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export function showNotice(message: string, duration?: number): Notice {
  return new Notice(message, duration);
}

export function setCssProps(el: HTMLElement | SVGElement, props: Record<string, string>): void {
  const target = el as HTMLElement & { setCssProps?: (p: Record<string, string>) => void };
  if (typeof target.setCssProps === 'function') {
    target.setCssProps(props);
    return;
  }
  for (const [key, value] of Object.entries(props)) {
    el.style.setProperty(key, value);
  }
}

export function isElement(node: unknown): node is Element {
  return Boolean(node && typeof node === 'object' && (node as Node).nodeType === 1);
}

export function isHtmlElement(node: unknown): node is HTMLElement {
  return (
    isElement(node) &&
    (node.namespaceURI === 'http://www.w3.org/1999/xhtml' || node.namespaceURI === null)
  );
}

export function isHtmlTableElement(node: unknown): node is HTMLTableElement {
  return isHtmlElement(node) && node.tagName.toLowerCase() === 'table';
}
