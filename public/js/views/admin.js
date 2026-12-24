import { h, patch } from '../core/dom.js';
import { modern } from '../core/design.js';
import { t } from '../core/i18n.js';

export function mount(el, args) {
	const pane = h('div', { class: 'adminpane' });
	const root = pane.attachShadow({ mode: 'open' });
	root.append(h('link', { rel: 'stylesheet', href: '/admin/admin.css' }));
	if (modern) root.append(h('link', { rel: 'stylesheet', href: '/admin/admin-modern.css' }));
	patch(el, h('div', { class: 'empty' }, t('A_Admin')));
	document.body.append(pane);
	let stop = null;
	let left = false;
	import('/admin/admin.js').then((m) => {
		if (!left) stop = m.openAdmin(root, pane, { page: args[0], onPage: (id) => history.replaceState(history.state, '', `#admin/${id}`) });
	}).catch(() => patch(root, h('p', null, t('E_network'))));
	return () => {
		left = true;
		stop?.();
		pane.remove();
	};
}
