/**
 * Lightweight VTT / SRT / ASS subtitle parser and active-cue lookup for external subtitle tracks.
 */

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (nums.length === 2) {
    return nums[0] * 60 + nums[1];
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2];
}

function cleanCueText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, '') // ASS/SSA override tags like {\pos(x,y)}
    .replace(/\\N|\\n/g, '\n')
    .replace(/<[^>]+>/g, '') // VTT/HTML tags like <i>, <c.color>
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseVttOrSrt(rawText: string): SubtitleCue[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (!lines.length) continue;

    const timingIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx];
    const [left, rightWithSettings] = timingLine.split('-->');
    if (!left || !rightWithSettings) continue;
    const right = rightWithSettings.trim().split(/\s+/)[0] ?? '';

    const start = parseTimestamp(left);
    const end = parseTimestamp(right);
    if (start === null || end === null || end <= start) continue;

    const text = cleanCueText(lines.slice(timingIdx + 1).join('\n'));
    if (!text) continue;
    cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
}

function parseAss(rawText: string): SubtitleCue[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const lines = normalized.split('\n');
  let formatCols: string[] = [
    'Layer',
    'Start',
    'End',
    'Style',
    'Name',
    'MarginL',
    'MarginR',
    'MarginV',
    'Effect',
    'Text',
  ];
  const cues: SubtitleCue[] = [];
  let inEvents = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[events\]/i.test(trimmed)) {
      inEvents = true;
      continue;
    }
    if (inEvents && trimmed.startsWith('[')) {
      inEvents = false;
      continue;
    }
    if (/^Format:/i.test(trimmed) && inEvents) {
      formatCols = trimmed
        .slice(7)
        .split(',')
        .map((c) => c.trim());
      continue;
    }
    if (!/^Dialogue:/i.test(trimmed)) continue;

    const rest = trimmed.slice(9).trimStart();
    const parts: string[] = [];
    let cursor = 0;
    for (let i = 0; i < formatCols.length - 1; i++) {
      const comma = rest.indexOf(',', cursor);
      if (comma === -1) break;
      parts.push(rest.slice(cursor, comma).trim());
      cursor = comma + 1;
    }
    parts.push(rest.slice(cursor));

    const startIdx = formatCols.findIndex((c) => c.toLowerCase() === 'start');
    const endIdx = formatCols.findIndex((c) => c.toLowerCase() === 'end');
    const textIdx = formatCols.findIndex((c) => c.toLowerCase() === 'text');
    if (startIdx === -1 || endIdx === -1 || textIdx === -1) continue;

    const start = parseTimestamp(parts[startIdx] ?? '');
    const end = parseTimestamp(parts[endIdx] ?? '');
    const text = cleanCueText(parts[textIdx] ?? '');
    if (start === null || end === null || end <= start || !text) continue;
    cues.push({ start, end, text });
  }

  return cues.sort((a, b) => a.start - b.start);
}

/** Parse WebVTT, SubRip (.srt), or ASS/SSA subtitle text into sorted timed cues. */
export function parseSubtitleText(rawText: string, format?: string): SubtitleCue[] {
  if (!rawText || typeof rawText !== 'string') return [];
  const lowerFmt = (format ?? '').toLowerCase();
  if (
    lowerFmt === 'ass' ||
    lowerFmt === 'ssa' ||
    /\[Script Info\]/i.test(rawText) ||
    /^Dialogue:/im.test(rawText)
  ) {
    return parseAss(rawText);
  }
  return parseVttOrSrt(rawText);
}

/** Return active cue text(s) at `timeSeconds`, or null when none match. */
export function findActiveSubtitleText(cues: SubtitleCue[], timeSeconds: number): string | null {
  if (!cues.length || !Number.isFinite(timeSeconds)) return null;
  const active: string[] = [];
  for (const cue of cues) {
    if (cue.start > timeSeconds) break;
    if (timeSeconds >= cue.start && timeSeconds <= cue.end) {
      if (!active.includes(cue.text)) active.push(cue.text);
    }
  }
  return active.length > 0 ? active.join('\n') : null;
}
