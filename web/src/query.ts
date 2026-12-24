import { shallowRef, watch } from 'vue';
import { type LocationQuery, useRoute, useRouter } from 'vue-router';

/** Page state kept in the address. It stops following once the user leaves, so a closing page does not reload. */
export function useQuery() {
  const route = useRoute();
  const router = useRouter();
  const path = route.path;
  const query = shallowRef(route.query);
  watch(() => route.query, (now) => { if (route.path === path) query.value = now; }, { flush: 'sync' });
  return {
    q: (k: string) => String(query.value[k] ?? ''),
    /** Counts at once, so that a second change right after the first does not bring back the old address. */
    set: (o: Record<string, unknown>) => {
      query.value = Object.fromEntries(Object.entries({ ...query.value, ...o }).filter(([, v]) => v)) as LocationQuery;
      return router.replace({ query: query.value });
    },
  };
}
