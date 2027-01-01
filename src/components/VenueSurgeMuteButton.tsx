import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { isVenueSurgeMuted, writeVenueSurgeMuted } from '@/lib/surge-prefs'
import { fetchVenueSurgeMutedFromServer, saveVenueSurgeMuted } from '@/lib/data/surge-prefs'

export function VenueSurgeMuteButton({ venueId }: { venueId: string }) {
  const [muted, setMuted] = useState(() => isVenueSurgeMuted(venueId))
  const userToggledRef = useRef(false)

  useEffect(() => {
    userToggledRef.current = false
    setMuted(isVenueSurgeMuted(venueId))
    let cancelled = false
    void fetchVenueSurgeMutedFromServer(venueId).then((serverMuted) => {
      if (cancelled || userToggledRef.current || serverMuted === null) return
      writeVenueSurgeMuted(venueId, serverMuted)
      setMuted(serverMuted)
    })
    return () => {
      cancelled = true
    }
  }, [venueId])

  return (
    <button
      type="button"
      className="min-h-11 rounded-lg px-2 text-xs font-semibold text-muted-foreground hover:bg-secondary"
      onClick={() => {
        userToggledRef.current = true
        const next = !muted
        writeVenueSurgeMuted(venueId, next)
        setMuted(next)
        void saveVenueSurgeMuted(venueId, next).then((ok) => {
          if (!ok) {
            toast.message(next ? 'Muted on this device' : 'Unmuted on this device', {
              description: 'Server mute applies after you follow this venue and surge columns are applied.',
            })
          }
        })
      }}
    >
      {muted ? 'Unmute surge' : 'Mute surge'}
    </button>
  )
}
