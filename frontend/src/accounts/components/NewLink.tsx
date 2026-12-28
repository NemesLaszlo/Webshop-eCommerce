import { ButtonLink } from '../../ui/controls.tsx'

/** For a link that does not work. */
export const NewLink = ({ text }: { text: string }) => (
  <div className="space-y-4 text-sm">
    <p>{text}</p>
    <ButtonLink to="/forgot-password" look="primary" className="w-full">Ask for a new link</ButtonLink>
  </div>
)
