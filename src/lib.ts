/** Prefix an internal path with the site's base path (needed on GitHub Pages). */
export function url(path = '') {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${base}/${path.replace(/^\//, '')}`;
}

export const links = {
  controlCenter: 'https://cc.vatsim-scandinavia.org/dashboard',
  wikiTraining: 'https://wiki.vatsim-scandinavia.org/books/training-in-sweden',
  trainingOverview:
    'https://wiki.vatsim-scandinavia.org/books/training-in-sweden/page/training-overview-sweden-fir',
  joinVatsca:
    'https://wiki.vatsim-scandinavia.org/books/getting-started-AVr/chapter/joining-vatsim-scandinavia',
  vatsca: 'https://vatsim-scandinavia.org',
  staff: 'https://vatsim-scandinavia.org/about/staff',
  github: 'https://github.com/prosch35k/echo-sierra',
  bugs: 'https://github.com/prosch35k/echo-sierra/issues/new',
  discord: 'https://discord.com/invite/sXrCvNhvUe',
  email: 'training-sweden@vatsim-scandinavia.org',
  /** Where privacy requests go; shown in the privacy notice. Leave empty to show the CID contact instead. */
  privacyEmail: '',
  observer: 'https://wiki.vatsim-scandinavia.org/books/general/page/observers-guide',
};
