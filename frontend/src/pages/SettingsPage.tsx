import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import PageIntro from '../components/ui/PageIntro'
import { useAuth } from '../features/auth/useAuth'
import {
  changeTechnicianPassword,
  getTechnicianProfile,
  SettingsRequestError,
  updateTechnicianProfile,
} from '../features/settings/api'
import type { ProfileUpdate, TechnicianProfile } from '../features/settings/api'

const emptyProfile: ProfileUpdate = { first_name: '', last_name: '', email: '' }
const emptyPassword = { current_password: '', new_password: '', confirm_password: '' }
const inputClass = 'mt-1.5 w-full rounded-lg border border-input bg-white px-3 py-2.5 text-sm text-body focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary-soft'
const buttonClass = 'min-h-10 cursor-pointer rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait disabled:opacity-60'

function fieldError(error: unknown, name: string): string {
  return error instanceof SettingsRequestError ? error.fields[name]?.[0] ?? '' : ''
}

export default function SettingsPage() {
  const { refresh } = useAuth()
  const [profile, setProfile] = useState<TechnicianProfile | null>(null)
  const [draft, setDraft] = useState<ProfileUpdate>(emptyProfile)
  const [pageError, setPageError] = useState('')
  const [profileError, setProfileError] = useState<unknown>(null)
  const [passwordError, setPasswordError] = useState<unknown>(null)
  const [profileNotice, setProfileNotice] = useState('')
  const [passwordNotice, setPasswordNotice] = useState('')
  const [password, setPassword] = useState(emptyPassword)
  const [loading, setLoading] = useState(true)
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)

  useEffect(() => {
    let active = true
    void getTechnicianProfile().then((loaded) => {
      if (!active) return
      setProfile(loaded)
      setDraft({ first_name: loaded.first_name, last_name: loaded.last_name, email: loaded.email })
    }).catch(() => {
      if (active) setPageError('Could not load your account settings. Try refreshing the page.')
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [])

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavingProfile(true)
    setProfileError(null)
    setProfileNotice('')
    try {
      const updated = await updateTechnicianProfile(draft)
      setProfile(updated)
      setDraft({ first_name: updated.first_name, last_name: updated.last_name, email: updated.email })
      setProfileNotice('Your profile was saved.')
      await refresh()
    } catch (failure) {
      setProfileError(failure)
    } finally {
      setSavingProfile(false)
    }
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavingPassword(true)
    setPasswordError(null)
    setPasswordNotice('')
    try {
      await changeTechnicianPassword(password)
      setPassword(emptyPassword)
      setPasswordNotice('Your password was changed.')
    } catch (failure) {
      setPasswordError(failure)
    } finally {
      setSavingPassword(false)
    }
  }

  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-[1100px] px-[34px] pt-[34px] pb-[50px] max-[760px]:px-4 max-[760px]:pt-6">
      <PageIntro title="Settings" description="Manage your technician profile and sign-in security." />
      {loading ? <p role="status" className="text-sm text-muted">Loading your settings…</p> : pageError ? (
        <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft p-4 text-sm text-danger">{pageError}</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <section aria-labelledby="profile-heading" className="rounded-xl border border-line bg-white p-5 shadow-sm">
            <h2 id="profile-heading" className="text-base font-semibold text-heading">My profile</h2>
            <p className="mt-1 text-sm text-muted">Your username and role are managed by the system.</p>
            <form onSubmit={(event) => { void saveProfile(event) }} className="mt-5 grid gap-4">
              <label className="text-sm font-medium text-body">Username
                <input className={inputClass} value={profile?.username ?? ''} readOnly aria-readonly="true" />
              </label>
              <label className="text-sm font-medium text-body">First name
                <input className={inputClass} autoComplete="given-name" required maxLength={150} value={draft.first_name} onChange={(event) => { setDraft({ ...draft, first_name: event.target.value }); setProfileError(null) }} />
                {fieldError(profileError, 'first_name') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(profileError, 'first_name')}</span>}
              </label>
              <label className="text-sm font-medium text-body">Last name
                <input className={inputClass} autoComplete="family-name" maxLength={150} value={draft.last_name} onChange={(event) => { setDraft({ ...draft, last_name: event.target.value }); setProfileError(null) }} />
                {fieldError(profileError, 'last_name') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(profileError, 'last_name')}</span>}
              </label>
              <label className="text-sm font-medium text-body">Email address
                <input className={inputClass} type="email" autoComplete="email" maxLength={254} value={draft.email} onChange={(event) => { setDraft({ ...draft, email: event.target.value }); setProfileError(null) }} />
                <span className="mt-1 block text-xs font-normal text-muted">Used only for password reset links.</span>
                {fieldError(profileError, 'email') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(profileError, 'email')}</span>}
              </label>
              {Boolean(profileError) && !(profileError instanceof SettingsRequestError && Object.keys(profileError.fields).length) && <p role="alert" className="text-sm text-danger">{profileError instanceof Error ? profileError.message : 'Could not save your profile.'}</p>}
              {profileNotice && <p role="status" className="text-sm text-success">{profileNotice}</p>}
              <button type="submit" className={buttonClass} disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'}</button>
            </form>
          </section>

          <section aria-labelledby="password-heading" className="rounded-xl border border-line bg-white p-5 shadow-sm">
            <h2 id="password-heading" className="text-base font-semibold text-heading">Change password</h2>
            <p className="mt-1 text-sm text-muted">Use your current password to choose a new one.</p>
            <form onSubmit={(event) => { void savePassword(event) }} className="mt-5 grid gap-4">
              <label className="text-sm font-medium text-body">Current password
                <input className={inputClass} type="password" autoComplete="current-password" required value={password.current_password} onChange={(event) => { setPassword({ ...password, current_password: event.target.value }); setPasswordError(null) }} />
                {fieldError(passwordError, 'current_password') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(passwordError, 'current_password')}</span>}
              </label>
              <label className="text-sm font-medium text-body">New password
                <input className={inputClass} type="password" autoComplete="new-password" required value={password.new_password} onChange={(event) => { setPassword({ ...password, new_password: event.target.value }); setPasswordError(null) }} />
                {fieldError(passwordError, 'new_password') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(passwordError, 'new_password')}</span>}
              </label>
              <label className="text-sm font-medium text-body">Confirm new password
                <input className={inputClass} type="password" autoComplete="new-password" required value={password.confirm_password} onChange={(event) => { setPassword({ ...password, confirm_password: event.target.value }); setPasswordError(null) }} />
                {fieldError(passwordError, 'confirm_password') && <span role="alert" className="mt-1 block text-xs text-danger">{fieldError(passwordError, 'confirm_password')}</span>}
              </label>
              {Boolean(passwordError) && !(passwordError instanceof SettingsRequestError && Object.keys(passwordError.fields).length) && <p role="alert" className="text-sm text-danger">{passwordError instanceof Error ? passwordError.message : 'Could not change your password.'}</p>}
              {passwordNotice && <p role="status" className="text-sm text-success">{passwordNotice}</p>}
              <button type="submit" className={buttonClass} disabled={savingPassword}>{savingPassword ? 'Changing…' : 'Change password'}</button>
            </form>
          </section>

          <section aria-labelledby="sessions-heading" className="rounded-xl border border-line bg-white p-5 shadow-sm lg:col-span-2">
            <h2 id="sessions-heading" className="text-base font-semibold text-heading">Session security</h2>
            <p className="mt-1 text-sm text-muted">For your protection, sign-in sessions expire after 30 minutes of inactivity. Five failed sign-in attempts within 15 minutes trigger a 15-minute cooldown.</p>
            <p className="mt-3 text-sm text-body">Need to reset a forgotten password? <Link to="/forgot-password" className="font-semibold text-primary underline">Request a reset link by email</Link>.</p>
          </section>

          <section aria-labelledby="accounts-heading" className="rounded-xl border border-line bg-white p-5 shadow-sm lg:col-span-2">
            <h2 id="accounts-heading" className="text-base font-semibold text-heading">Technician accounts</h2>
            <p className="mt-1 text-sm text-muted">Technicians share the same access to account management.</p>
            <Link to="/users" className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-input px-4 py-2 text-sm font-semibold text-body hover:bg-page focus-visible:outline-2 focus-visible:outline-primary">Open technician accounts</Link>
          </section>
        </div>
      )}
    </section>
  )
}
