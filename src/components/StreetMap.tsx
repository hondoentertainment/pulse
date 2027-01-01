import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { PickRow } from '@/lib/discovery'
import { markMapInteractive } from '@/lib/cold-start'
import { resolveStreetTileUrl } from '@/lib/street-tiles'

export default function StreetMap({
  rows,
  open,
  focus,
}: {
  rows: PickRow[]
  focus?: string | null
  open: (id: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const map = useRef<L.Map | null>(null)
  const [heat, setHeat] = useState(false)
  const [zoom, setZoom] = useState(4)
  const onOpen = useRef(open)
  useEffect(() => {
    onOpen.current = open
  }, [open])
  const fitted = useRef('')
  useEffect(() => {
    if (!host.current) return
    const m = L.map(host.current, { scrollWheelZoom: false }).setView([39, -98], 4)
    map.current = m
    m.on('zoomend', () => setZoom(m.getZoom()))
    let errors = 0
    let tileUrl: string
    try {
      tileUrl = resolveStreetTileUrl()
    } catch (error) {
      console.error('[StreetMap]', error)
      setFailed(true)
      const observer = new ResizeObserver(() => m.invalidateSize())
      observer.observe(host.current)
      return () => {
        observer.disconnect()
        m.remove()
        map.current = null
        fitted.current = ''
      }
    }
    L.tileLayer(tileUrl, {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    })
      .on('tileerror', () => {
        if (++errors >= 3) setFailed(true)
      })
      .on('tileload', () => {
        errors = 0
        setFailed(false)
        markMapInteractive()
      })
      .addTo(m)
    const observer = new ResizeObserver(() => m.invalidateSize())
    observer.observe(host.current)
    return () => {
      observer.disconnect()
      m.remove()
      map.current = null
      fitted.current = ''
    }
  }, [])
  useEffect(() => {
    const m = map.current
    if (!m) return
    const layer = L.layerGroup().addTo(m)
    const bounds = L.latLngBounds([])
    // At city scale one tap zooms into each group. Individual pins stay accessible via the list.
    const clusters: { point: L.Point; rows: PickRow[] }[] = []
    for (const row of rows) {
      const { v, info } = row
      const p = L.latLng(v.location.lat, v.location.lng)
      bounds.extend(p)
      const live = info.score !== null
      if (heat && live)
        L.circle(p, {
          radius: 160 + (info.score ?? 0) * 3,
          stroke: false,
          fillColor: '#f46716',
          fillOpacity: 0.26,
          interactive: false,
        }).addTo(layer)
      const px = m.project(p, zoom)
      // Merge across cell edges as well. Keep focused venues separate for shared links.
      let point = px
      const members = [row]
      if (zoom < 18 && v.id !== focus) {
        let match
        while (
          (match = clusters.findIndex((c) => c.rows[0].v.id !== focus && c.point.distanceTo(point) < 41)) >= 0
        ) {
          members.push(...clusters.splice(match, 1)[0].rows)
          const area = L.latLngBounds(
            members.map((member) => L.latLng(member.v.location.lat, member.v.location.lng)),
          )
          point = m.project(area.getCenter(), zoom)
        }
      }
      clusters.push({ point, rows: members })
    }
    for (const { rows: group } of clusters) {
      const { v, info } = group[0]
      const grouped = group.length > 1
      const area = L.latLngBounds(group.map((row) => L.latLng(row.v.location.lat, row.v.location.lng)))
      const p = area.getCenter()
      const live = group.some((row) => row.info.score !== null)
      const label = grouped ? 'Zoom into ' + group.length + ' venues' : v.name + ' · ' + info.label
      const text = document.createElement('span')
      text.textContent = label
      const icon = L.divIcon({
        className: '',
        iconSize: [32, 32],
        html:
          '<span style="display:grid;place-items:center;width:32px;height:32px;border-radius:50%;border:2px solid white;box-shadow:0 1px 5px #0007;font:bold 12px system-ui;color:white;background:' +
          (grouped ? '#075985' : live ? '#7138c9' : '#263445') +
          '">' +
          (grouped ? group.length + '×' : (info.score ?? '?')) +
          '</span>',
      })
      L.marker(p, { icon, title: label, alt: label, keyboard: true })
        .bindTooltip(text)
        .on('click', () => {
          if (!grouped) onOpen.current(v.id)
          else
            m.setView(
              p,
              Math.min(18, Math.max(m.getZoom() + 1, m.getBoundsZoom(area, false, L.point(60, 60)))),
            )
        })
        .addTo(layer)
    }
    const ids =
      (focus ?? '') +
      ':' +
      rows
        .map((r) => r.v.id)
        .sort()
        .join()
    if (bounds.isValid() && ids !== fitted.current) {
      const selected = rows.find((r) => r.v.id === focus)?.v
      if (selected)
        m.setView([selected.location.lat, selected.location.lng], 16, {
          animate: false,
        })
      else m.fitBounds(bounds, { padding: [24, 24], maxZoom: 15, animate: false })
    }
    fitted.current = ids
    return () => {
      layer.remove()
    }
  }, [rows, zoom, heat, focus])
  return (
    <section aria-label="Street map">
      <div className="relative isolate z-0 h-[45dvh] min-h-72 overflow-hidden rounded-2xl" ref={host} />
      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
        <span>× Venues · ? Unknown · 0–100 Live</span>
        <button
          className="min-h-11 rounded-full border px-4"
          aria-pressed={heat}
          onClick={() => setHeat(!heat)}
        >
          Heatmap {heat ? 'on' : 'off'}
        </button>
      </div>
      {failed && <p role="status">Street tiles aren’t available. Browse the venue list below.</p>}
    </section>
  )
}
