import { useState, type FormEvent } from 'react';
import type { CompanyMember, MemberRole, TeamInvite } from '../types/invoice';

interface TeamScreenProps {
  currentUserUid: string;
  currentUserRole: MemberRole;
  members: CompanyMember[];
  invites: TeamInvite[];
  onInvite: (email: string, role: MemberRole) => Promise<void>;
  onRevokeInvite: (inviteId: string) => Promise<void>;
  onUpdateRole: (memberUid: string, role: MemberRole) => Promise<void>;
  onRemoveMember: (memberUid: string) => Promise<void>;
}

export function TeamScreen({
  currentUserUid,
  currentUserRole,
  members,
  invites,
  onInvite,
  onRevokeInvite,
  onUpdateRole,
  onRemoveMember,
}: TeamScreenProps) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('reviewer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwner = currentUserRole === 'owner';
  const pendingInvites = invites.filter((inv) => inv.status === 'pending');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
      setError('Please enter a valid Google email address.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onInvite(clean, role);
      setEmail('');
    } catch {
      setError('Could not send invite. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 px-lg md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-lg md:gap-xl">
      <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
        Team
      </h1>

      {isOwner && (
        <section className="bg-surface border border-outline rounded-lg p-lg flex flex-col gap-md card-pop">
          <h2 className="font-title text-title-md text-on-surface">Invite a teammate</h2>
          <p className="font-body text-body-md text-on-surface-variant">
            When they sign in with this Google email, they will see your invite right away.
          </p>
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-md sm:items-end">
            <div className="flex flex-col gap-xs flex-1 min-w-0">
              <label htmlFor="invite-email" className="font-label text-label-sm text-on-surface">
                Email address
              </label>
              <input
                id="invite-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@example.com"
                className="w-full min-h-[48px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
              />
            </div>

            <div className="flex flex-col gap-xs sm:w-44">
              <label htmlFor="invite-role" className="font-label text-label-sm text-on-surface">
                Role
              </label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value as MemberRole)}
                className="w-full min-h-[48px] rounded-md bg-background border border-outline px-md font-body text-body-md text-on-background"
              >
                <option value="reviewer">Reviewer</option>
                <option value="viewer">Viewer</option>
                <option value="owner">Owner</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center min-h-[48px] px-xl rounded-full bg-primary text-on-primary font-label text-label-md hover:opacity-90 disabled:opacity-60 shrink-0 btn-pop"
            >
              {busy ? 'Sending...' : 'Send invite'}
            </button>
          </form>
          {error && (
            <p role="alert" className="text-label-sm text-status-serious">
              {error}
            </p>
          )}
        </section>
      )}

      {/* Pending Invites */}
      {pendingInvites.length > 0 && (
        <section className="bg-surface border border-outline rounded-lg p-lg flex flex-col gap-sm card-pop">
          <h2 className="font-title text-title-md text-on-surface pb-xs">Pending invites</h2>
          {pendingInvites.map((inv) => (
            <div
              key={inv.id}
              className="py-md border-t border-outline-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
            >
              <div className="flex flex-col min-w-0">
                <span className="font-body text-body-md text-on-surface break-all">{inv.email}</span>
                <span className="font-body text-label-sm text-on-surface-variant capitalize">
                  {inv.role}
                </span>
              </div>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => onRevokeInvite(inv.id)}
                  className="self-start sm:self-auto font-label text-label-sm text-status-serious underline underline-offset-4 hover:opacity-80"
                >
                  Revoke
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      {/* Members */}
      <section className="bg-surface border border-outline rounded-lg p-lg flex flex-col gap-sm card-pop">
        <h2 className="font-title text-title-md text-on-surface pb-xs">Members</h2>
        {members.map((member) => {
          const isSelf = member.uid === currentUserUid;
          return (
            <div
              key={member.uid}
              className="py-md border-t border-outline-subtle flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
            >
              <div className="flex flex-col min-w-0">
                <span className="font-title text-body-md font-bold text-on-surface break-words">
                  {member.displayName} {isSelf ? '(You)' : ''}
                </span>
                <span className="font-body text-label-sm text-on-surface-variant break-all">
                  {member.email}
                </span>
              </div>

              <div className="flex items-center gap-md shrink-0">
                {isOwner && !isSelf ? (
                  <>
                    <select
                      aria-label={`Role for ${member.displayName}`}
                      value={member.role}
                      onChange={(e) => onUpdateRole(member.uid, e.target.value as MemberRole)}
                      className="min-h-[40px] rounded-md bg-background border border-outline px-sm font-label text-label-sm text-on-background"
                    >
                      <option value="reviewer">Reviewer</option>
                      <option value="viewer">Viewer</option>
                      <option value="owner">Owner</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => onRemoveMember(member.uid)}
                      className="font-label text-label-sm text-status-serious underline underline-offset-4 hover:opacity-80"
                    >
                      Remove
                    </button>
                  </>
                ) : (
                  <span className="font-label text-label-sm text-on-surface-variant capitalize">
                    {member.role}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </section>
    </main>
  );
}
