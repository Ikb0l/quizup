export function openCommunity(path = '', replace = false) {
  const hash = '#/activity' + (path ? '/' + path : '');
  if (window.location.hash === hash) return;
  const editingPost = path.match(/^posts\/([^/?]+)\/edit$/)?.[1];
  const currentPath = window.location.hash.split('?')[0].replace(/^#\/community(?=\/|$)/, '#/activity');
  const communityEditOrigin = editingPost && currentPath === '#/activity/posts/' + editingPost ? editingPost : undefined;
  window.history[replace ? 'replaceState' : 'pushState']({ ...(replace ? window.history.state : { discoveryNavigation: true }), ...(communityEditOrigin ? { communityEditOrigin } : {}), parentTab: 'activity' }, '', hash);
  window.dispatchEvent(new Event('hashchange'));
}
export function communityPostPath(id: string, anchorId?: string) { return 'posts/' + encodeURIComponent(id) + (anchorId ? '?comment=' + encodeURIComponent(anchorId) : ''); }

export function openTopicCommunity(key: string) {
  const hash = '#/topics/' + encodeURIComponent(key) + '/community';
  if (window.location.hash === hash) return;
  window.history.pushState({ discoveryNavigation: true }, '', hash);
  window.dispatchEvent(new Event('hashchange'));
}
