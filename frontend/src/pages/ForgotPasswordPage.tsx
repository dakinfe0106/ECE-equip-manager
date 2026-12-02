import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import { AuthError, requestPasswordReset } from '../features/auth/api'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await requestPasswordReset(email)
      setSubmitted(true)
    } catch (failure) {
      setError(failure instanceof AuthError ? failure.message : 'Could not send the request. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-page p-6">
      <section className="w-full max-w-[440px] rounded-xl border border-line bg-white p-7 shadow-sm" aria-labelledby="reset-request-title">
        <p className="text-xs font-semibold text-primary">ECE Equipment Manager</p>
        <h1 id="reset-request-title" className="mt-3 text-2xl font-bold text-heading">Forgot password?</h1>
        {submitted ? (
          <div className="mt-4 grid gap-4">
            <p role="status" className="text-sm text-body">If an active technician account uses that email, a reset link has been sent.</p>
            <Link to="/login" className="font-semibold text-primary underline">Return to sign in</Link>
          </div>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted">Enter the email address on your technician account. We’ll send a one-time reset link if it matches.</p>
            <form onSubmit={(event) => { void submit(event) }} className="mt-5 grid gap-4">
              <label className="text-sm font-medium text-body">Email address
                <input className="mt-1.5 w-full rounded-lg border border-input px-3 py-2.5 text-sm text-body focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary-soft" autoComplete="email" type="email" required maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
              <button className="min-h-10 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-60" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
              <Link to="/login" className="text-center text-sm text-primary underline">Return to sign in</Link>
            </form>
          </>
        )}
      </section>
    </main>
  )
}
