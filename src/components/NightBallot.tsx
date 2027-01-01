import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import type { PickRow } from '@/lib/discovery'
import { buildAuthPath } from '@/lib/auth-return-intent'

type Count = { venue_id: string; votes: number; mine: boolean; closes: string }

export function nightPollChannelName(pollId: string): string {
  return `night-poll:${pollId}`
}

export function NightBallot({ id, rows, user }: { id: string; rows: PickRow[]; user?: string }) {
  const [busy, setBusy] = useState(false)
  const queryClient = useQueryClient()
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null)
  const result = useQuery({
    queryKey: ['night-ballot', id, user],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('night_ballot', { poll_id: id })
      if (error) throw error
      return data as Count[]
    },
    refetchInterval: 20000,
    retry: false,
  })

  useEffect(() => {
    const channel = supabase
      .channel(nightPollChannelName(id), {
        config: { broadcast: { self: false } },
      })
      .on('broadcast', { event: 'vote' }, () => {
        void queryClient.invalidateQueries({ queryKey: ['night-ballot', id] })
      })
      .subscribe()

    channelRef.current = channel
    return () => {
      void channel.unsubscribe()
      channelRef.current = null
    }
  }, [id, queryClient])

  async function vote(choice: string) {
    setBusy(true)
    try {
      const { error } = await supabase.rpc('night_ballot', { poll_id: id, venue_choice: choice })
      if (error) throw error
      await result.refetch()
      void channelRef.current?.send({
        type: 'broadcast',
        event: 'vote',
        payload: { pollId: id, updatedAt: Date.now() },
      })
    } catch {
      toast.error('Vote was not saved. Check your connection and whether voting is still open.')
    } finally {
      setBusy(false)
    }
  }
  if (result.isError) return <p role="alert">We couldn’t open this poll. Check the invite link.</p>
  if (!result.data?.length) return <p role="status">Loading votes…</p>
  const closed = Date.parse(result.data[0].closes) <= Date.now()
  return (
    <section className="grid gap-2 rounded-2xl border border-border bg-card p-4">
      <h2 className="font-bold">{closed ? 'Final votes' : 'Where should we go?'}</h2>
      {result.data.map((c) => (
        <button
          className="min-h-11 rounded-xl border px-3 text-left"
          key={c.venue_id}
          aria-pressed={c.mine}
          disabled={!user || busy || closed}
          onClick={() => vote(c.venue_id)}
        >
          {rows.find((r) => r.v.id === c.venue_id)?.v.name ?? 'Listing unavailable'} · {c.votes}{' '}
          {c.votes === 1 ? 'vote' : 'votes'} {c.mine ? '✓ Your pick' : ''}
        </button>
      ))}
      {!user && !closed && (
        <Link className="underline" to={buildAuthPath(location.pathname + location.search)}>
          Sign in to vote
        </Link>
      )}
      <button
        onClick={() =>
          navigator.clipboard
            .writeText(location.href)
            .then(() => toast.success('Poll link copied'))
            .catch(() => toast.error('Copy the address from your browser.'))
        }
      >
        Copy poll link
      </button>
    </section>
  )
}
