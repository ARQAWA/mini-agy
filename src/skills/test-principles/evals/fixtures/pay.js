const paid = new Set();

export function pay(order, method, send) {
	if (paid.has(order)) return "already paid";
	send(order, method);
	paid.add(order);
	return "paid";
}
