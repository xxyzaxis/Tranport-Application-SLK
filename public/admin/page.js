import { openAdmin, setKey } from './admin.js';

if (location.hash.startsWith('#key=')) {
	setKey(decodeURIComponent(location.hash.slice(5)));
	history.replaceState(null, '', location.pathname);
}
openAdmin(document.body, document.scrollingElement, { page: location.hash.slice(1), onPage: (id) => history.replaceState(null, '', `#${id}`) });
