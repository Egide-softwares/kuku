import { Check, ListTodo, Plus, Scale, SkipForward, Syringe, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { addTask, cancelTask, finishTask, reopenTask, skipTask } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { useAssignments, useHouses, usePeople, useTasks, type TaskView } from '@/data/queries';
import { useSession } from '@/data/session';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DoseSheet, WeighSheet } from './health-sheets';
import { useParts } from './list-filters';
import { Badge, Button, Card, Field, Input, Select, Sheet } from './ui';

/** Late, due and coming tasks. People finish their own, managers see everyone's. */
export function TaskList() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data: tasks } = useTasks();
  const [adding, setAdding] = useState(false);
  const [skipping, setSkipping] = useState<TaskView | null>(null);
  const [recording, setRecording] = useState<TaskView | null>(null);
  const manage = farm.can('house.manage');
  const due = tasks.filter((x) => x.due_date! <= farm.today || x.status !== 'open');
  const coming = tasks.filter((x) => x.due_date! > farm.today && x.status === 'open');
  const [shown, more] = useParts(due, 10);
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold"><ListTodo className="size-5 text-brand" aria-hidden />{t('tasks.title')}</h2>
        {manage && <Button variant="outline" size="sm" className="h-11" onClick={() => setAdding(true)}><Plus aria-hidden />{t('tasks.add')}</Button>}
      </div>
      {due.length ? <><ul className="divide-y">{shown.map((x) => <Task key={x.id} task={x} onSkip={() => setSkipping(x)} onRecord={() => setRecording(x)} />)}</ul>{more}</> : <p className="text-soft">{t('tasks.none')}</p>}
      {coming.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-sm font-semibold text-soft">{t('tasks.coming')}</h3>
          <ul className="divide-y">{coming.map((x) => <Task key={x.id} task={x} onSkip={() => setSkipping(x)} onRecord={() => setRecording(x)} />)}</ul>
        </>
      )}
      {adding && <AddTask onClose={() => setAdding(false)} />}
      {recording?.medicine_id && <DoseSheet key={recording.id} task={recording} onClose={() => setRecording(null)} />}
      {recording?.type === 'weighing' && <WeighSheet key={recording.id} batchId={recording.batch_id!} houseId={recording.house_id!} taskId={recording.id} onClose={() => setRecording(null)} />}
      {skipping && <SkipTask key={skipping.id} task={skipping} onClose={() => setSkipping(null)} />}
    </Card>
  );
}

function Task({ task, onSkip, onRecord }: { task: TaskView; onSkip: () => void; onRecord: () => void }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const open = task.status === 'open';
  const late = (task.window_end ?? task.due_date!) < farm.today && task.status !== 'skipped';
  const planned = task.type !== 'manual';
  // These are ticked off by recording them. Undoing one means correcting that record.
  const records = task.medicine_id ? 'give' : task.type === 'weighing' && task.batch_id ? 'weigh' : null;
  const closed = open && !!task.medicine_id && !!task.window_end && task.window_end < farm.today;
  // Each day of a treatment is given on that day.
  const early = !!task.treatment_id && task.due_date! > farm.today;
  const manage = farm.can('house.manage');
  const mine = manage || (task.assigned_to === farm.userId && farm.can('record.enter'));
  return (
    <li data-testid="task" className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      {mine && open && !early ? (
        <button type="button" onClick={() => (records ? onRecord() : void finishTask(db, task.id))} aria-label={t(`tasks.${records ?? 'finish'}`, { task: task.title })}
          className="group grid size-12 shrink-0 place-items-center rounded-xl border-2 border-ring bg-card text-brand transition hover:bg-brand-tint active:scale-95">
          {records === 'give' ? <Syringe className="size-5" /> : records === 'weigh' ? <Scale className="size-5" /> : <Check className="size-6 opacity-0 transition group-hover:opacity-60" />}
        </button>
      ) : (
        <span className={cn('grid size-12 shrink-0 place-items-center rounded-xl bg-sunken text-soft', task.status === 'done' && 'bg-leaf text-leaf-ink')}>
          {task.status === 'done' ? <Check className="size-6" aria-hidden /> : task.status === 'skipped' ? <SkipForward className="size-5" aria-hidden /> : <ListTodo className="size-5" aria-hidden />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold break-words">
          <span className={cn('min-w-0', !open && 'text-soft line-through')}>{task.title}</span>
          {late && !closed && <Badge tone={open ? 'danger' : 'warn'}>{t(open ? 'tasks.late' : 'tasks.doneLate')}</Badge>}
          {closed && <Badge tone="danger">{t('tasks.windowClosed')}</Badge>}
          {open && !closed && planned && task.due_date! <= farm.today && (task.window_end === farm.today
            ? <Badge tone="warn">{t('tasks.lastDay')}</Badge>
            : task.window_end && task.window_end > farm.today && <Badge>{t('tasks.until', { date: format.shortDate(task.window_end) })}</Badge>)}
          {task.status === 'skipped' && <Badge>{t('tasks.skipped')}</Badge>}
        </p>
        <p className="text-sm text-soft">
          {[planned && t(`tasks.types.${task.type}`), task.details, task.house, task.assigned_to !== farm.userId && task.person, task.due_date !== farm.today && format.shortDate(task.due_date!), task.skip_reason].filter(Boolean).join(' · ')}
        </p>
      </div>
      {mine && open && <Button variant="ghost" size="icon" className="text-soft" onClick={onSkip} aria-label={t('tasks.skip', { task: task.title })}><SkipForward /></Button>}
      {manage && open && !planned && <Button variant="ghost" size="icon" className="-ml-3 text-soft" onClick={() => {
        void cancelTask(db, task.id);
        toast(t('tasks.cancelled'), { action: { label: t('tasks.undo'), onClick: () => void reopenTask(db, task.id) } });
      }} aria-label={t('tasks.cancel', { task: task.title })}><X /></Button>}
      {mine && !open && !(records && task.status === 'done') && <Button variant="ghost" size="icon" className="text-soft" onClick={() => void reopenTask(db, task.id)} aria-label={t('tasks.reopen', { task: task.title })}><Undo2 /></Button>}
    </li>
  );
}

function SkipTask({ task, onClose }: { task: TaskView; onClose: () => void }) {
  const { t } = useTranslation();
  const { db } = useSession();
  const [reason, setReason] = useState('');
  return (
    <Sheet open onOpenChange={onClose} title={t('tasks.skipTitle')} description={task.title!}>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!reason.trim()) return;
        await skipTask(db, task.id, reason.trim());
        onClose();
      }}>
        <Field label={t('tasks.skipWhy')}>{(p) => <Input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!reason.trim()}>{t('tasks.skipTitle')}</Button>
      </form>
    </Sheet>
  );
}

function AddTask({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const { data: houses } = useHouses();
  const { data: people } = usePeople();
  const { data: assignments } = useAssignments();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(farm.today);
  const [house, setHouse] = useState('');
  const [chosen, setChosen] = useState<string>();
  // Whoever works in that house is the likely person.
  const person = chosen ?? assignments.find((a) => a.house_id === house && people.some((x) => x.user_id === a.user_id))?.user_id ?? farm.userId;
  const valid = title.trim().length > 0 && due >= farm.today;
  return (
    <Sheet open onOpenChange={onClose} title={t('tasks.add')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await addTask(db, { farmId: farm.id, userId: farm.userId, today: farm.today }, { title: title.trim(), due_date: due, assigned_to: person, house_id: house || undefined });
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Field label={t('tasks.what')}>{(p) => <Input {...p} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`${t('batches.house')} (${t('common.optional')})`}>
            {(p) => (
              <Select {...p} value={house} onChange={(e) => { setHouse(e.target.value); setChosen(undefined); }}>
                <option value="">{t('tasks.noHouse')}</option>
                {houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('tasks.due')} error={due < farm.today ? t('tasks.past') : undefined}>
            {(p) => <Input {...p} type="date" min={farm.today} value={due} onChange={(e) => setDue(e.target.value)} />}
          </Field>
        </div>
        <Field label={t('tasks.who')}>
          {(p) => (
            <Select {...p} value={person} onChange={(e) => setChosen(e.target.value)}>
              {people.filter((x) => x.role_code !== 'viewer').map((x) => <option key={x.user_id} value={x.user_id}>{x.full_name}</option>)}
            </Select>
          )}
        </Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
