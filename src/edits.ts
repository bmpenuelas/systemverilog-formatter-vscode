import { diffLines } from "diff";
import { LineRange, mergeLineRanges } from "./formatter";

export interface OffsetEdit { start: number; end: number; text: string }

function splitsCharacter(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) { return false; }
  const previous = text.charCodeAt(index - 1);
  const next = text.charCodeAt(index);
  return (previous === 13 && next === 10) ||
    (previous >= 0xD800 && previous <= 0xDBFF && next >= 0xDC00 && next <= 0xDFFF);
}

function trimEdit(offset: number, before: string, after: string): OffsetEdit {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) { prefix++; }
  while (splitsCharacter(before, prefix) || splitsCharacter(after, prefix)) { prefix--; }
  let suffix = 0;
  while (suffix < before.length - prefix && suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) { suffix++; }
  while (splitsCharacter(before, before.length - suffix) || splitsCharacter(after, after.length - suffix)) { suffix--; }
  return {
    start: offset + prefix,
    end: offset + before.length - suffix,
    text: after.slice(prefix, after.length - suffix),
  };
}

/** Separate unchanged line blocks; narrow each changed hunk to its differing characters. */
export function minimalEdits(before: string, after: string): OffsetEdit[] {
  if (before === after) { return []; }
  const changes = diffLines(before, after, { timeout: 1000 });
  if (!changes) { return [trimEdit(0, before, after)]; }
  const edits: OffsetEdit[] = [];
  let offset = 0;
  let removed = "";
  let added = "";
  function flush() {
    if (removed !== added) { edits.push(trimEdit(offset, removed, added)); }
    offset += removed.length;
    removed = "";
    added = "";
  }
  for (const change of changes) {
    if (change.removed) { removed += change.value; }
    else if (change.added) { added += change.value; }
    else { flush(); offset += change.value.length; }
  }
  flush();
  return edits;
}

export function selectionLines(startLine: number, endLine: number, endCharacter: number): LineRange {
  return [startLine + 1, endLine + (endLine > startLine && endCharacter === 0 ? 0 : 1)];
}

/** Compare the working buffer (including unsaved edits) against Git's HEAD.
 *  Deleted-only hunks have no lines left to format.
 */
export function changedLines(base: string, current: string): LineRange[] {
  const changes = diffLines(base.replace(/\r\n/gu, "\n"), current.replace(/\r\n/gu, "\n"), { timeout: 1000 });
  if (!changes) { throw new Error("Too many changes to format changed lines safely."); }
  let line = 1;
  const ranges: LineRange[] = [];
  for (const change of changes) {
    if (change.removed) { continue; }
    const count = change.count;
    if (change.added && count) { ranges.push([line, line + count - 1]); }
    line += count;
  }
  return mergeLineRanges(ranges);
}
