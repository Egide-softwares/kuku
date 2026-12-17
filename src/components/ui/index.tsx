import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle, X } from 'lucide-react';
import { Dialog as RadixDialog, Slot } from 'radix-ui';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex max-w-full shrink-0 items-center justify-center gap-2 rounded-xl text-center leading-tight font-semibold transition active:scale-[.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[1.15em] [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-leaf text-leaf-ink hover:brightness-110',
        yolk: 'bg-yolk text-yolk-ink hover:brightness-105',
        outline: 'border bg-card hover:bg-sunken',
        ghost: 'hover:bg-sunken',
        danger: 'bg-danger-tint text-danger hover:brightness-95',
      },
      size: { sm: 'min-h-9 px-3 py-1 text-sm', md: 'min-h-11 px-4 py-1.5', lg: 'min-h-14 px-6 py-2 text-lg', icon: 'size-11' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export function Button({ className, variant, size, asChild, busy, children, disabled, ...props }: ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot.Root className={classes}>{children}</Slot.Root>;
  return (
    <button type="button" className={classes} disabled={disabled || busy} {...props}>
      {busy && <LoaderCircle className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ className, ...props }: ComponentProps<'section'>) {
  return <section className={cn('rounded-2xl border bg-card p-4 sm:p-5', className)} {...props} />;
}

const control =
  'h-12 w-full rounded-xl border bg-card px-3.5 text-base transition placeholder:text-soft/70 focus-visible:border-ring aria-invalid:border-danger';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn(control, className)} {...props} />;
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => (
  <textarea className={cn(control, 'h-auto min-h-24 py-3', className)} {...props} />
);
/** The phone's own picker, which is quicker and more familiar than a drawn one. */
export const Select = ({ className, ...props }: ComponentProps<'select'>) => (
  <select className={cn(control, 'pr-8', className)} {...props} />
);

export function Field({ label, hint, error, children, className }: {
  label: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined })}
      {note && (
        <p id={`${id}-note`} role={error ? 'alert' : undefined} className={cn('text-sm text-soft', error && 'text-danger')}>
          {note}
        </p>
      )}
    </div>
  );
}

const badge = cva('inline-flex w-fit max-w-full shrink-0 items-center gap-1 rounded-[.7rem] px-2.5 py-0.5 text-left text-xs font-semibold [&_svg]:size-3.5 [&_svg]:shrink-0', {
  variants: {
    tone: {
      plain: 'bg-sunken text-soft',
      brand: 'bg-brand-tint text-link',
      warn: 'bg-warn-tint text-warn',
      danger: 'bg-danger-tint text-danger',
    },
  },
  defaultVariants: { tone: 'plain' },
});
export const Badge = ({ className, tone, ...props }: ComponentProps<'span'> & VariantProps<typeof badge>) => (
  <span className={cn(badge({ tone }), className)} {...props} />
);

/** A sheet from the bottom on phones, a centred dialog from tablets up. */
export function Sheet({ open, onOpenChange, title, description, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/45 data-[state=open]:animate-in data-[state=open]:fade-in" />
        <RadixDialog.Content
          className="fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto [scrollbar-width:thin] rounded-t-3xl bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-8 sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[30rem] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-3xl sm:p-6"
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <RadixDialog.Title className="text-xl font-bold">{title}</RadixDialog.Title>
              {description && <RadixDialog.Description className="mt-1 text-soft">{description}</RadixDialog.Description>}
            </div>
            <RadixDialog.Close className="-mt-1.5 -mr-2 grid size-11 place-items-center rounded-xl text-soft hover:bg-sunken" aria-label={t('common.close')}>
              <X className="size-5" />
            </RadixDialog.Close>
          </div>
          {children}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function Page({ title, subtitle, action, children, back }: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  back?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-5 px-4 py-5 sm:px-6 lg:gap-6 lg:px-8 lg:py-8">
      <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          {back}
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
          {subtitle && <div className="mt-1 text-soft">{subtitle}</div>}
        </div>
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </header>
      {children}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center">
      <div className="grid size-14 place-items-center rounded-2xl bg-brand-tint text-brand [&_svg]:size-7">{icon}</div>
      <h2 className="text-lg font-bold">{title}</h2>
      {children && <p className="max-w-sm text-soft">{children}</p>}
      {action}
    </div>
  );
}

export const Segmented = <T extends string>({ value, onChange, options, label }: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) => (
  <div role="radiogroup" aria-label={label} className="flex gap-1 overflow-x-auto rounded-2xl bg-sunken p-1">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={value === o.value}
        onClick={() => onChange(o.value)}
        className="h-11 min-w-fit flex-1 rounded-xl px-2.5 font-semibold whitespace-nowrap text-soft transition aria-checked:bg-card sm:px-4 aria-checked:text-ink aria-checked:shadow-sm"
      >
        {o.label}
      </button>
    ))}
  </div>
);
