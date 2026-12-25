/*
 * The screens of every module, found by its web/index.js. That file gives, as it needs:
 *
 *   logo         its picture in the App Store, a square with round corners
 *   icon         for places where a picture would be too much, by its name in Lucide
 *   menu         its pages in the menu: { label, icon, route, mobile, exact }. `mobile`: also in the bar at the bottom of a phone.
 *                `exact`: marked on that very page only, not on the ones below it
 *   layout       what stands around its pages
 *   pages        its pages, as Vue Router takes them, below /<id>
 *   background   shows nothing, and runs on every page of PA while the app is on
 *   places       what it adds to the screens of other apps, by the name of the place. See components/Place.vue
 *
 * Whatever is a component is given as () => import('./It.vue'), and so only loaded when it is needed.
 */
import { defineAsyncComponent } from 'vue';

const files = import.meta.glob('../../modules/*/web/index.js', { eager: true, import: 'default' });
const later = (load) => defineAsyncComponent(load);

/** By id, which is the name of the module's folder with dashes, as on the server. */
export const screens = Object.fromEntries(Object.entries(files).map(([file, given]) => {
  const id = file.split('/').at(-3).replaceAll('_', '-');
  return [id, {
    logo: given.logo,
    icon: given.icon ?? 'lucide-box',
    menu: given.menu ?? [],
    route: given.pages && { path: `/${id}`, meta: { app: id }, component: given.layout, children: given.pages },
    background: given.background && later(given.background),
    places: Object.fromEntries(Object.entries(given.places ?? {}).map(([place, load]) => [place, later(load)])),
  }];
}));
export const isActive = (page, path) => (page.exact ? path === page.route : path === page.route || path.startsWith(`${page.route}/`));
