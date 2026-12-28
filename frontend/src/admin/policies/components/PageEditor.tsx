import { useQueryClient } from '@tanstack/react-query'
import { api, publishPolicyDTO, type AdminPolicyDTO } from '@webshop/shared'
import { FlaskConical, TriangleAlert } from 'lucide-react'
import { useDeferredValue, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { call, hasCode } from '../../../api/client.ts'
import { keepAnswer, read, usePolicyVersions, useRefresh } from '../../../api/queries.ts'
import { useForm } from '../../../hooks/useForm.ts'
import { formatDate } from '../../../lib/format.ts'
import { Button, ErrorNote, Notice, TextLink } from '../../../ui/controls.tsx'
import { TextArea } from '../../../ui/fields.tsx'
import { PolicyText } from '../../../ui/PolicyText.tsx'
import { CARD } from '../../../ui/styles.ts'
import { LeaveGuard } from '../../components/LeaveGuard.tsx'
import { PolicyMarks } from './PolicyMarks.tsx'
import { PublishDialog } from './PublishDialog.tsx'

const VIEWS = ['Write', 'Preview'] as const
const schema = publishPolicyDTO.pick({ text: true })

/** `current` is the newest version that is known. It can be newer than the one that the text started from. */
export function PageEditor({ current }: { current: AdminPolicyDTO }) {
  const { slug } = current
  const client = useQueryClient()
  const refresh = useRefresh()
  const isPublic = usePolicyVersions()[slug] !== undefined
  const [started, setStarted] = useState(current)
  const [isAsking, setAsking] = useState(false)
  const [message, setMessage] = useState('')
  /** On a phone there is room for one of them. */
  const [view, setView] = useState<(typeof VIEWS)[number]>('Write')
  const field = useRef<HTMLTextAreaElement>(null)
  const previewId = useId()

  const form = useForm(schema, { text: current.text }, async () => {
    if (isDirty) setAsking(true)
    else setMessage('There is nothing new to publish.')
  })
  const { text } = form.values
  const shownText = useDeferredValue(text)
  const isDirty = text.trim() !== started.text
  const isOutdated = current.version > started.version

  const start = (page: AdminPolicyDTO) => {
    setStarted(page)
    form.set({ text: page.text })
  }
  /** Closes the dialog, or takes the notice away, and goes back to the text. */
  const backToText = (change: () => void) => {
    flushSync(() => {
      change()
      setView('Write')
    })
    field.current?.focus()
  }
  const publish = async () => {
    const { queryKey } = read(api.admin.page, { params: { slug } })
    try {
      const page = await call(api.admin.publishPage, { params: { slug }, body: { text, baseVersion: started.version } })
      // First, or the new version would look like one of somebody else.
      start(page)
      await keepAnswer(client, queryKey, page)
      setAsking(false)
      setMessage(page.text ? `Version ${page.version} is published.` : 'The page is empty now, and customers cannot open it.')
      void refresh(api.admin.pages, api.admin.overview, api.pages.list, api.pages.get)
    } catch (error) {
      if (!hasCode(error, 'page.changed_meanwhile')) throw error
      await refresh(api.admin.page)
      // Without the newer version there is nothing to show behind the dialog, so the dialog says it.
      if ((client.getQueryData(queryKey)?.version ?? 0) <= started.version) throw error
      backToText(() => setAsking(false))
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        // The error stands next to the text, which also gets the focus, so it has to be in view.
        if (!schema.safeParse(form.values).success) setView('Write')
        form.submit(event)
      }}
    >
      <div role="group" aria-label="View" className="mb-4 inline-flex gap-1 rounded-lg bg-sunken p-1 lg:hidden">
        {VIEWS.map((name) => (
          <button
            key={name} type="button" aria-pressed={view === name} onClick={() => setView(name)}
            className="min-h-9 rounded-md px-4 text-sm font-medium text-muted transition-colors hover:text-ink aria-pressed:bg-surface aria-pressed:text-ink aria-pressed:underline aria-pressed:decoration-accent aria-pressed:decoration-2 aria-pressed:underline-offset-6 pointer-coarse:min-h-11"
          >
            {name}
          </button>
        ))}
      </div>
      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
        <div className={`min-w-0 ${view === 'Write' ? '' : 'max-lg:hidden'}`}>
          <TextArea {...form.field('text')} label="Text" rows={24} fieldRef={field} />
        </div>
        <section aria-labelledby={previewId} className={`flex min-w-0 flex-col ${view === 'Preview' ? '' : 'max-lg:hidden'}`}>
          <h2 id={previewId} className="mb-1.5 text-sm font-medium max-lg:sr-only">Preview</h2>
          {/* On a wide screen it is as tall as the field and scrolls by itself, so the keyboard has to reach it. */}
          <div tabIndex={0} role="group" aria-labelledby={previewId} className={`${CARD} min-h-40 p-4 sm:p-6 lg:min-h-0 lg:flex-[1_1_0] lg:overflow-y-auto`}>
            {/* Trimmed, as it is saved: with spaces before it, a heading in the first line would not be one. */}
            {shownText.trim() ? <PolicyText text={shownText.trim()} /> : <p className="text-sm text-muted">Without a text, customers cannot open this page, and no link leads to it.</p>}
          </div>
        </section>
      </div>
      <PolicyMarks />
      <div className="mt-5 space-y-4">
        {started.isDemo && <Notice look={{ tone: 'blue', icon: FlaskConical }}>This is a demo text. Customers cannot read it while the shop is online.</Notice>}
        {isOutdated
          ? (
            <Notice role="alert" look={{ tone: 'amber', icon: TriangleAlert }}>
              <p className="font-semibold">Somebody else published this page</p>
              <p className="mt-1">
                {current.publishedBy} published version {current.version}.{' '}
                {isDirty ? 'Your text is still here, but it cannot replace the newer one. Copy what you need, then load the new version.' : 'Load it before you change something.'}
              </p>
              <Button className="mt-3" onClick={() => backToText(() => start(current))}>{isDirty ? 'Drop my text and load the new version' : 'Load the new version'}</Button>
            </Notice>
          )
          : <ErrorNote>{form.error}</ErrorNote>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" look="primary" disabled={isOutdated} isBusy={form.isBusy}>Publish</Button>
          {isPublic && <TextLink to={`/${slug}`} className="text-sm">See it in the shop</TextLink>}
          <p role="status" className="text-sm text-muted">{!isDirty && message}</p>
        </div>
        {started.publishedAt && <p className="text-sm text-muted [overflow-wrap:anywhere]">Version {started.version}, published on {formatDate(started.publishedAt)} by {started.publishedBy}.</p>}
      </div>
      {isAsking && <PublishDialog slug={slug} isEmpty={text.trim() === ''} hadText={started.text !== ''} onConfirm={publish} onClose={() => setAsking(false)} />}
      <LeaveGuard isDirty={isDirty} />
    </form>
  )
}
