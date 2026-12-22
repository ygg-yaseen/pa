/** `v-focus` on a form puts the cursor in its first empty field as it appears. */
export const vFocus = { mounted: (el: HTMLElement) => [...el.querySelectorAll('input')].find((i) => !i.value)?.focus() };
