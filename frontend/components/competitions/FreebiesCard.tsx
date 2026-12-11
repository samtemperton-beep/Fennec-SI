'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { IconCake, IconPackage, IconClipboardCheck, IconCalendarEvent, IconSparkles, IconExternalLink, IconSearch } from '@tabler/icons-react'
import { createClient } from '@/lib/supabase'
import { api } from '@/lib/api'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { H2, SUB, BTN, PRIMARY, niceDate, todayNZ } from './shared'

// Competitions → Freebies: birthday rewards worth joining, free samples,
// product-testing panels and free events, found weekly. Birthday rewards you
// join get a reminder in your birthday week (from the date of birth in your
// entry details).

const supabase = createClient()
interface Freebie {
  id: string; kind: 'birthday' | 'sample' | 'panel' | 'event' | 'other'; title: string; host: string | null; url: string
  details: string | null; how: string | null; valid_until: string | null; status: 'new' | 'saved' | 'joined' | 'done' | 'skipped'
}
const KINDS: { k: Freebie['kind'] | 'all'; label: string; icon: typeof IconCake }[] = [
  { k: 'all', label: 'All', icon: IconSparkles }, { k: 'birthday', label: 'Birthday rewards', icon: IconCake },
  { k: 'sample', label: 'Free samples', icon: IconPackage }, { k: 'panel', label: 'Testing panels', icon: IconClipboardCheck },
  { k: 'event', label: 'Free events', icon: IconCalendarEvent },
]

export function FreebiesCard({ hasBirthday }: { hasBirthday: boolean }) {
  const [rows, setRows] = useState<Freebie[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [kind, setKind] = useState<Freebie['kind'] | 'all'>('all')
  const [searching, setSearching] = useState(false)
  const [showDone, setShowDone] = useState(false)

  async function load() {
    const { data, error } = await supabase.from('competition_freebies').select('*').order('found_at', { ascending: false }).limit(300)
    if (error) { if (/competition_freebies/.test(error.message)) setMissing(true); else toast.error(error.message); setRows([]); return }
    setRows((data ?? []) as Freebie[])
  }
  useEffect(() => { load() }, [])

  async function search() {
    setSearching(true)
    try {
      const r = await api.searchFreebies()
      toast.success(r.found ? `Found ${r.found} freebie${r.found === 1 ? '' : 's'}` : 'Nothing new this time.')
      await load()
    } catch (e: any) { toast.error(e.message) }
    setSearching(false)
  }

  async function setStatus(f: Freebie, status: Freebie['status']) {
    const { error } = await supabase.from('competition_freebies').update({ status }).eq('id', f.id)
    if (error) return toast.error(error.message)
    setRows(rs => rs!.map(x => x.id === f.id ? { ...x, status } : x))
  }

  if (missing) return (
    <div className="card" style={{ padding: 20, marginTop: 20 }}>
      <p style={H2}>Freebies</p>
      <p style={{ ...SUB, marginTop: 6 }}>One database update needed: run competition_more_migration.sql in the Supabase SQL Editor, then reload.</p>
    </div>
  )

  const today = todayNZ()
  const live = (rows ?? []).filter(f => !f.valid_until || f.valid_until >= today)
  const open = live.filter(f => !['done', 'skipped'].includes(f.status) && (kind === 'all' || f.kind === kind))
    .sort((a, b) => Number(b.status === 'joined') - Number(a.status === 'joined') || Number(b.status === 'saved') - Number(a.status === 'saved'))
  const done = live.filter(f => ['done', 'skipped'].includes(f.status))
  const joinedBirthday = live.filter(f => f.kind === 'birthday' && f.status === 'joined').length

  return (
    <div className="card" style={{ padding: 20, marginTop: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <p style={H2}>Freebies</p>
          <p style={SUB}>Birthday rewards, free samples, product-testing panels and free events. Found weekly.</p>
        </div>
        <button onClick={search} disabled={searching} style={BTN}>{searching ? <LoadingSpinner size={12} /> : <IconSearch size={13} />} Find freebies now</button>
      </div>

      {kind === 'birthday' || kind === 'all' ? (
        <p style={{ ...SUB, fontSize: 11, marginTop: 8 }}>
          {hasBirthday
            ? <>Join the birthday clubs you like and press <b>Joined</b>; Fennec reminds you in your birthday week{joinedBirthday ? ` (${joinedBirthday} joined)` : ''}.</>
            : <>Add your date of birth in Your entry details to get a reminder in your birthday week.</>}
          {' '}Joining a club means signing up to its emails: use your competitions address.
        </p>
      ) : null}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '12px 0' }}>
        {KINDS.map(({ k, label, icon: I }) => (
          <button key={k} onClick={() => setKind(k)} className={`topnav-pill ${kind === k ? 'active' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <I size={13} /> {label} ({live.filter(f => !['done', 'skipped'].includes(f.status) && (k === 'all' || f.kind === k)).length})
          </button>
        ))}
      </div>

      {rows === null ? <LoadingSpinner size={18} /> : open.length === 0 ? (
        <p style={SUB}>Nothing here yet. Press Find freebies now, or wait for the weekly search.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2" style={{ gap: 10 }}>
          {open.map(f => (
            <div key={f.id} style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', justifyContent: 'space-between' }}>
                <p style={{ fontWeight: 700, fontSize: 13 }}>{f.title}</p>
                {f.status !== 'new' && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--primary)', textTransform: 'uppercase' }}>{f.status}</span>}
              </div>
              {f.host && <p style={{ ...SUB, fontSize: 11 }}>{f.host}{f.valid_until ? ` · ${f.kind === 'event' ? '' : 'until '}${niceDate(f.valid_until)}` : ''}</p>}
              {f.details && <p style={{ fontSize: 12 }}>{f.details}</p>}
              {f.how && <p style={{ ...SUB, fontSize: 11 }}>{f.how}</p>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                <a href={f.url} target="_blank" rel="noopener noreferrer nofollow" style={{ ...PRIMARY, textDecoration: 'none', padding: '5px 10px' }}>Open <IconExternalLink size={12} /></a>
                {f.kind === 'birthday'
                  ? f.status !== 'joined' && <button onClick={() => setStatus(f, 'joined')} style={BTN}>Joined</button>
                  : f.status !== 'saved' && <button onClick={() => setStatus(f, 'saved')} style={BTN}>Save</button>}
                <button onClick={() => setStatus(f, 'done')} style={BTN}>{f.kind === 'birthday' ? 'Claimed' : 'Done'}</button>
                <button onClick={() => setStatus(f, 'skipped')} style={{ ...BTN, color: 'var(--text2)' }}>Skip</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {done.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <button onClick={() => setShowDone(v => !v)} style={{ background: 'none', border: 'none', color: 'var(--primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
            {showDone ? 'Hide' : 'Show'} {done.length} done or skipped
          </button>
          {showDone && done.map(f => (
            <div key={f.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0', fontSize: 12, borderTop: '1px solid var(--border)' }}>
              <span style={{ flex: 1 }}>{f.title}</span>
              <span style={{ color: 'var(--text2)' }}>{f.status === 'done' ? 'Done' : 'Skipped'}</span>
              <button onClick={() => setStatus(f, f.kind === 'birthday' ? 'joined' : 'new')} style={BTN}>Undo</button>
            </div>
          ))}
        </div>
      )}
      <p style={{ ...SUB, fontSize: 11, marginTop: 12 }}>A real freebie never needs your card details or a fee. Skip any that do.</p>
    </div>
  )
}
