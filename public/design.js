// Older iPhones: requests need a time limit there too.
if (!AbortSignal.timeout) AbortSignal.timeout = (ms) => {
	const c = new AbortController();
	setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), ms);
	return c.signal;
};
if (!AbortSignal.any) AbortSignal.any = (list) => {
	const c = new AbortController();
	for (const s of list) {
		if (!s) continue;
		if (s.aborted) c.abort(s.reason);
		else s.addEventListener('abort', () => c.abort(s.reason), { once: true });
	}
	return c.signal;
};

// Files of two versions met during an update: start again with only the new ones, once.
{
	const mixed = (e) => {
		const text = String(e.message ?? e.reason?.message ?? '');
		if (!/does not provide an export|Importing binding name|doesn't provide an export|ambiguous indirect export/i.test(text) || !navigator.onLine || Date.now() - Number(sessionStorage.getItem('sp.mixed') ?? 0) < 60000) return;
		sessionStorage.setItem('sp.mixed', String(Date.now()));
		Promise.resolve(self.caches?.keys()).then((keys) => Promise.all((keys ?? []).filter((k) => k.startsWith('shell')).map((k) => caches.delete(k)))).catch(() => {}).then(() => location.reload());
	};
	addEventListener('error', mixed);
	addEventListener('unhandledrejection', mixed);
}

(() => {
	let legacy = false;
	try {
		legacy = JSON.parse(localStorage.getItem('sp.settings') ?? '{}').Design === 'legacy';
	} catch {}
	document.documentElement.classList.add(legacy ? 'legacy' : 'modern');
	if (!legacy) return;
	for (const l of document.querySelectorAll('link[data-design=modern]')) l.disabled = true;
})();
