const CURRENCY_IMAGE_SELECTOR = ".price .currency-image img";
const TARGET_CURRENCIES = ["divine", "chaos", "exalted"];
const RATE_TTL_MS = 10 * 60 * 1000;
const FAILURE_TTL_MS = 30 * 1000;
const VIEWPORT_MARGIN = 8;

export function createCurrencyRateReader({ readRates, now = Date.now }) {
  const entries = new Map();
  return function readCachedRates(league) {
    const cached = entries.get(league);
    if (cached && now() < cached.expiresAt) return cached.promise;

    const entry = { expiresAt: Infinity, promise: null };
    entry.promise = Promise.resolve(readRates()).then((rates) => {
      entry.expiresAt = now() + (rates ? RATE_TTL_MS : FAILURE_TTL_MS);
      return rates;
    }, (error) => {
      entry.expiresAt = now() + FAILURE_TTL_MS;
      throw error;
    });
    entries.set(league, entry);
    return entry.promise;
  };
}

export function parseListingQuantity(texts) {
  for (const value of texts) {
    const text = String(value ?? "").trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) continue;
    const quantity = Number(text.replaceAll(",", ""));
    return quantity > 0 ? quantity : null;
  }
  return null;
}

export function createRateRows({ currencies, currency, quantity }) {
  const sourceRate = currencies?.[currency]?.rate;
  if (!sourceRate) return [];
  return TARGET_CURRENCIES
    .filter((target) => target !== currency && currencies[target])
    .map((target) => {
      const unit = sourceRate / currencies[target].rate;
      return {
        currency: target,
        name: currencies[target].name,
        iconUrl: currencies[target].iconUrl,
        unit: formatRate(unit),
        total: quantity && quantity !== 1 ? formatRate(unit * quantity) : null
      };
    });
}

export function formatRate(value) {
  return value >= 100
    ? Math.round(value).toLocaleString("en-US")
    : value.toLocaleString("en-US", { maximumSignificantDigits: 3 });
}

export function formatSourceTime(epochSeconds, now = new Date(), locale = undefined) {
  const time = new Date(epochSeconds * 1000);
  const sameDay = time.toDateString() === now.toDateString();
  return time.toLocaleString(locale, {
    ...(sameDay ? {} : { month: "numeric", day: "numeric" }),
    hour: "numeric",
    minute: "2-digit"
  });
}

export function createCurrencyRateTooltip({ document, readRates, readLeague, text, describeError }) {
  const window = document.defaultView;
  let activeImage = null;
  let activeTitle = "";
  let tooltip = null;

  document.addEventListener("mouseover", handleMouseOver);
  document.documentElement.addEventListener("mouseleave", hide);
  window.addEventListener("scroll", hide, { passive: true, capture: true });

  return function stop() {
    hide();
    document.removeEventListener("mouseover", handleMouseOver);
    document.documentElement.removeEventListener("mouseleave", hide);
    window.removeEventListener("scroll", hide, { capture: true });
  };

  function handleMouseOver(event) {
    const image = event.target.closest?.(CURRENCY_IMAGE_SELECTOR) ?? null;
    if (image === activeImage) return;
    hide();
    if (image?.alt) show(image);
  }

  async function show(image) {
    activeImage = image;
    // The site's own title tooltip would cover this one.
    activeTitle = image.title;
    image.title = "";
    tooltip = element("div", {
      position: "fixed",
      zIndex: "2147483647",
      pointerEvents: "none",
      padding: "9px 12px",
      maxWidth: "calc(100vw - 16px)",
      boxSizing: "border-box",
      background: "rgba(11, 13, 16, 0.96)",
      border: "1px solid #6b5a3c",
      boxShadow: "0 6px 20px rgba(0, 0, 0, 0.7)",
      color: "#d8cdb8",
      font: "13px/1.5 Verdana, Arial, Helvetica, sans-serif",
      textAlign: "left"
    });
    tooltip.setAttribute("role", "tooltip");
    document.body.append(tooltip);
    const shown = tooltip;
    render([note(text("rateLoading"))]);

    let content;
    try {
      const rates = await readRates(readLeague());
      content = rates ? rateContent(image, rates) : [note(text("rateUnavailable"))];
    } catch (error) {
      content = [note(describeError(error))];
    }
    if (tooltip === shown) render(content);
  }

  function hide() {
    if (activeImage && !activeImage.title) activeImage.title = activeTitle;
    tooltip?.remove();
    activeImage = null;
    tooltip = null;
  }

  function render(children) {
    tooltip.replaceChildren(...children);
    const anchor = activeImage.getBoundingClientRect();
    const { width, height } = tooltip.getBoundingClientRect();
    const maxLeft = window.innerWidth - width - VIEWPORT_MARGIN;
    const left = Math.max(VIEWPORT_MARGIN, Math.min(anchor.left + anchor.width / 2 - width / 2, maxLeft));
    const above = anchor.top - height - VIEWPORT_MARGIN;
    const top = above >= VIEWPORT_MARGIN ? above : anchor.bottom + VIEWPORT_MARGIN;
    Object.assign(tooltip.style, { left: `${left}px`, top: `${top}px` });
  }

  function rateContent(image, { currencies, sourceEpoch }) {
    const container = image.closest(".currency-image");
    const quantity = parseListingQuantity(
      [...container.parentElement.children].map((node) => node.textContent)
    );
    const rows = createRateRows({ currencies, currency: image.alt, quantity });
    const name = container.textContent.trim() || currencies[image.alt]?.name || image.alt;
    const header = element("div", { color: "#fff4dc", fontWeight: "700" });
    header.append(icon(image.src), name);
    if (rows.length === 0) return [header, note(text("rateMissing"))];

    const hasTotal = rows[0].total !== null;
    const table = element("table", { borderCollapse: "collapse", margin: "6px 0 5px" });
    table.append(tableRow("th", [
      "",
      text("rateEach"),
      ...(hasTotal ? [text("rateListing", { count: quantity })] : [])
    ]));
    for (const row of rows) {
      const label = element("span");
      label.append(icon(row.iconUrl), row.name);
      table.append(tableRow("td", [label, row.unit, ...(hasTotal ? [row.total] : [])]));
    }
    return [header, table, note(text("rateSource", { time: formatSourceTime(sourceEpoch) }))];
  }

  function tableRow(tagName, values) {
    const row = element("tr");
    row.append(...values.map((value, index) => {
      const cell = element(tagName, {
        padding: index === 0 ? "2px 0" : "2px 0 2px 18px",
        textAlign: index === 0 ? "left" : "right",
        fontWeight: "400",
        whiteSpace: "nowrap",
        color: tagName === "th" ? "#9d9585" : index === 0 ? "#d8cdb8" : "#fff"
      });
      cell.append(value);
      return cell;
    }));
    return row;
  }

  function icon(url) {
    if (!url) return "";
    const image = element("img", {
      width: "18px",
      height: "18px",
      marginRight: "6px",
      verticalAlign: "-4px"
    });
    image.alt = "";
    image.src = url;
    return image;
  }

  function note(message) {
    const node = element("div", { color: "#9d9585" });
    node.textContent = message;
    return node;
  }

  function element(tagName, style = {}) {
    const node = document.createElement(tagName);
    Object.assign(node.style, style);
    return node;
  }
}
