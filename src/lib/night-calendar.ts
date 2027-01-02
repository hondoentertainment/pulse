import type { PickRow } from './discovery'
import type { Stop } from './night-plan'

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '')
const text = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n')

/** Calendar lines may hold 75 bytes, so longer ones continue on an indented line. */
function fold(line: string): string {
  const encoder = new TextEncoder()
  let out = ''
  let size = 0
  for (const char of line) {
    const bytes = encoder.encode(char).length
    if (size + bytes > 74) {
      out += '\r\n '
      size = 1
    }
    out += char
    size += bytes
  }
  return out
}

/** One calendar event per stop, in the standard format every calendar app opens. */
export function nightCalendar(rows: readonly PickRow[], stops: readonly Stop[], link: string, now = new Date()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pulse//My night//EN']
  rows.forEach(({ v }, i) => {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${stamp(stops[i].arrive)}-${v.id}@pulse`,
      'DTSTAMP:' + stamp(now),
      'DTSTART:' + stamp(stops[i].arrive),
      'DTEND:' + stamp(stops[i].leave),
      'SUMMARY:' + text(v.name),
      'LOCATION:' + text(v.location.address || v.name),
      'DESCRIPTION:' + text('Planned in Pulse. Check hours with the venue.\n' + link),
      'END:VEVENT',
    )
  })
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
