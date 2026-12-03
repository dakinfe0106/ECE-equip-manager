import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import {
  AnnualBorrowerImportRequestError,
  getAnnualBorrowerEnrollmentLabel,
  importAnnualBorrowerRoster,
  type AnnualBorrowerImportResult,
} from '../../borrowers/api'
import { buttonClassNames } from '../../../components/ui/buttonStyles'

function asMessages(value: string | string[] | undefined): string[] {
  if (!value) return []
  return Array.isArray(value) ? value : [value]
}

function borrowerLoansLink(unbId: string): string {
  const query = new URLSearchParams({ borrower_unb_id: unbId })
  return `/loans?${query.toString()}`
}

export default function AnnualBorrowerRosterImport() {
  const [file, setFile] = useState<File | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [result, setResult] = useState<AnnualBorrowerImportResult | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const [fileErrors, setFileErrors] = useState<string[]>([])
  const [rowErrors, setRowErrors] = useState<
    { line: number; errors: string[] }[]
  >([])
  const [requestError, setRequestError] = useState('')

  const submitImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!file) {
      setFileErrors(['Select a .txt or .csv file.'])
      return
    }

    setIsSubmitting(true)
    setResult(null)
    setShowDetails(false)
    setFileErrors([])
    setRowErrors([])
    setRequestError('')
    try {
      setResult(await importAnnualBorrowerRoster(file))
    } catch (error: unknown) {
      if (error instanceof AnnualBorrowerImportRequestError) {
        setFileErrors(asMessages(error.errors.file))
        setRowErrors(error.errors.rows ?? [])
        if (!error.errors.file?.length && !error.errors.rows?.length) {
          setRequestError(`The import failed (error ${error.status}).`)
        }
      } else {
        setRequestError('Could not reach the server to import the borrower list.')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  const hasValidationErrors = fileErrors.length > 0 || rowErrors.length > 0

  return (
    <article
      aria-labelledby="annual-borrower-list-title"
      className="rounded-[9px] border border-line p-4"
    >
      <div>
        <h2
          id="annual-borrower-list-title"
          className="m-0 text-[13px] font-semibold text-body"
        >
          Annual borrower authorization list
        </h2>
        <p className="mt-1 mb-0 text-[11px] text-subtle">
          Import the current annual borrower authorization list.
        </p>
      </div>

      <form className="mt-4 space-y-4" onSubmit={submitImport}>
        <div>
          <label
            htmlFor="annual-borrower-file"
            className="mb-1.5 block text-[11px] font-semibold text-body"
          >
            Annual borrower list file
          </label>
          <input
            id="annual-borrower-file"
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            onChange={(event) => {
              setFile(event.currentTarget.files?.[0] ?? null)
              setResult(null)
              setShowDetails(false)
              setFileErrors([])
              setRowErrors([])
              setRequestError('')
            }}
            className="block w-full text-[11px] text-body file:mr-3 file:rounded-md file:border file:border-line file:bg-page file:px-3 file:py-2 file:text-[11px]"
          />
          <p className="mt-2 mb-0 text-[11px] text-muted">
            CSV or TXT · <code>ID,Username,Year</code>
          </p>
        </div>
        <p className="m-0 text-[11px] text-muted">
          The current list changes only after successful validation.
        </p>
        <button
          type="submit"
          disabled={!file || isSubmitting}
          className={buttonClassNames.primary}
        >
          {isSubmitting ? 'Importing…' : 'Import Borrowers'}
        </button>
      </form>

      {(hasValidationErrors || requestError) && (
        <div
          className="mt-4 rounded-lg border border-danger/20 bg-danger-soft p-3 text-[11px] text-danger"
          role="alert"
        >
          {requestError && <p className="m-0">{requestError}</p>}
          {fileErrors.map((message) => <p key={message} className="m-0">{message}</p>)}
          {rowErrors.length > 0 && (
            <ul className="mt-2 mb-0 list-inside list-disc">
              {rowErrors.map((row) => (
                <li key={row.line}>
                  Line {row.line}: {row.errors.join(' ')}
                </li>
              ))}
            </ul>
          )}
          {hasValidationErrors && (
            <p className="mt-2 mb-0 font-semibold">
              No changes were applied. Correct the file and upload it again.
            </p>
          )}
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/20 bg-success-soft px-3 py-2 text-[11px] text-success">
            <p
              className="m-0 font-semibold"
              role="status"
              aria-label="Annual borrower list imported"
              aria-live="polite"
            >
              Annual borrower list for {result.year} imported successfully.
            </p>
            <Link to="/borrowers" className={buttonClassNames.secondary}>
              View Borrowers
            </Link>
          </div>

          <section
            aria-label="Reconciliation summary"
            className="grid grid-cols-4 gap-2 max-[760px]:grid-cols-2 max-[520px]:grid-cols-1"
          >
            {[
              ['New Borrowers Added', result.created_count],
              ['Existing Borrowers Matched', result.existing_count],
              ['Total Authorized', result.authorized_count],
              ['Authorizations Removed', result.deauthorized_count],
            ].map(([label, count]) => (
              <div
                key={label}
                className="min-w-0 rounded-[11px] border border-line bg-white p-3"
              >
                <p className="m-0 text-[11px] font-semibold text-muted">{label}</p>
                <strong className="mt-1 block text-[24px] leading-[1.05] text-heading">
                  {count}
                </strong>
              </div>
            ))}
          </section>

          {result.borrowers_with_outstanding_loans.length > 0 && (
            <aside
              aria-label="Outstanding loan warning"
              className="rounded-lg border border-warning/20 bg-warning-soft px-3 py-2 text-[11px] text-warning"
              role="status"
            >
              <p className="m-0 font-semibold">
                {result.borrowers_with_outstanding_loans.length} deauthorized{' '}
                {result.borrowers_with_outstanding_loans.length === 1
                  ? 'borrower has'
                  : 'borrowers have'}{' '}
                outstanding loans.
              </p>
              <ul className="mt-1 mb-0 space-y-1">
                {result.borrowers_with_outstanding_loans.map((borrower) => (
                  <li
                    key={borrower.unb_id}
                    className="flex flex-wrap items-baseline gap-x-1"
                  >
                    <span className="font-semibold">{borrower.display_name}</span>
                    <span className="font-mono">({borrower.unb_id})</span>
                    <span>
                      · {borrower.active_loans_count}{' '}
                      {borrower.active_loans_count === 1 ? 'open loan' : 'open loans'}
                    </span>
                    <Link
                      to={borrowerLoansLink(borrower.unb_id)}
                      className="font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                    >
                      View Lending records
                    </Link>
                  </li>
                ))}
              </ul>
            </aside>
          )}

          <button
            type="button"
            aria-expanded={showDetails}
            aria-controls="annual-reconciliation-details"
            onClick={() => setShowDetails((visible) => !visible)}
            className={buttonClassNames.secondary}
          >
            View Reconciliation Details
          </button>

          {showDetails && (
            <section
              id="annual-reconciliation-details"
              aria-label="Reconciliation details"
              role="region"
              className="space-y-3 rounded-lg border border-line bg-page p-3 text-[11px] text-body"
            >
              <div>
                <h3 className="m-0 font-semibold text-heading">
                  Newly enrolled or newly authorized
                </h3>
                {result.newly_enrolled_borrowers.length > 0 ? (
                  <ul className="mt-1 mb-0 space-y-1 pl-5">
                    {result.newly_enrolled_borrowers.map((borrower) => (
                      <li key={borrower.unb_id}>
                        <span className="font-semibold">{borrower.display_name}</span>
                        {' · UNB ID '}
                        <span className="font-mono">{borrower.unb_id}</span>
                        {' · '}
                        {getAnnualBorrowerEnrollmentLabel(borrower)}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mb-0 mt-1 text-muted">
                    No borrowers were newly enrolled or newly authorized.
                  </p>
                )}
              </div>

              <div>
                <h3 className="m-0 font-semibold text-heading">
                  Authorization deactivated
                </h3>
                {result.deauthorized_borrowers.length > 0 ? (
                  <ul className="mt-1 mb-0 space-y-1 pl-5">
                    {result.deauthorized_borrowers.map((borrower) => (
                      <li key={borrower.unb_id}>
                        <span className="font-semibold">{borrower.display_name}</span>
                        {' · UNB ID '}
                        <span className="font-mono">{borrower.unb_id}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mb-0 mt-1 text-muted">
                    No borrowers had authorization deactivated.
                  </p>
                )}
              </div>

              <div>
                <h3 className="m-0 font-semibold text-heading">
                  Deauthorized borrowers with outstanding loans
                </h3>
                {result.borrowers_with_outstanding_loans.length > 0 ? (
                  <ul className="mt-1 mb-0 space-y-1 pl-5">
                    {result.borrowers_with_outstanding_loans.map((borrower) => (
                      <li key={borrower.unb_id}>
                        <span className="font-semibold">{borrower.display_name}</span>
                        {' · UNB ID '}
                        <span className="font-mono">{borrower.unb_id}</span>
                        {' · '}
                        {borrower.active_loans_count}
                        {' open '}
                        {borrower.active_loans_count === 1 ? 'loan' : 'loans'}
                        {' · '}
                        <Link
                          to={borrowerLoansLink(borrower.unb_id)}
                          className="font-semibold text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2"
                        >
                          View Lending records
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mb-0 mt-1 text-muted">
                    No deauthorized borrowers have outstanding loans.
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </article>
  )
}
