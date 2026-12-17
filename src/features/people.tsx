import { Copy, House, MessageCircle, Phone, Plus, Share2, UserMinus, UserPlus, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge, Button, Card, Field, Input, Page, Select, Sheet } from '@/components/ui';
import { assignHouse, endAssignment } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { useAssignments, useHouses, usePeople, type PersonView } from '@/data/queries';
import { useSession } from '@/data/session';
import { errorText, useFormat } from '@/lib/format';
import { Avatar } from './auth';
import { inviteLink } from './invited';

const ROLES = ['owner', 'manager', 'worker', 'viewer'];
interface Contact { user_id: string; email: string; phone: string | null }
interface Invite { id: string; email: string; role_code: string; expires_at: string }

export function People() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client, db } = useSession();
  const { data: people } = usePeople();
  const { data: assignments } = useAssignments();
  const { data: houses } = useHouses();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [inviting, setInviting] = useState(false);
  const [sharing, setSharing] = useState<Pick<Invite, 'id' | 'email' | 'role_code'> | null>(null);
  const [now] = useState(() => new Date().toISOString());
  const { day } = useFormat();
  const [removing, setRemoving] = useState<PersonView | null>(null);
  const admin = farm.can('users.manage');
  const who = { farmId: farm.id, userId: farm.userId, today: farm.today };

  // Contact details and invitations are never stored on the device.
  const load = useCallback(async () => {
    const [c, i] = await Promise.all([
      client.rpc('member_contacts', { p_farm: farm.id }),
      client.from('farm_invites').select('id, email, role_code, expires_at').eq('farm_id', farm.id).eq('status', 'pending').order('created_at'),
    ]);
    setContacts((c.data as Contact[] | null) ?? []);
    setInvites((i.data as Invite[] | null) ?? []);
  }, [client, farm.id]);
  useEffect(() => {
    void (async () => load())();
  }, [load, people.length]);

  async function change(person: PersonView, role: string, status: 'active' | 'removed') {
    const { error } = await client.rpc('change_member', { p_farm: farm.id, p_user: person.user_id, p_role: role, p_status: status });
    if (error) return void toast.error(errorText(t, error));
    toast.success(status === 'removed' ? t('people.removed', { name: person.full_name }) : t('common.saved'));
    setRemoving(null);
  }

  return (
    <Page title={t('people.title')} subtitle={admin && t('people.offline')}
      action={admin && <Button onClick={() => setInviting(true)}><UserPlus aria-hidden />{t('people.invite')}</Button>}>
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {people.map((p) => {
          const contact = contacts.find((c) => c.user_id === p.user_id);
          const mine = assignments.filter((a) => a.user_id === p.user_id);
          const open = houses.filter((h) => !mine.some((a) => a.house_id === h.id));
          const name = p.full_name ?? '—';
          return (
            <li key={p.user_id}>
              <Card className="grid h-full grid-cols-1 content-start gap-4">
                <div className="flex items-center gap-3">
                  <Avatar name={name} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-semibold"><span className="truncate">{name}</span>{p.user_id === farm.userId && <Badge>{t('people.you')}</Badge>}</p>
                    <p className="truncate text-sm text-soft">{contact?.email ?? t(`roles.${p.role_code}`)}</p>
                  </div>
                  {contact?.phone && (
                    <Button variant="ghost" size="icon" asChild><a href={`tel:${contact.phone}`} aria-label={t('people.call', { name })}><Phone /></a></Button>
                  )}
                  {admin && p.user_id !== farm.userId && (
                    <Button variant="ghost" size="icon" className="text-soft" aria-label={`${t('people.remove')}: ${name}`} onClick={() => setRemoving(p)}><UserMinus /></Button>
                  )}
                </div>
                {admin ? (
                  <Select aria-label={`${t('people.role')}: ${name}`} value={p.role_code} onChange={(e) => void change(p, e.target.value, 'active')}>
                    {ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                  </Select>
                ) : <Badge className="justify-self-start">{t(`roles.${p.role_code}`)}</Badge>}
                {p.role_code === 'worker' ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {mine.map((a) => (
                      <span key={a.id} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-brand-tint pl-4 font-semibold text-link">
                        {a.house}
                        <button type="button" className="grid size-11 place-items-center rounded-full" aria-label={t('people.stop', { house: a.house })} onClick={() => void endAssignment(db, who, a.id)}>
                          <X className="size-4" />
                        </button>
                      </span>
                    ))}
                    {open.length > 0 && (
                      <label className="relative inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed px-4 font-semibold text-soft hover:bg-sunken focus-within:outline-2">
                        <Plus className="size-4" aria-hidden />{t('people.assign')}
                        <select aria-label={`${t('people.assign')}: ${name}`} value="" className="absolute inset-0 cursor-pointer opacity-0"
                          onChange={(e) => void assignHouse(db, who, p.user_id, e.target.value)}>
                          <option value="" disabled>{t('people.assign')}</option>
                          {open.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                        </select>
                      </label>
                    )}
                  </div>
                ) : <p className="flex items-center gap-2 text-sm text-soft"><House className="size-4" aria-hidden />{t('people.allHouses')}</p>}
              </Card>
            </li>
          );
        })}
      </ul>
      {admin && invites.length > 0 && (
        <Card>
          <h2 className="mb-2 text-lg font-bold">{t('people.pending')}</h2>
          <ul className="divide-y">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{i.email}</span>
                  <span className="block text-sm text-soft">{t(`roles.${i.role_code}`)} · {i.expires_at > now ? t('people.until', { day: day(i.expires_at) }) : t('people.over')}</span>
                </span>
                {i.expires_at > now && <Button variant="outline" aria-label={`${t('people.share')}: ${i.email}`} onClick={() => setSharing(i)}><Share2 aria-hidden /><span className="max-sm:hidden">{t('people.share')}</span></Button>}
                <Button variant="ghost" size="icon" aria-label={`${t('people.cancelInvite')}: ${i.email}`} onClick={async () => {
                  const { error } = await client.rpc('cancel_invite', { p_invite: i.id });
                  if (error) toast.error(errorText(t, error));
                  void load();
                }}><X /></Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {inviting && <InviteSheet onClose={() => setInviting(false)} onInvited={(invite) => { setInviting(false); setSharing(invite); void load(); }} />}
      {sharing && <ShareSheet invite={sharing} onClose={() => setSharing(null)} />}
      {removing && (
        <Sheet open onOpenChange={() => setRemoving(null)} title={t('people.removeTitle', { name: removing.full_name })} description={t('people.removeText')}>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" size="lg" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" size="lg" onClick={() => void change(removing, removing.role_code, 'removed')}>{t('people.remove')}</Button>
          </div>
        </Sheet>
      )}
    </Page>
  );
}

function InviteSheet({ onClose, onInvited }: { onClose: () => void; onInvited: (invite: { id: string; email: string; role_code: string }) => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client } = useSession();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('worker');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open onOpenChange={onClose} title={t('people.inviteTitle')} description={t('people.inviteText')}>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const { data, error } = await client.rpc('invite_member', { p_farm: farm.id, p_email: email, p_role: role });
        setBusy(false);
        if (error) return void toast.error(errorText(t, error));
        onInvited({ id: data as string, email: email.trim().toLowerCase(), role_code: role });
      }}>
        <Field label={t('auth.email')}>{(p) => <Input {...p} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        <Field label={t('people.role')}>
          {(p) => <Select {...p} value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}</Select>}
        </Field>
        <Button type="submit" size="lg" busy={busy}>{t('people.sendInvite')}</Button>
      </form>
    </Sheet>
  );
}

/** The link goes to the person the way people here already talk: WhatsApp, SMS or any other app. */
function ShareSheet({ invite, onClose }: { invite: { id: string; email: string; role_code: string }; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const link = inviteLink(invite.id);
  const text = t('people.shareText', { farm: farm.name, role: t(`roles.${invite.role_code}`) });
  return (
    <Sheet open onOpenChange={onClose} title={t('people.shareTitle')} description={t('people.shareHow', { email: invite.email })}>
      <div className="grid gap-3">
        <Input readOnly aria-label={t('people.link')} value={link} onFocus={(e) => e.target.select()} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Button size="lg" asChild>
            <a href={`https://wa.me/?text=${encodeURIComponent(`${text} ${link}`)}`} target="_blank" rel="noreferrer"><MessageCircle aria-hidden />WhatsApp</a>
          </Button>
          <Button variant="outline" size="lg" onClick={async () => {
            await navigator.clipboard.writeText(link);
            toast.success(t('people.copied'));
          }}><Copy aria-hidden />{t('people.copy')}</Button>
          {'share' in navigator && (
            <Button variant="outline" size="lg" className="sm:col-span-2" onClick={() => void navigator.share({ text, url: link }).catch(() => undefined)}><Share2 aria-hidden />{t('people.shareOther')}</Button>
          )}
        </div>
      </div>
    </Sheet>
  );
}
