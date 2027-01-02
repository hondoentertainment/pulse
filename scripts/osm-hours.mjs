const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_INDEX = { mo: 0, tu: 1, we: 2, th: 3, fr: 4, sa: 5, su: 6 };

function toClock(raw) {
  const match = String(raw)
    .trim()
    .match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour === 24 && minute === 0) return '11:59 PM';
  if (hour >= 24 && hour <= 29 && minute <= 59) {
    hour -= 24;
  }
  if (hour > 23 || minute > 59) return null;
  const mer = hour >= 12 ? 'PM' : 'AM';
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:${String(minute).padStart(2, '0')} ${mer}`;
}

function parseDayToken(token) {
  const key = token.trim().slice(0, 2).toLowerCase();
  return DAY_INDEX[key] ?? null;
}

function expandDays(spec) {
  const days = new Set();
  for (const part of spec.split(',')) {
    const range = part.trim().split('-');
    if (range.length === 1) {
      const day = parseDayToken(range[0]);
      if (day === null) return null;
      days.add(day);
      continue;
    }
    if (range.length !== 2) return null;
    const start = parseDayToken(range[0]);
    const end = parseDayToken(range[1]);
    if (start === null || end === null) return null;
    let cursor = start;
    days.add(cursor);
    while (cursor !== end) {
      cursor = (cursor + 1) % 7;
      days.add(cursor);
    }
  }
  return [...days];
}

function isDayOnly(piece) {
  return /^(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*$/i.test(piece.trim());
}

function isRulePiece(piece) {
  return /\d{1,2}:\d{2}|\b(?:off|closed)\b/i.test(piece);
}

function splitCommaRules(block) {
  const parts = [];
  let current = '';
  for (const token of block.split(',')) {
    const piece = token.trim();
    if (!piece) continue;
    if (!current) {
      current = piece;
      continue;
    }
    const currentHasTime = isRulePiece(current);
    if (currentHasTime && (isRulePiece(piece) || isDayOnly(piece))) {
      parts.push(current);
      current = piece;
    } else {
      current += `,${piece}`;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function splitRules(value) {
  const rules = [];
  const blocks = value
    .split(';')
    .map(part => part.trim())
    .filter(Boolean);
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const next = blocks[index + 1];
    if (isDayOnly(block) && next && /^\d{1,2}:\d{2}\s*-/.test(next)) {
      rules.push(...splitCommaRules(`${block} ${next}`));
      index += 1;
      continue;
    }
    rules.push(...splitCommaRules(block));
  }
  return rules;
}

function parseRule(rule) {
  const cleaned = rule
    .replace(/;+\s*$/g, '')
    .replace(/\s+open$/i, '')
    .trim();
  const off = cleaned.match(
    /^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)\s+(?:off|closed)$/i
  );
  if (off) {
    const days = expandDays(off[1]);
    return days ? { days, off: true } : null;
  }
  const match = cleaned.match(
    /^(?:((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)\s*;?\s+)?(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\+?$/i
  );
  if (!match) return null;
  if (/\+$/.test(cleaned)) return null;
  const days = match[1] ? expandDays(match[1]) : [0, 1, 2, 3, 4, 5, 6];
  const open = toClock(match[2]);
  const close = toClock(match[3]);
  if (!days || !open || !close) return null;
  return { days, open, close, off: false };
}

function stripPublicHolidayClauses(value) {
  return value
    .replace(/\bPH\b\s*,\s*/gi, '')
    .replace(/\s*,\s*\bPH\b/gi, '')
    .replace(/(?:^|;)\s*PH(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*\s+(?:off|closed)\b/gi, '')
    .replace(
      /(?:^|;)\s*(?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*,\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*\s*,\s*PH\s+(?:off|closed)\b/gi,
      ''
    )
    .replace(/^\s*;\s*|\s*;\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Conservative OSM opening_hours → Pulse weekday ranges. Unparsed values are omitted. */
export function parseOsmHours(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || /sunrise|sunset|\bSH\b|\|\|/i.test(value)) return null;
  if (/^["'].*["']$/.test(value) || /temporarily closed|not open yet/i.test(value)) return null;
  if (/^(?:closed|off)$/i.test(value)) return null;
  if (/\bPH\b/i.test(value)) {
    value = stripPublicHolidayClauses(value);
    if (
      !value ||
      /\bPH\b/i.test(value) ||
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(value)
    ) {
      return null;
    }
  }
  if (/^24\/7$/i.test(value)) {
    return Object.fromEntries(WEEKDAYS.map(day => [day, '12:00 AM - 11:59 PM']));
  }
  const hours = {};
  const rules = splitRules(value);
  if (!rules) return null;
  for (const rule of rules) {
    const parsed = parseRule(rule);
    if (!parsed) return null;
    for (const day of parsed.days) {
      if (parsed.off) {
        delete hours[WEEKDAYS[day]];
        continue;
      }
      const next = `${parsed.open} - ${parsed.close}`;
      const current = hours[WEEKDAYS[day]];
      if (current) {
        if (current.split(', ').includes(next)) continue;
        hours[WEEKDAYS[day]] = `${current}, ${next}`;
        continue;
      }
      hours[WEEKDAYS[day]] = next;
    }
  }
  return Object.keys(hours).length > 0 ? hours : null;
}
