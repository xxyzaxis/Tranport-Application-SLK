export function normalize(s) {
	return String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}
