import { Star } from 'lucide-react'

const VALUES = [1, 2, 3, 4, 5]

export const Stars = ({ value }: { value: number }) => (
  <p className="flex gap-0.5">
    <span className="sr-only">{value} of 5 stars</span>
    {VALUES.map((star) => <Star key={star} size={16} aria-hidden className={star <= value ? 'fill-star text-star' : 'text-field'} />)}
  </p>
)

/** Radio buttons that look like stars. The arrow keys work as in every group of them. */
export function StarChoice({ name, value, onChange, error }: { name: string; value: number; onChange: (value: number) => void; error: string | undefined }) {
  return (
    <div
      // Takes the focus when the choice is missing.
      role="radiogroup" tabIndex={-1} aria-labelledby={`${name}-label`} aria-invalid={Boolean(error)} aria-describedby={error && `${name}-error`} className="w-fit rounded-md"
    >
      <p id={`${name}-label`} className="mb-1 text-sm font-medium">Stars</p>
      <div className="flex items-center">
        {VALUES.map((star) => (
          <label key={star} className="group flex size-10 items-center justify-center rounded-md has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent pointer-coarse:size-11">
            <input type="radio" name={name} value={star} checked={value === star} onChange={() => onChange(star)} className="sr-only" />
            <span className="sr-only">{star === 1 ? '1 star' : `${star} stars`}</span>
            <Star size={24} aria-hidden className={star <= value ? 'fill-star text-star' : 'text-field group-hover:text-star'} />
          </label>
        ))}
        {value > 0 && <span aria-hidden className="ml-2 text-sm text-muted">{value} of 5</span>}
      </div>
      {error && <p id={`${name}-error`} className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  )
}
