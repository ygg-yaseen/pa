/** Where people meet by video, and how the links into a call look there. Any other link may lead to a shop, a map or a help page. */
const ROOMS = [
  'meet\\.google\\.com/[a-z]{3,4}-', 'zoom\\.(?:us|com)/(?:j|my|w|s)/', 'teams\\.microsoft\\.com/(?:l/meetup-join|meet)/', 'teams\\.live\\.com/meet/',
  'webex\\.com/(?:meet/|join/|[\\w.-]+/j\\.php)', 'gotomeeting\\.com/join/', 'meet\\.goto\\.com/', 'whereby\\.com/', 'meet\\.jit\\.si/', 'facetime\\.apple\\.com/join', 'call\\.whatsapp\\.com/',
];
const CALL = new RegExp(`https://(?:[\\w-]+\\.)*(?:${ROOMS.join('|')})[^\\s<>"']*`, 'i');

/** The first link into a video call in what somebody wrote about an event */
export function callIn(...texts: (string | null | undefined)[]): string | undefined {
  for (const text of texts) {
    const link = text?.match(CALL)?.[0].replaceAll('&amp;', '&').replace(/[).,;:!?\]]+$/, '');
    if (link && URL.canParse(link)) return link;
  }
}
