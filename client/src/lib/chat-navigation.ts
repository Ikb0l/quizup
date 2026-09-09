export function openMessages(peerId?: string, replace = false) {
  const hash = '#/messages' + (peerId ? '/' + encodeURIComponent(peerId) : '');
  if (window.location.hash === hash) return;
  const state = { ...window.history.state, discoveryNavigation: true, parentTab: 'friends',
    chatFromInbox: window.location.hash === '#/messages' };
  window.history[replace ? 'replaceState' : 'pushState'](state, '', hash);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function backToMessages() {
  if (window.history.state?.chatFromInbox) window.history.back();
  else openMessages(undefined, true);
}
