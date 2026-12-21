// Pomade — E-054: "Clear browser data…": everything Pomade's browser remembers of the pages it has shown.
// Open pages stay as they are; a site they are signed in to asks again when they load next.

import type { Session } from 'electron'

import { clearVisited } from './visited-pages'
import { siteAnswers } from './site-permissions'

/** Delete the sign-ins, cookies, site storage and caches of the browser's `session`, the visited pages
 *  and the sites' remembered permissions. Rejects when a part of it failed; the rest is deleted then. */
export async function clearBrowserData(session: Session): Promise<void> {
  const parts = await Promise.allSettled([
    // Before anything that takes time: a page visited meanwhile is a new visit.
    (async () => clearVisited())(),
    (async () => siteAnswers().clear())(),
    // All it can clear but `downloads`, which would end the ones under way.
    session
      .clearData({
        dataTypes: ['backgroundFetch', 'cache', 'cookies', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL']
      })
      .then(() => session.cookies.flushStore()),
    session.clearAuthCache(),
    session.clearCodeCaches({}),
    session.clearHostResolverCache()
  ])
  const failed = parts.find((p) => p.status === 'rejected')
  if (failed) throw failed.reason
}
