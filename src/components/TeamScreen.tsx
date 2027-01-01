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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send invite. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 px-md md:px-2xl pt-sm md:pt-md pb-2xl max-w-4xl w-full flex flex-col gap-xl">
      <div className="flex flex-col gap-xs pb-md border-b border-outline">
        <h1 className="font-headline text-headline-lg-mobile md:text-headline-lg text-on-background">
          Team
        </h1>
        {!isOwner && (
          <p className="font-body text-label-sm text-on-surface-variant">
            Only company owners can invite or change team roles.
          </p>
        )}
      </div>

      {isOwner && (
        <section className="flex flex-col gap-md pb-lg border-b border-outline-subtle">
          <h2 className="font-headline text-title-md text-on-background">Invite a teammate</h2>
          <p className="font-body text-body-md text-on-surface-variant">
            When they sign in with this Google email, they will see your invite right away.
          </p>
          <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-md sm:items-end">
            <div className="flex flex-col gap-xs flex-1 min-w-0">
              <label htmlFor="invite-email" className="font-label text-label-sm text-on-background">
                Email address
              </label>
              <input
                id="invite-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Google email address"
                className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface"
              />
            </div>

            <div className="flex flex-col gap-xs sm:w-44">
              <label htmlFor="invite-role" className="font-label text-label-sm text-on-background">
                Role
              </label>
              <select
                id="invite-role"
                value={role}
                onChange={(e) => setRole(e.target.value as MemberRole)}
                className="w-full min-h-[48px] rounded-md bg-surface mode-frame px-md font-body text-[16px] text-on-surface"
              >
                <option value="reviewer">Reviewer</option>
                <option value="viewer">Viewer</option>
                <option value="owner">Owner</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center min-h-[52px] px-xl rounded-full bg-primary text-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 shrink-0 btn-pop"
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

      {pendingInvites.length > 0 && (
        <section className="flex flex-col">
          <h2 className="font-headline text-title-md text-on-background pb-sm border-b border-outline">
            Pending invites
          </h2>
          <div className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
            {pendingInvites.map((inv) => (
              <div
                key={inv.id}
                className="py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-body text-body-md text-on-background break-all">{inv.email}</span>
                  <span className="font-body text-label-sm text-on-surface-variant capitalize">
                    {inv.role}
                  </span>
                </div>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => void onRevokeInvite(inv.id)}
                    className="self-start sm:self-auto min-h-[44px] font-label text-label-sm text-status-serious underline underline-offset-4 hover:opacity-80"
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col">
        <h2 className="font-headline text-title-md text-on-background pb-sm border-b border-outline">
          Members ({members.length})
        </h2>
        <div className="flex flex-col divide-y divide-outline-subtle border-b border-outline-subtle">
          {members.map((member) => {
            const isSelf = member.uid === currentUserUid;
            return (
              <div
                key={member.uid}
                className="py-md flex flex-col sm:flex-row sm:items-center sm:justify-between gap-sm"
              >
                <div className="flex flex-col min-w-0">
                  <span className="font-title text-body-md font-bold text-on-background break-words">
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
                        onChange={(e) => void onUpdateRole(member.uid, e.target.value as MemberRole)}
                        className="min-h-[44px] rounded-md bg-surface mode-frame px-sm font-label text-[16px] text-on-surface"
                      >
                        <option value="reviewer">Reviewer</option>
                        <option value="viewer">Viewer</option>
                        <option value="owner">Owner</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void onRemoveMember(member.uid)}
                        className="min-h-[44px] font-label text-label-sm text-status-serious underline underline-offset-4 hover:opacity-80"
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
        </div>
      </section>
    </main>
  );
}
