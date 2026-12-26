import { CloudOff } from 'lucide-react'
import { useEffect } from 'react'
import { useRouteError } from 'react-router'
import { ApiError } from '../api/client.ts'
import { Button } from '../ui/controls.tsx'
import { Empty } from '../ui/page.tsx'

/** Without the header and the footer, when not even they can be shown. */
export const ErrorPageAlone = () => <main><ErrorPage /></main>

/** A page that broke, or a shop that cannot be reached. It must not need the settings of the shop: they may be what is missing. */
export function ErrorPage() {
  const error = useRouteError()
  useEffect(() => {
    if (!(error instanceof ApiError)) console.error(error)
  }, [error])
  return (
    <>
      <title>Something went wrong</title>
      <Empty icon={CloudOff} tone="red" heading="h1" title="Something went wrong" text={error instanceof ApiError ? error.message : 'This page could not be shown. Your cart is safe.'}>
        {/* After an update of the shop, the old files of a page are gone. Loading again gets the new ones. */}
        <Button look="primary" onClick={() => window.location.reload()}>Load the page again</Button>
      </Empty>
    </>
  )
}
