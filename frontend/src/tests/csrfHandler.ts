import { http, HttpResponse } from 'msw'
import { apiBaseUrl } from '../api'

export const TEST_CSRF_TOKEN = 'test-csrf-token'

// Writes fetch their CSRF token from the API instead of reading the cookie,
// because a frontend on another domain cannot read the API's cookies.
export const csrfHandler = http.get(`${apiBaseUrl}/auth/csrf/`, () =>
  HttpResponse.json({ csrfToken: TEST_CSRF_TOKEN }),
)
