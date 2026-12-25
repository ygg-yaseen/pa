/** All of them come in one piece, so that what follows the first is there at once. */
const part = (name) => () => import('./parts.js').then((parts) => parts[name]);

export default {
  icon: 'lucide-calendar-sync',
  places: {
    planner: part('Keeper'),
    'planner/settings': part('Panel'),
    'planner/settings/calendar': part('MoveButton'),
    'planner/side/buttons': part('SyncButton'),
    'planner/side/top': part('StateRow'),
    'planner/side/bottom': part('ConnectRow'),
    'planner/calendar': part('TakeOutButton'),
    'planner/event': part('Refused'),
  },
};
