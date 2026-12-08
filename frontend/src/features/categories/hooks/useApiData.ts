import { useEffect, useState } from 'react'

interface Result<T> {
  load: (signal: AbortSignal) => Promise<T>
  reloadKey: unknown
  data?: T
  error?: unknown
}

// Runs `load` when the component mounts and whenever `load` or `reloadKey` changes.
// Wrap `load` in useCallback and list its data dependencies. A request still running
// is cancelled when either key changes or the component unmounts.
// While a request is in flight `loading` is true; `error` holds the failure, if any.
export function useApiData<T>(
  load: (signal: AbortSignal) => Promise<T>,
  reloadKey?: unknown,
) {
  const [result, setResult] = useState<Result<T> | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then(
      (data) => setResult({ load, reloadKey, data }),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ load, reloadKey, error })
        }
      },
    )
    return () => controller.abort()
  }, [load, reloadKey])

  // A result only counts if it belongs to the current request.
  const current =
    result?.load === load && Object.is(result.reloadKey, reloadKey)
      ? result
      : null
  return { loading: current === null, data: current?.data, error: current?.error }
}
