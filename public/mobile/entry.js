(() => {
  const { pathname, search, hash } = window.location;
  if (pathname !== '/' && pathname !== '/index.html') return;

  const params = new URLSearchParams(search);
  if (params.get('view') === 'desktop' || params.has('project') || hash) return;

  if (window.matchMedia('(max-width: 800px), (hover: none) and (pointer: coarse)').matches) {
    window.location.replace(`/mobile/${search}`);
  }
})();
