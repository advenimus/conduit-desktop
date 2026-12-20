/** The one marker for a required field, shown after its label. */
export function RequiredMark() {
  return (
    <span data-cv-required="" aria-hidden="true" className="ml-1 text-danger">
      *
    </span>
  );
}
