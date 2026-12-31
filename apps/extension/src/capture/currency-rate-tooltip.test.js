import test from "node:test";
import assert from "node:assert/strict";
import {
  createCurrencyRateReader,
  createRateRows,
  formatRate,
  formatSourceTime,
  parseListingQuantity
} from "./currency-rate-tooltip.js";

const currencies = {
  exalted: { name: "Exalted Orb", iconUrl: null, rate: 1 },
  chaos: { name: "Chaos Orb", iconUrl: null, rate: 20 },
  divine: { name: "Divine Orb", iconUrl: null, rate: 360 },
  regal: { name: "Regal Orb", iconUrl: null, rate: 0.9 }
};

test("rate rows convert one currency and the whole listing price", () => {
  const rows = createRateRows({ currencies, currency: "divine", quantity: 3 });
  assert.deepEqual(rows.map(({ currency, unit, total }) => [currency, unit, total]), [
    ["chaos", "18", "54"],
    ["exalted", "360", "1,080"]
  ]);
});

test("rate rows omit the total for one item or an unreadable quantity", () => {
  for (const quantity of [1, null]) {
    const rows = createRateRows({ currencies, currency: "regal", quantity });
    assert.deepEqual(rows.map(({ unit, total }) => [unit, total]), [
      ["0.0025", null],
      ["0.045", null],
      ["0.9", null]
    ]);
  }
});

test("rate rows are empty for a currency without a rate", () => {
  assert.deepEqual(createRateRows({ currencies, currency: "unknown", quantity: 1 }), []);
});

test("listing quantity is read from the price parts", () => {
  assert.equal(parseListingQuantity(["Asking Price:", "", "3", "×", "Divine Orb"]), 3);
  assert.equal(parseListingQuantity(["1.5"]), 1.5);
  assert.equal(parseListingQuantity(["1,250"]), 1250);
  assert.equal(parseListingQuantity(["1/2", "×"]), null);
  assert.equal(parseListingQuantity(["0"]), null);
});

test("rates keep three significant digits below 100", () => {
  assert.equal(formatRate(1318436.72), "1,318,437");
  assert.equal(formatRate(15.634), "15.6");
  assert.equal(formatRate(0.0024559), "0.00246");
});

test("source time includes the date only when it is not today", () => {
  const time = new Date(2026, 11, 31, 9, 0);
  const epoch = time.getTime() / 1000;
  assert.equal(formatSourceTime(epoch, new Date(2026, 11, 31, 12), "ja"), "9:00");
  assert.equal(formatSourceTime(epoch, new Date(2027, 0, 1, 12), "ja"), "12/31 9:00");
});

test("rates are reused per league until they expire", async () => {
  let time = 0;
  let reads = 0;
  const read = createCurrencyRateReader({ now: () => time, readRates: async () => ({ id: ++reads }) });

  assert.equal((await Promise.all([read("A"), read("A")]))[1].id, 1);
  assert.equal((await read("B")).id, 2);
  time = 10 * 60 * 1000 - 1;
  assert.equal((await read("A")).id, 1);
  time += 1;
  assert.equal((await read("A")).id, 3);
});

test("failed rate reads are retried after a short wait", async () => {
  let time = 0;
  let reads = 0;
  const read = createCurrencyRateReader({
    now: () => time,
    readRates: async () => {
      reads += 1;
      if (reads === 1) throw new Error("offline");
      return reads === 2 ? null : { ok: true };
    }
  });

  await assert.rejects(read("A"), /offline/);
  await assert.rejects(read("A"), /offline/);
  assert.equal(reads, 1);
  time = 30_000;
  assert.equal(await read("A"), null);
  time = 60_000;
  assert.deepEqual(await read("A"), { ok: true });
});
