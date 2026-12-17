'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Alert, Spinner, Plus, Gavel } from '@/components/icons';
import { Masthead } from '@/components/ui/Masthead';
import { StatStrip } from '@/components/ui/StatStrip';
import { Tabs } from '@/components/ui/Tabs';
import { TeamCrest } from '@/components/ui/TeamCrest';
import { SectionTitle } from '@/components/ui/SectionTitle';

export default function DashboardPage() {
  const router = useRouter();
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'joined' | 'created' | 'available' | 'teams'>('available');

  // Join Room by Code state
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/users/dashboard')
      .then((res) => {
        if (res.status === 401) {
          router.push('/login');
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && data.success) {
          setDashboardData(data.dashboard);
        } else if (data) {
          setError(data.error || 'Failed to load dashboard');
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [router]);

  const handleJoinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    router.push(`/rooms/${joinCode.trim().toUpperCase()}`);
  };

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4">
        <Spinner className="w-8 h-8 text-arena-green animate-spin" />
        <span className="kicker">Entering Auction Headquarters...</span>
      </div>
    );
  }

  if (error || !dashboardData) {
    return (
      <div className="max-w-xl mx-auto my-16 border-t-4 border-arena-rose bg-arena-surface p-8">
        <Alert className="w-10 h-10 text-arena-rose mb-4" />
        <h2 className="font-display text-3xl leading-none tracking-wide mb-2">Access Error</h2>
        <p className="text-sm text-arena-muted mb-6">{error || 'Please log in to continue'}</p>
        <Link
          href="/login"
          className="inline-flex px-6 py-2.5 rounded-full bg-ink text-white font-cond font-bold text-sm uppercase tracking-[0.12em] press"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  const { user, availableRooms, joinedRooms, createdRooms, teamMemberships, recentActivity } =
    dashboardData;

  return (
    <div>
      {/* Manager masthead: who you are, quick actions, and your numbers */}
      <Masthead
        kicker={<>Manager &middot; {user.role}</>}
        title={user.username}
        subtitle={user.bio || 'Tactical director & squad builder • Ready for the live draft'}
        aside={
          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href="/rooms/create"
              className="slot-cta h-11 px-5 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors flex items-center justify-center gap-1.5 press"
            >
              <Plus className="w-4 h-4" />
              <span>Create Room</span>
            </Link>
            <Link
              href="/demo"
              className="h-11 px-5 rounded-full border border-white/25 hover:border-white text-white font-cond font-bold text-sm uppercase tracking-[0.12em] transition-colors flex items-center justify-center gap-1.5 press"
            >
              <Gavel className="w-4 h-4" />
              <span>Practice vs AI</span>
            </Link>

            {/* Join Private Room Code Form */}
            <form onSubmit={handleJoinByCode} className="flex items-stretch h-11 rounded-full border border-white/25 focus-within:border-white overflow-hidden">
              <input
                type="text"
                placeholder="ROOM CODE"
                aria-label="Room code"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                className="pl-5 pr-2 bg-transparent text-white placeholder:text-white/40 font-cond font-semibold text-sm uppercase tracking-[0.2em] w-36 flex-1 min-w-0 focus:outline-none"
              />
              <button
                type="submit"
                className="slot-cta px-4 bg-white text-ink font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-white/90 transition-colors"
              >
                Join
              </button>
            </form>
          </div>
        }
      >
        <StatStrip
          dark
          className="mt-7 max-w-3xl"
          stats={[
            { label: 'Rooms joined', value: joinedRooms.length },
            { label: 'Rooms created', value: createdRooms.length },
            { label: 'My teams', value: teamMemberships.length, accent: true },
            { label: 'Public arenas', value: availableRooms.length },
          ]}
        />
      </Masthead>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid lg:grid-cols-12 gap-10">
        <div className={recentActivity.length > 0 ? 'lg:col-span-8 min-w-0' : 'lg:col-span-12 min-w-0'}>
          <Tabs
            label="Arena lists"
            value={activeTab}
            onChange={setActiveTab}
            className="mb-2"
            items={[
              { id: 'available', label: 'Available Arenas', count: availableRooms.length },
              { id: 'joined', label: 'Joined Arenas', count: joinedRooms.length },
              { id: 'created', label: 'Created by Me', count: createdRooms.length },
              { id: 'teams', label: 'Team Memberships', count: teamMemberships.length },
            ]}
          />

          {/* Tab 1: Available Public Rooms */}
          {activeTab === 'available' && (
            availableRooms.length === 0 ? (
              <EmptyState title="No Public Rooms Open Yet" text="Be the pioneer and host the first auction room!">
                <CreateLink label="Create An Arena Room" />
              </EmptyState>
            ) : (
              <ul className="ledger">
                {availableRooms.map((room: any) => (
                  <RoomRow
                    key={room.id}
                    href={`/rooms/${room.code}`}
                    code={room.code}
                    name={room.name}
                    tag={statusLabel(room.status)}
                    detail={room.description || 'Live football player bidding arena with custom settings.'}
                    meta={
                      <>
                        <TeamsFill count={room.teamCount} max={room.maxTeams} />
                        <span className="hidden sm:inline">Admin: {room.adminUsername}</span>
                      </>
                    }
                    action="Enter Lobby"
                  />
                ))}
              </ul>
            )
          )}

          {/* Tab 2: Joined Rooms */}
          {activeTab === 'joined' && (
            joinedRooms.length === 0 ? (
              <EmptyState title="You haven't joined any rooms" text="Browse public rooms or join via invitation code above." />
            ) : (
              <ul className="ledger">
                {joinedRooms.map((room: any) => (
                  <RoomRow
                    key={room.id}
                    href={`/rooms/${room.code}`}
                    code={room.code}
                    name={room.name}
                    tag={room.role}
                    detail={
                      <>
                        My Team: <span className="text-ink font-semibold">{room.teamName || 'None assigned yet'}</span>
                      </>
                    }
                    crest={room.teamName || undefined}
                    action="Open Arena"
                    strong
                  />
                ))}
              </ul>
            )
          )}

          {/* Tab 3: Created Rooms */}
          {activeTab === 'created' && (
            createdRooms.length === 0 ? (
              <EmptyState title="You haven't created any rooms" text="Set up your own custom purse, rounds, and auction rules!">
                <CreateLink label="Create Arena Now" />
              </EmptyState>
            ) : (
              <ul className="ledger">
                {createdRooms.map((room: any) => (
                  <RoomRow
                    key={room.id}
                    href={`/rooms/${room.code}`}
                    code={room.code}
                    name={room.name}
                    tag="Admin"
                    detail={
                      <>
                        {room.visibility} &bull; {room.teamCount} Teams registered
                      </>
                    }
                    action="Manage Room"
                    strong
                  />
                ))}
              </ul>
            )
          )}

          {/* Tab 4: Team Memberships: each team gets its own crest card */}
          {activeTab === 'teams' && (
            teamMemberships.length === 0 ? (
              <EmptyState title="No Team Assignments Yet" text="Join a room to form an individual team or collaborate with friends." />
            ) : (
              <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4 pt-4">
                {teamMemberships.map((tm: any) => (
                  <Link
                    key={tm.teamId}
                    href={`/rooms/${tm.roomCode}`}
                    className="group relative block bg-ink text-white notch lift overflow-hidden"
                  >
                    <div className="band px-5 pt-5 pb-4 flex items-start gap-4">
                      <TeamCrest name={tm.teamName} size={44} />
                      <div className="min-w-0 flex-1">
                        <p className="kicker truncate">{tm.roomName}</p>
                        <h3 className="font-display text-[28px] leading-[0.9] tracking-wide mt-1 break-words">{tm.teamName}</h3>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 border-t border-white/10 bg-white/[0.03]">
                      <div className="px-5 py-3">
                        <span className="kicker">Purse</span>
                        <span className="block font-display text-2xl leading-none text-signal mt-1">${tm.purse.toFixed(1)}M</span>
                      </div>
                      <div className="px-5 py-3 border-l border-white/10">
                        <span className="kicker">Players</span>
                        <span className="block font-display text-2xl leading-none mt-1">{tm.playerCount}</span>
                      </div>
                      <div className="px-4 py-3 border-l border-white/10 flex flex-col justify-between">
                        <span className="kicker">{tm.role}</span>
                        <span className="flex items-center gap-1 font-cond text-xs font-bold uppercase tracking-[0.12em] text-white/70 group-hover:text-white mt-1">
                          View Team
                          <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )
          )}
        </div>

        {/* Recent Activity: a match-report style timeline */}
        {recentActivity.length > 0 && (
          <aside className="lg:col-span-4">
            <SectionTitle title="Recent Activity" meta="Live feed" className="!mb-0" />
            <ol className="relative">
              {recentActivity.map((act: any) => (
                <li key={act.id} className="grid grid-cols-[52px_1fr] gap-3 py-3 border-b border-hairline-soft text-sm">
                  <span className="font-cond text-sm font-semibold text-arena-muted pt-px">
                    {new Date(act.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span className="relative pl-4 text-ink before:absolute before:left-0 before:top-[7px] before:w-1.5 before:h-1.5 before:rounded-full before:bg-arena-green">
                    {act.description}
                  </span>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </div>
    </div>
  );
}

/** Room status as a readable label (WAITING_FOR_PLAYERS → Waiting for players). */
function statusLabel(status: string) {
  const s = String(status ?? '').replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A room in a list: code and tag, name, one line of detail, and the way in. */
function RoomRow({
  href,
  code,
  name,
  tag,
  detail,
  meta,
  crest,
  action,
  strong = false,
}: {
  href: string;
  code: string;
  name: string;
  tag: React.ReactNode;
  detail: React.ReactNode;
  meta?: React.ReactNode;
  crest?: string;
  action: string;
  strong?: boolean;
}) {
  return (
    <li>
      <Link href={href} className="group grid grid-cols-[1fr_auto] items-center gap-4 py-4 pl-3 -ml-3 pr-1 border-l-[3px] border-transparent hover:border-arena-green hover:bg-arena-surface/60 transition-colors">
        <div className="min-w-0 flex items-center gap-4">
          {crest && <TeamCrest name={crest} size={30} className="hidden sm:block" />}
          <div className="min-w-0">
            <div className="flex items-center gap-3 mb-1">
              <span className="font-cond text-xs font-bold tracking-[0.18em] text-arena-green">#{code}</span>
              <span className="kicker !tracking-[0.12em] px-2 py-0.5 border border-hairline-soft rounded-full">{tag}</span>
            </div>
            <h3 className="font-display text-2xl leading-none tracking-wide truncate">{name}</h3>
            <p className="text-xs text-arena-muted mt-1 line-clamp-1">{detail}</p>
            {meta && <div className="flex items-center gap-4 mt-2 text-xs text-arena-muted">{meta}</div>}
          </div>
        </div>
        <span
          className={`flex items-center gap-1.5 h-9 px-4 rounded-full font-cond text-xs font-bold uppercase tracking-[0.12em] transition-colors whitespace-nowrap ${
            strong ? 'bg-ink text-white group-hover:bg-arena-green' : 'border border-hairline text-ink group-hover:border-ink'
          }`}
        >
          <span className="hidden sm:inline">{action}</span>
          <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </Link>
    </li>
  );
}

/** How full a room is: a short bar and "3 / 8 teams". */
function TeamsFill({ count, max }: { count: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (count / max) * 100) : 0;
  return (
    <span className="flex items-center gap-2">
      <span className="relative w-16 h-1 bg-hairline-soft overflow-hidden">
        <span className="absolute inset-y-0 left-0 bg-arena-green" style={{ width: `${pct}%` }} />
      </span>
      <span>
        Teams: {count} / {max}
      </span>
    </span>
  );
}

function EmptyState({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="dot-grid mt-4 px-6 py-12 text-center">
      <h3 className="font-display text-3xl leading-none tracking-wide">{title}</h3>
      <p className="text-sm text-arena-muted mt-2 mb-5">{text}</p>
      {children}
    </div>
  );
}

function CreateLink({ label }: { label: string }) {
  return (
    <Link
      href="/rooms/create"
      className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full bg-arena-green text-white font-cond font-bold text-sm uppercase tracking-[0.12em] hover:bg-arena-green-hover transition-colors press"
    >
      <Plus className="w-4 h-4" />
      <span>{label}</span>
    </Link>
  );
}
