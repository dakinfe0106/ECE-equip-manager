import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import Badge from '../components/ui/Badge'
import PageIntro from '../components/ui/PageIntro'
import Panel from '../components/ui/Panel'
import { buttonClassNames } from '../components/ui/buttonStyles'
import { useAuth } from '../features/auth/useAuth'
import {
  createTechnicianAccount,
  deactivateTechnicianAccount,
  getTechnicianAccounts,
  updateTechnicianAccount,
  TechnicianAccountsError,
  type TechnicianAccount,
  type TechnicianAccountCreate,
} from '../features/users/api'

const inputClass = 'w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm text-body outline-none focus:border-primary focus:shadow-[0_0_0_3px_var(--color-primary-soft)]'
const emptyForm: TechnicianAccountCreate = {
  username: '',
  first_name: '',
  last_name: '',
  email: '',
  password: '',
  confirm_password: '',
}

function DialogFrame({ title, eyebrow, onClose, submitting, children }: {
  title: string
  eyebrow: string
  onClose: () => void
  submitting: boolean
  children: ReactNode
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(9_18_32_/_48%)] p-5 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose()
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="technician-dialog-title"
        className="flex max-h-[min(780px,calc(100dvh-40px))] w-[min(650px,calc(100vw-40px))] flex-col overflow-hidden rounded-[13px] border border-line bg-white shadow-[0_24px_70px_rgb(10_20_35_/_25%)]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-[22px] py-5">
          <div>
            <p className="mb-[7px] text-[11px] font-bold uppercase tracking-[0.11em] text-primary">{eyebrow}</p>
            <h2 id="technician-dialog-title" className="text-base font-semibold text-heading">{title}</h2>
          </div>
          <button type="button" aria-label="Close" disabled={submitting} onClick={onClose} className="rounded-lg px-2 py-1 text-muted hover:bg-page">✕</button>
        </header>
        {children}
      </section>
    </div>
  )
}

function AddTechnicianDialog({ onClose, onCreated }: {
  onClose: () => void
  onCreated: (account: TechnicianAccount) => void
}) {
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState<unknown>(null)
  const [submitting, setSubmitting] = useState(false)
  const fieldError = (field: string) => error instanceof TechnicianAccountsError ? error.fields[field]?.[0] : ''
  const hasVisibleFieldError = ['first_name', 'username', 'email', 'password', 'confirm_password'].some((field) => Boolean(fieldError(field)))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setError(null)
    try {
      const created = await createTechnicianAccount({
        ...form,
        username: form.username.trim(),
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
        email: form.email.trim(),
      })
      onCreated(created)
    } catch (failure) {
      setError(failure)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <DialogFrame title="Add Technician" eyebrow="Technician management" onClose={onClose} submitting={submitting}>
      <form onSubmit={(event) => { void submit(event) }} className="flex min-h-0 flex-col overflow-hidden">
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto px-[22px] py-5 sm:grid-cols-2">
          {error instanceof TechnicianAccountsError && !hasVisibleFieldError && (
            <p role="alert" className="sm:col-span-2 rounded-lg border border-danger/20 bg-danger-soft p-3 text-sm text-danger">{error.message}</p>
          )}
          <label className="text-xs font-semibold text-body">
            First name *
            <input className={`${inputClass} mt-1.5`} required maxLength={150} value={form.first_name} onChange={(event) => setForm({ ...form, first_name: event.target.value })} />
            {fieldError('first_name') && <span role="alert" className="mt-1 block text-danger">{fieldError('first_name')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Last name
            <input className={`${inputClass} mt-1.5`} maxLength={150} value={form.last_name} onChange={(event) => setForm({ ...form, last_name: event.target.value })} />
          </label>
          <label className="text-xs font-semibold text-body">
            Username *
            <input className={`${inputClass} mt-1.5`} required maxLength={150} autoComplete="username" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} />
            {fieldError('username') && <span role="alert" className="mt-1 block text-danger">{fieldError('username')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Email address *
            <input className={`${inputClass} mt-1.5`} type="email" required maxLength={254} autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
            {fieldError('email') && <span role="alert" className="mt-1 block text-danger">{fieldError('email')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Password *
            <input className={`${inputClass} mt-1.5`} type="password" required autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
            {fieldError('password') && <span role="alert" className="mt-1 block text-danger">{fieldError('password')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Confirm password *
            <input className={`${inputClass} mt-1.5`} type="password" required autoComplete="new-password" value={form.confirm_password} onChange={(event) => setForm({ ...form, confirm_password: event.target.value })} />
            {fieldError('confirm_password') && <span role="alert" className="mt-1 block text-danger">{fieldError('confirm_password')}</span>}
          </label>
          <p className="sm:col-span-2 text-xs text-muted">New accounts receive the same Technician permissions. Passwords are stored using Django's password hashing.</p>
        </div>
        <footer className="flex justify-end gap-2 border-t border-line px-[22px] py-4">
          <button type="button" disabled={submitting} onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-sm font-semibold text-body">Cancel</button>
          <button type="submit" disabled={submitting} className={buttonClassNames.primary}>{submitting ? 'Creating…' : 'Create Technician'}</button>
        </footer>
      </form>
    </DialogFrame>
  )
}

function EditTechnicianDialog({ account, isCurrentAccount, canDeactivate, onClose, onSaved, onDeactivate }: {
  account: TechnicianAccount
  isCurrentAccount: boolean
  canDeactivate: boolean
  onClose: () => void
  onSaved: (updated: TechnicianAccount) => void
  onDeactivate: () => void
}) {
  const [firstName, setFirstName] = useState(account.first_name)
  const [lastName, setLastName] = useState(account.last_name)
  const [email, setEmail] = useState(account.email)
  const [error, setError] = useState<unknown>(null)
  const [submitting, setSubmitting] = useState(false)
  const fieldError = (field: string) => error instanceof TechnicianAccountsError ? error.fields[field]?.[0] : ''
  const changed = firstName !== account.first_name || lastName !== account.last_name || email !== account.email

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!changed || !firstName.trim()) return
    setSubmitting(true)
    setError(null)
    try {
      const updated = await updateTechnicianAccount(account.id, {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email: email.trim(),
      })
      onSaved(updated)
    } catch (failure) {
      setError(failure)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <DialogFrame title="Edit Technician" eyebrow="Technician management" onClose={onClose} submitting={submitting}>
      <form onSubmit={(event) => { void submit(event) }} className="flex min-h-0 flex-col overflow-hidden">
        <div className="grid grid-cols-1 gap-4 overflow-y-auto px-[22px] py-5 sm:grid-cols-2">
          {error instanceof Error && !(error instanceof TechnicianAccountsError && Object.keys(error.fields).length > 0) && (
            <p role="alert" className="sm:col-span-2 rounded-lg bg-danger-soft p-3 text-sm text-danger">{error.message}</p>
          )}
          <label className="text-xs font-semibold text-body">
            First name *
            <input className={`${inputClass} mt-1.5`} required maxLength={150} value={firstName} onChange={(event) => setFirstName(event.target.value)} />
            {fieldError('first_name') && <span role="alert" className="mt-1 block text-danger">{fieldError('first_name')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Last name
            <input className={`${inputClass} mt-1.5`} maxLength={150} value={lastName} onChange={(event) => setLastName(event.target.value)} />
            {fieldError('last_name') && <span role="alert" className="mt-1 block text-danger">{fieldError('last_name')}</span>}
          </label>
          <label className="text-xs font-semibold text-body sm:col-span-2">
            Email address
            <input className={`${inputClass} mt-1.5`} type="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
            {fieldError('email') && <span role="alert" className="mt-1 block text-danger">{fieldError('email')}</span>}
          </label>
          <label className="text-xs font-semibold text-body">
            Username · Read only
            <input className={`${inputClass} mt-1.5 bg-page text-muted`} value={account.username} readOnly />
          </label>
          <label className="text-xs font-semibold text-body">
            Role · Read only
            <input className={`${inputClass} mt-1.5 bg-page text-muted`} value={account.role_label} readOnly />
          </label>
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-[22px] py-4">
          {account.is_active && !isCurrentAccount && canDeactivate
            ? <button type="button" disabled={submitting} onClick={onDeactivate} className="text-sm font-semibold text-danger hover:underline">Deactivate account</button>
            : <span />}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={submitting} onClick={onClose} className="rounded-lg border border-input px-4 py-2 text-sm font-semibold text-body">Cancel</button>
            <button type="submit" disabled={submitting || !changed || !firstName.trim()} className={buttonClassNames.primary}>{submitting ? 'Saving…' : 'Save Changes'}</button>
          </div>
        </footer>
      </form>
    </DialogFrame>
  )
}

export default function TechnicianAccountsPage() {
  const { user } = useAuth()
  const [accounts, setAccounts] = useState<TechnicianAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all')
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<TechnicianAccount | null>(null)
  const [deactivating, setDeactivating] = useState<number | null>(null)
  const [pendingDeactivation, setPendingDeactivation] = useState<TechnicianAccount | null>(null)
  const [actionError, setActionError] = useState('')

  const loadAccounts = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      setAccounts(await getTechnicianAccounts())
    } catch {
      setLoadError('Could not load technician accounts. Refresh the page and try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    getTechnicianAccounts()
      .then((loadedAccounts) => {
        if (!cancelled) setAccounts(loadedAccounts)
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load technician accounts. Refresh the page and try again.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  const visible = useMemo(() => accounts.filter((account) => {
    const matchesStatus = status === 'all' || (status === 'active' ? account.is_active : !account.is_active)
    const text = `${account.first_name} ${account.last_name} ${account.username} ${account.email}`.toLowerCase()
    return matchesStatus && text.includes(query.trim().toLowerCase())
  }), [accounts, query, status])

  const activeAccountCount = accounts.filter((account) => account.is_active).length
  const canDeactivateAnother = activeAccountCount > 1

  async function deactivate(account: TechnicianAccount): Promise<boolean> {
    setDeactivating(account.id)
    setActionError('')
    setNotice('')
    try {
      const updated = await deactivateTechnicianAccount(account.id)
      setAccounts((current) => current.map((item) => item.id === updated.id ? updated : item))
      setNotice(`${updated.username} was deactivated.`)
      return true
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not deactivate this account.')
      return false
    } finally {
      setDeactivating(null)
    }
  }

  function requestDeactivation(account: TechnicianAccount) {
    setActionError('')
    setEditing(null)
    setPendingDeactivation(account)
  }

  return (
    <section className="mx-auto w-full max-w-[1200px] px-[34px] pt-[34px] pb-[50px] max-[760px]:px-4 max-[760px]:pt-6">
      <PageIntro
        title="Technician Accounts"
        description="Create and deactivate accounts for authorized ECE Shop technicians."
        actions={<button type="button" onClick={() => { setShowCreate(true); setNotice('') }} className={buttonClassNames.primary}>+ Add Technician</button>}
      />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <label className="min-w-[220px] flex-1 text-xs font-medium text-muted">
            Search technicians
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, username, or email…" className={`${inputClass} mt-1.5 max-w-[440px]`} />
          </label>
          <label className="text-xs font-medium text-muted">
            Status
            <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)} className={`${inputClass} mt-1.5 min-w-[150px]`}>
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
        </div>
        {notice && <p role="status" className="mx-5 mt-4 rounded-lg bg-success-soft p-3 text-sm text-success">{notice}</p>}
        {actionError && !pendingDeactivation && <p role="alert" className="mx-5 mt-4 rounded-lg bg-danger-soft p-3 text-sm text-danger">{actionError}</p>}
        {loading ? (
          <p role="status" className="p-6 text-sm text-muted">Loading technician accounts…</p>
        ) : loadError ? (
          <div className="p-6">
            <p role="alert" className="text-sm text-danger">{loadError}</p>
            <button type="button" onClick={() => { void loadAccounts() }} className="mt-3 text-sm font-semibold text-primary underline">Try again</button>
          </div>
        ) : visible.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted">{accounts.length ? 'No technician accounts match your search.' : 'No technician accounts have been created yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-page text-[10px] font-bold tracking-wide text-muted uppercase">
                <tr>{['Name', 'Username', 'Email', 'Role', 'Status', 'Actions'].map((heading) => <th key={heading} className="px-5 py-3">{heading}</th>)}</tr>
              </thead>
              <tbody>
                {visible.map((account) => (
                  <tr key={account.id} className="border-t border-line">
                    <td className="px-5 py-4 font-semibold">
                      <button
                        type="button"
                        onClick={() => { setEditing(account); setActionError('') }}
                        className="text-heading hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                      >
                        {`${account.first_name} ${account.last_name}`.trim()}
                      </button>
                    </td>
                    <td className="px-5 py-4 font-mono text-xs text-body">{account.username}</td>
                    <td className="px-5 py-4 text-body">{account.email}</td>
                    <td className="px-5 py-4 text-body">Technician</td>
                    <td className="px-5 py-4"><Badge tone={account.is_active ? 'success' : 'neutral'}>{account.is_active ? 'Active' : 'Inactive'}</Badge></td>
                    <td className="px-5 py-4">
                      {account.is_active
                        ? user?.id === account.id
                          ? <span className="text-xs text-muted">Current account</span>
                          : <button
                              type="button"
                              disabled={deactivating === account.id || !canDeactivateAnother}
                              title={!canDeactivateAnother ? 'The last active Technician cannot be deactivated.' : 'Deactivate account'}
                              onClick={() => setPendingDeactivation(account)}
                              className="text-xs font-semibold text-danger underline disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {deactivating === account.id ? 'Deactivating…' : 'Deactivate'}
                            </button>
                        : <span className="text-xs text-muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {pendingDeactivation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(9_18_32_/_48%)] p-5">
          <section role="alertdialog" aria-modal="true" aria-labelledby="deactivate-title" className="w-[min(440px,calc(100vw-40px))] rounded-xl border border-line bg-white p-6 shadow-2xl">
            <h2 id="deactivate-title" className="text-base font-semibold text-heading">Deactivate technician account?</h2>
            <p className="mt-2 text-sm text-muted">{pendingDeactivation.first_name} {pendingDeactivation.last_name} will no longer be able to sign in. Historical lending and maintenance records will be preserved.</p>
            {actionError && <p role="alert" className="mt-3 text-sm text-danger">{actionError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" disabled={deactivating !== null} onClick={() => { setPendingDeactivation(null); setActionError('') }} className="rounded-lg border border-input px-4 py-2 text-sm font-semibold text-body">Cancel</button>
              <button
                type="button"
                disabled={deactivating !== null || !canDeactivateAnother || user?.id === pendingDeactivation.id}
                onClick={() => { void deactivate(pendingDeactivation).then((succeeded) => { if (succeeded) setPendingDeactivation(null) }) }}
                className="rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {deactivating === pendingDeactivation.id ? 'Deactivating…' : 'Deactivate account'}
              </button>
            </div>
          </section>
        </div>
      )}

      {showCreate && (
        <AddTechnicianDialog
          onClose={() => setShowCreate(false)}
          onCreated={(account) => {
            setAccounts((current) => [...current, account].sort((a, b) => `${a.first_name} ${a.last_name} ${a.username}`.localeCompare(`${b.first_name} ${b.last_name} ${b.username}`)))
            setShowCreate(false)
            setNotice(`${account.username} was created successfully.`)
          }}
        />
      )}

      {editing && (
        <EditTechnicianDialog
          account={editing}
          isCurrentAccount={user?.id === editing.id}
          canDeactivate={canDeactivateAnother}
          onClose={() => setEditing(null)}
          onDeactivate={() => requestDeactivation(editing)}
          onSaved={(updated) => {
            setAccounts((current) => current.map((item) => item.id === updated.id ? updated : item))
            setEditing(null)
            setNotice(`${updated.username} was updated successfully.`)
          }}
        />
      )}
    </section>
  )
}
