/**
 * Focus the first field (in `order`) that has an error. Returns true when there was one.
 * Works on the form's named controls, so it needs no refs and no re-render. When several controls
 * share a name (a select and the hidden input mirroring it), the first visible one gets focus.
 */
export function focusFirstInvalid(form: HTMLFormElement, order: readonly string[], errors: Partial<Record<string, string | undefined>>): boolean {
  const first = order.find((name) => errors[name]);
  if (!first) return false;
  const control = form.elements.namedItem(first);
  const candidates = control instanceof RadioNodeList ? Array.from(control) : [control];
  const target = candidates.find((el) => el instanceof HTMLElement && !(el instanceof HTMLInputElement && el.type === "hidden"));
  if (target instanceof HTMLElement) target.focus();
  return true;
}
