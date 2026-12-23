import { useEffect, useState } from 'react'

export async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as { message?: string } | undefined
    throw new Error(error?.message ?? `Request failed with HTTP ${response.status}.`)
  }
  return response.json()
}

export function useLiveDocument<T extends { active: boolean }>(endpoint: string | undefined) {
  const [document, setDocument] = useState<T>()
  const [error, setError] = useState('')

  useEffect(() => {
    if (endpoint === undefined) return
    const url = endpoint
    const controller = new AbortController()
    let timer: number | undefined
    let active = false
    async function refresh() {
      try {
        const result = await requestJson<T>(url, { signal: controller.signal })
        if (controller.signal.aborted) return
        active = result.active
        setDocument(result)
        setError('')
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not open the result.')
      } finally {
        if (!controller.signal.aborted && active) timer = window.setTimeout(refresh, 1000)
      }
    }
    void refresh()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [endpoint])

  return { document, setDocument, error }
}
