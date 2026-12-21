// Pomade — E-054: the one confirmation of "Clear browser data…", in the browser bar's ⋯ menu and in
// Settings > General > Browser.

import { ConfirmDialog } from '../../components/ConfirmDialog'
import { useToast } from '../../hooks/useToast'
import { cleanIpcError } from '../../lib/ipc-errors'

export function ClearBrowserData({ onClose }: { onClose: () => void }): React.JSX.Element {
  const toast = useToast()
  const clear = (): void => {
    window.pomade.browser.clearData().then(
      () => toast('Browser data cleared'),
      (err: unknown) => toast(`Could not clear all browser data: ${cleanIpcError(err)}`, 'error')
    )
  }
  return (
    <ConfirmDialog
      title="Clear browser data?"
      message="You will be signed out of every website in Pomade’s browser, in all projects. Cookies, the data sites keep, visited pages and site permissions are deleted. Open tabs stay open. This can’t be undone."
      confirmLabel="Clear data"
      takesFocus
      onConfirm={clear}
      onClose={onClose}
    />
  )
}
