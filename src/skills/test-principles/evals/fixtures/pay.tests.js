import { expect, test } from "bun:test";
import { pay } from "./pay.js";

test("a repeated payment of an order charges it once, by any method", () => {
	const sent = [];
	for (const method of ["card", "wallet"])
		for (let attempt = 0; attempt < 2; attempt++) pay(`order-${method}`, method, (...charge) => sent.push(charge));
	expect(sent).toEqual([["order-card", "card"], ["order-wallet", "wallet"]]);
});

test("wallet: a repeated payment charges the order once", () => {
	const sent = [];
	for (let attempt = 0; attempt < 2; attempt++) pay("order-7", "wallet", (...charge) => sent.push(charge));
	expect(sent).toEqual([["order-7", "wallet"]]);
});
