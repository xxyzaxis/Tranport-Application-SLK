(() => {
	let legacy = false;
	try {
		legacy = JSON.parse(localStorage.getItem('sp.settings') ?? '{}').Design === 'legacy';
	} catch {}
	document.documentElement.classList.add(legacy ? 'legacy' : 'modern');
	if (!legacy) return;
	for (const l of document.querySelectorAll('link[data-design=modern]')) l.disabled = true;
})();
