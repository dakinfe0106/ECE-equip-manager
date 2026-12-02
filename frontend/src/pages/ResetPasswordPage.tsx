import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AuthError, confirmPasswordReset } from '../features/auth/api'

export default function ResetPasswordPage() {
  const [params] = useSearchParams()
  const uid = params.get('uid') ?? ''
  const token = params.get('token') ?? ''
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await confirmPasswordReset({ uid, token, new_password: newPassword, confirm_password: confirmPassword })
      setNewPassword('')
      setConfirmPassword('')
      setComplete(true)
    } catch (failure) {
      setError(failure instanceof AuthError ? failure.message : 'Could not reset the password. Request a new link and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-page p-6">
      <section className="w-full max-w-[440px] rounded-xl border border-line bg-white p-7 shadow-sm" aria-labelledby="reset-password-title">
        <p className="text-xs font-semibold text-primary">ECE Equipment Manager</p>
        <h1 id="reset-password-title" className="mt-3 text-2xl font-bold text-heading">Reset password</h1>
        {complete ? (
          <div className="mt-4 grid gap-4">
            <p role="status" className="text-sm text-body">Your password was reset. Sign in with your new password.</p>
            <Link to="/login" className="font-semibold text-primary underline">Go to sign in</Link>
          </div>
        ) : !uid || !token ? (
          <div className="mt-4 grid gap-4">
            <p role="alert" className="text-sm text-danger">This reset link is invalid or expired.</p>
            <Link to="/forgot-password" className="font-semibold text-primary underline">Request a new link</Link>
          </div>
        ) : (
          <form onSubmit={(event) => { void submit(event) }} className="mt-5 grid gap-4">
            <label className="text-sm font-medium text-body">New password
              <input className="mt-1.5 w-full rounded-lg border border-input px-3 py-2.5 text-sm text-body focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary-soft" type="password" autoComplete="new-password" required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
            </label>
            <label className="text-sm font-medium text-body">Confirm new password
              <input className="mt-1.5 w-full rounded-lg border border-input px-3 py-2.5 text-sm text-body focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary-soft" type="password" autoComplete="new-password" required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            </label>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <button className="min-h-10 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60" type="submit" disabled={busy}>{busy ? 'Resetting…' : 'Reset password'}</button>
          </form>
        )}
      </section>
    </main>
  )
}
