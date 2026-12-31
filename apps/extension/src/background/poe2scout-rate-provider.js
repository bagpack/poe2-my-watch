const POE2SCOUT_API_BASE = "https://api.poe2scout.com";
const POE2_REALM = "poe2";
const REFERENCE_CURRENCIES = ["exalted", "chaos", "divine"];

export async function fetchPoe2ScoutConversionSnapshot({
  league,
  capturedAt,
  fetchImpl = fetch,
  logger = console,
  timeoutMs = 3000
}) {
  if (!league) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const leagueUrl = createLeagueUrl(league);
  try {
    const [exchangeSnapshot, referenceCurrencies, mirrorCurrency] = await Promise.all([
      fetchJson(`${leagueUrl}/ExchangeSnapshot`, fetchImpl, controller.signal),
      fetchJson(`${leagueUrl}/ReferenceCurrencies`, fetchImpl, controller.signal),
      fetchOptionalMirror(`${leagueUrl}/Currencies/mirror`, fetchImpl, controller.signal, logger)
    ]);
    return buildPoe2ScoutConversionSnapshot({
      league,
      capturedAt,
      exchangeSnapshot,
      referenceCurrencies,
      mirrorCurrency
    });
  } catch (error) {
    logger?.warn?.("PoE2 My Watch: POE2 Scout conversion snapshot failed.", error);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchPoe2ScoutCurrencyRates({
  league,
  fetchImpl = fetch,
  logger = console,
  timeoutMs = 5000
}) {
  if (!league) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const leagueUrl = createLeagueUrl(league);
  try {
    const [exchangeSnapshot, currencyPage] = await Promise.all([
      fetchJson(`${leagueUrl}/ExchangeSnapshot`, fetchImpl, controller.signal),
      fetchJson(`${leagueUrl}/Currencies/ByCategory?Category=currency&ReferenceCurrency=exalted&PerPage=100`, fetchImpl, controller.signal)
    ]);
    return buildPoe2ScoutCurrencyRates({ exchangeSnapshot, currencyPage });
  } catch (error) {
    logger?.warn?.("PoE2 My Watch: POE2 Scout currency rates failed.", error);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildPoe2ScoutCurrencyRates({ exchangeSnapshot, currencyPage }) {
  const currencies = {};
  for (const item of currencyPage?.Items ?? []) {
    const apiId = normalizeCurrencyId(item?.ApiId);
    if (!apiId || !isPositiveFinite(item.CurrentPrice)) {
      continue;
    }
    currencies[apiId] = {
      name: String(item.Text ?? apiId),
      iconUrl: normalizeIconUrl(item.IconUrl),
      rate: item.CurrentPrice
    };
  }

  const complete = REFERENCE_CURRENCIES.every((currency) => currencies[currency]);
  if (!complete || !isPositiveFinite(exchangeSnapshot?.Epoch)) {
    return null;
  }
  return { sourceEpoch: exchangeSnapshot.Epoch, currencies };
}

export function buildPoe2ScoutConversionSnapshot({
  league,
  capturedAt,
  exchangeSnapshot,
  referenceCurrencies,
  mirrorCurrency
}) {
  const baseCurrency = normalizeCurrencyId(exchangeSnapshot?.BaseCurrencyApiId);
  if (baseCurrency !== "exalted") {
    return null;
  }

  const rates = {};
  for (const currency of referenceCurrencies ?? []) {
    const apiId = normalizeCurrencyId(currency.ApiId);
    if (!REFERENCE_CURRENCIES.includes(apiId)) {
      continue;
    }
    if (typeof currency.RelativePrice !== "number" || !Number.isFinite(currency.RelativePrice)) {
      continue;
    }
    rates[apiId] = currency.RelativePrice;
  }

  if (isPositiveFinite(mirrorCurrency?.CurrentPrice)) {
    rates.mirror = mirrorCurrency.CurrentPrice;
  }

  if (!hasRequiredRates(rates)) {
    return null;
  }

  return {
    provider: "poe2scout",
    realm: POE2_REALM,
    league,
    capturedAt,
    sourceEpoch: exchangeSnapshot.Epoch,
    baseCurrency,
    baseCurrencyText: exchangeSnapshot.BaseCurrencyText,
    rates
  };
}

function createLeagueUrl(league) {
  return `${POE2SCOUT_API_BASE}/${POE2_REALM}/Leagues/${encodeURIComponent(league)}`;
}

function normalizeIconUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "web.poecdn.com" ? url.href : null;
  } catch {
    return null;
  }
}

async function fetchJson(url, fetchImpl, signal) {
  const response = await fetchImpl(url, {
    headers: { accept: "application/json" },
    credentials: "omit",
    signal
  });
  if (!response.ok) {
    throw new Error(`poe2scout_${response.status}`);
  }
  return response.json();
}

async function fetchOptionalMirror(url, fetchImpl, signal, logger) {
  try {
    return await fetchJson(url, fetchImpl, signal);
  } catch (error) {
    logger?.warn?.("PoE2 My Watch: POE2 Scout mirror rate unavailable.", error);
    return null;
  }
}

function hasRequiredRates(rates) {
  return REFERENCE_CURRENCIES.every((currency) => (
    typeof rates[currency] === "number"
    && Number.isFinite(rates[currency])
    && rates[currency] > 0
  ));
}

function isPositiveFinite(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function normalizeCurrencyId(value) {
  return String(value ?? "").toLowerCase().trim();
}
