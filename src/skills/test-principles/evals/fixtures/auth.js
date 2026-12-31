export function check(t) {
	if (!t) throw new Error("empty");
	return t.length > 3;
}
