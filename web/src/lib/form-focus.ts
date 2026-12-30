/**
 * Focus the first field (in `order`) that has an error. Returns true when there was one.
 * Works on the form's named controls, so it needs no refs and no re-render.
 */
export function focusFirstInvalid(form: HTMLFormElement, order: readonly string[], errors: Partial<Record<string, string | undefined>>): boolean {
  const first = order.find((name) => errors[name]);
  if (!first) return false;
  const control = form.elements.namedItem(first);
  if (control instanceof HTMLElement) control.focus();
  return true;
}
