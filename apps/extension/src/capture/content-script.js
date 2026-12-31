(() => {
  const TRADE_LOCATION_CHANGED = "tradeLocationChanged";
  const TRADE_FETCH_COMPLETED = "tradeFetchCompleted";
  const MAX_COMPLETED_TRADE_FETCHES = 24;
  const completedTradeFetches = [];
  const completedTradeFetchKeys = new Set();
  const extractorPromise = import(chrome.runtime.getURL("src/capture/extractor.js"));
  const tradeUrlPromise = import(chrome.runtime.getURL("src/shared/trade-url.js"));
  const titleObserverPromise = import(chrome.runtime.getURL("src/capture/title-observer.js"));
  const tradePageTitlePromise = import(chrome.runtime.getURL("src/shared/trade-page-title.js"));
  const currencyRateTooltipPromise = import(chrome.runtime.getURL("src/capture/currency-rate-tooltip.js"));
  const { describeSaveError, fallbackContentText } = globalThis.Poe2WatchSaveButtonState;
  let readCachedCurrencyRates = null;
  let stopCurrencyRateTooltip = null;
  let tradePageTitleController = null;
  let tradePageTitleSyncGuard = null;
  let readConfirmedTradeSearchQueryId = null;
  let currentTradeNavigationVersion = 0;
  let button = null;
  let tradePageTitleSetupPromise = null;
  let stopTradePageTitleObserver = null;
  let tradePageTitleSetupVersion = 0;
  let tradeUrlHelpers = null;
  let lastHandledTradeLocation = window.location.href;

  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
  window.addEventListener("popstate", () => {
    handleTradeLocationChanged({ url: window.location.href, changed: true });
  });
  tradeUrlPromise.then((helpers) => {
    tradeUrlHelpers = helpers;
    if (helpers.isPoe2TradeSearchUrl(window.location.href)) {
      activateTradeSearchPage();
    }
  }).catch((error) => {
    console.warn("PoE2 My Watch: trade URL helpers failed to load.", error);
  });

  function activateTradeSearchPage() {
    if (!button) {
      button = createSaveButton();
      document.body.append(button);
    }
    startCurrencyRateTooltip().catch((error) => {
      console.warn("PoE2 My Watch: currency rate tooltip failed to load.", error);
    });
    if (!tradePageTitleSetupPromise) {
      const setupVersion = ++tradePageTitleSetupVersion;
      tradePageTitleSetupPromise = setupTradePageTitle(setupVersion).catch((error) => {
        if (setupVersion === tradePageTitleSetupVersion) {
          tradePageTitleSetupPromise = null;
        }
        logTradePageTitleError(error);
      });
    }
  }

  function deactivateTradeSearchPage() {
    tradePageTitleSetupVersion += 1;
    stopTradePageTitleObserver?.();
    stopTradePageTitleObserver = null;
    tradePageTitleSetupPromise = null;
    completedTradeFetches.length = 0;
    completedTradeFetchKeys.clear();
    button?.remove();
    button = null;
    stopCurrencyRateTooltip?.();
    stopCurrencyRateTooltip = null;
    resetTradePageTitle();
  }

  async function startCurrencyRateTooltip() {
    const { createCurrencyRateReader, createCurrencyRateTooltip } = await currencyRateTooltipPromise;
    if (stopCurrencyRateTooltip || !isPoe2TradeSearchUrl(window.location.href)) return;
    readCachedCurrencyRates ??= createCurrencyRateReader({ readRates: readCurrencyRates });
    stopCurrencyRateTooltip = createCurrencyRateTooltip({
      document,
      readRates: readCachedCurrencyRates,
      readLeague: () => tradeUrlHelpers.extractTradeLeague(window.location.href),
      text: contentText,
      describeError: (error) => contentText(
        describeSaveError(error).key === "reloadPage" ? "reloadPage" : "rateUnavailable"
      )
    });
  }

  async function readCurrencyRates() {
    const response = await sendRuntimeMessage({
      type: "readCurrencyRates",
      payload: { sourceUrl: window.location.href }
    });
    if (!response?.ok) throw new Error(response?.error ?? "read_currency_rates_failed");
    return response.data;
  }

  function isPoe2TradeSearchUrl(value) {
    return tradeUrlHelpers?.isPoe2TradeSearchUrl(value) === true;
  }

  function isTradeFetchUrl(value, baseUrl = window.location.href) {
    return tradeUrlHelpers?.isPoe2TradeFetchUrl(value, baseUrl) === true;
  }

  async function readVisibleListings() {
    const extractor = await extractorPromise;
    const listings = extractor.extractVisibleListings(document);
    console.info("PoE2 My Watch: extracted visible trade listings from the page.", {
      listings: listings.length
    });
    return listings;
  }

  function handleTradeFetchCompleted(payload) {
    rememberTradeFetchCompletion(payload);
    if (isPoe2TradeSearchUrl(window.location.href)) {
      syncTradePageTitle().catch(logTradePageTitleError);
    }
  }

  function rememberTradeFetchCompletion(payload) {
    if (!payload?.url || !isTradeFetchUrl(payload.url)) return;
    const key = `${payload.completedAt ?? ""}:${payload.url}`;
    if (completedTradeFetchKeys.has(key)) return;
    completedTradeFetchKeys.add(key);
    completedTradeFetches.push(payload);
    while (completedTradeFetches.length > MAX_COMPLETED_TRADE_FETCHES) {
      const removed = completedTradeFetches.shift();
      completedTradeFetchKeys.delete(`${removed.completedAt ?? ""}:${removed.url}`);
    }
  }

  function handleRuntimeMessage(message) {
    if (message?.type === TRADE_LOCATION_CHANGED) {
      handleTradeLocationChanged(message.payload);
      return;
    }
    if (message?.type === TRADE_FETCH_COMPLETED) {
      handleTradeFetchCompleted(message.payload);
      return;
    }
    if (message?.type !== "tradePageTitleSettingsChanged") return;
    if (!isPoe2TradeSearchUrl(window.location.href)) return;
    syncTradePageTitle().catch(logTradePageTitleError);
  }

  async function setupTradePageTitle(setupVersion) {
    const {
      createTradePageTitleController,
      createTradePageTitleSyncGuard,
      resolveConfirmedTradeSearchQueryId
    } = await tradePageTitlePromise;
    if (setupVersion !== tradePageTitleSetupVersion || !isPoe2TradeSearchUrl(window.location.href)) {
      return;
    }
    tradePageTitleController = createTradePageTitleController(document);
    tradePageTitleSyncGuard = createTradePageTitleSyncGuard(() => window.location.href);
    readConfirmedTradeSearchQueryId = resolveConfirmedTradeSearchQueryId;
    const { createTitleChangeObserver } = await titleObserverPromise;
    const stopObserver = createTitleChangeObserver({
      document,
      onChange: () => syncTradePageTitle().catch(logTradePageTitleError)
    });
    if (setupVersion !== tradePageTitleSetupVersion) {
      stopObserver();
      return;
    }
    stopTradePageTitleObserver = stopObserver;
    await refreshTradePageEvents(window.location.href);
    if (setupVersion !== tradePageTitleSetupVersion) {
      return;
    }
    await syncTradePageTitle();
  }

  async function refreshTradePageEvents(sourceUrl) {
    const response = await sendRuntimeMessage({
      type: "readTradePageEvents",
      payload: { sourceUrl }
    });
    if (!response?.ok) throw new Error(response?.error ?? "read_trade_page_events_failed");
    currentTradeNavigationVersion = Number.isInteger(response.data?.navigationVersion)
      ? response.data.navigationVersion
      : 0;
    for (const payload of response.data?.completedFetches ?? []) {
      rememberTradeFetchCompletion(payload);
    }
  }

  async function syncTradePageTitle() {
    if (!isPoe2TradeSearchUrl(window.location.href)) return;
    if (!tradePageTitleController || !tradePageTitleSyncGuard) return;
    const sourceUrl = window.location.href;
    const request = tradePageTitleSyncGuard.begin(sourceUrl);
    const response = await sendRuntimeMessage({
      type: "readTradePageTitle",
      payload: {
        sourceUrl,
        activeQueryId: confirmedActiveQueryId(sourceUrl)
      }
    });
    if (!response?.ok) throw new Error(response?.error ?? "read_trade_page_title_failed");
    if (!request.isCurrent()) return;
    tradePageTitleController.apply(response.data);
  }

  function handleTradeLocationChanged(payload) {
    const locationUrl = window.location.href;
    if (payload?.url && payload.url !== locationUrl) return;
    if (payload?.changed !== false && locationUrl === lastHandledTradeLocation) return;
    lastHandledTradeLocation = locationUrl;
    const navigationVersion = payload?.navigationVersion;
    const nextNavigationVersion = Number.isInteger(navigationVersion)
      ? navigationVersion
      : currentTradeNavigationVersion + 1;
    const versionChanged = nextNavigationVersion !== currentTradeNavigationVersion;
    currentTradeNavigationVersion = nextNavigationVersion;
    if (!isPoe2TradeSearchUrl(window.location.href)) {
      deactivateTradeSearchPage();
      return;
    }
    if (payload?.changed === false) {
      if (versionChanged) resetTradePageTitle();
      syncTradePageTitle().catch(logTradePageTitleError);
      return;
    }
    activateTradeSearchPage();
    completedTradeFetches.length = 0;
    completedTradeFetchKeys.clear();
    resetTradePageTitle();
    syncTradePageTitle().catch(logTradePageTitleError);
  }

  function resetTradePageTitle() {
    tradePageTitleSyncGuard?.invalidate();
    tradePageTitleController?.apply({ enabled: false, title: null });
  }

  function confirmedActiveQueryId(sourceUrl) {
    return readConfirmedTradeSearchQueryId?.({
      sourceUrl,
      responses: completedTradeFetches,
      navigationVersion: currentTradeNavigationVersion
    }) ?? null;
  }

  function logTradePageTitleError(error) {
    console.warn("PoE2 My Watch: trade page title update skipped.", error);
  }

  function officialPageTitle() {
    return tradePageTitleController?.getOfficialTitle() ?? document.title;
  }

  async function saveSnapshot() {
    const extractor = await extractorPromise;
    const sourceUrl = window.location.href;
    let visibleListings = [];
    try {
      visibleListings = await readVisibleListings();
    } catch (error) {
      console.warn("PoE2 My Watch: visible listing extraction failed; saving the watch without a snapshot.", error);
    }
    const snapshotListings = hasPricedListings(visibleListings) ? visibleListings : [];
    const pageTitle = officialPageTitle();

    const response = await sendRuntimeMessage({
      type: "saveWatchSnapshot",
      payload: {
        name: extractor.createWatchName({
          pageUrl: sourceUrl,
          listings: visibleListings,
          fallbackTitle: pageTitle
        }),
        sourceUrl,
        searchCondition: extractor.extractSearchCondition({
          pageUrl: sourceUrl,
          title: pageTitle,
          root: document
        }),
        listings: snapshotListings,
        now: new Date().toISOString()
      }
    });
    if (!response?.ok) throw new Error(response?.error ?? "save_failed");

    button.textContent = response.data.snapshot
      ? contentText("saved", {
        priced: response.data.snapshot.pricedListingCount,
        total: snapshotListings.length
      })
      : contentText("watchSaved");
    requestPopupOpen();
  }

  function hasPricedListings(listings) {
    return listings.some((listing) => (
      typeof listing.rawAmount === "number"
        && Number.isFinite(listing.rawAmount)
        && listing.rawAmount >= 0
        && typeof listing.rawCurrency === "string"
        && listing.rawCurrency.length > 0
    ));
  }

  function requestPopupOpen() {
    sendRuntimeMessage({ type: "openPopup" }).catch((error) => {
      console.warn("PoE2 My Watch: popup open request failed.", error);
    });
  }

  async function sendRuntimeMessage(message) {
    if (!chrome?.runtime?.id) throw new Error("extension_context_invalidated_reload_page");
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (error) {
      if (String(error?.message ?? error).toLowerCase().includes("extension context invalidated")) {
        throw new Error("extension_context_invalidated_reload_page");
      }
      throw error;
    }
  }

  function createSaveButton() {
    const nextButton = document.createElement("button");
    nextButton.textContent = contentText("saveWatch");
    Object.assign(nextButton.style, {
      position: "fixed",
      right: "16px",
      bottom: "16px",
      zIndex: "2147483647",
      padding: "8px 12px",
      background: "#1f6feb",
      color: "#fff",
      border: "0",
      borderRadius: "6px",
      cursor: "pointer"
    });
    nextButton.addEventListener("click", handleSaveClick);
    return nextButton;
  }

  async function handleSaveClick() {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = contentText("saving");
    let keepErrorVisible = false;
    try {
      await saveSnapshot();
    } catch (error) {
      const errorState = describeSaveError(error);
      button.textContent = contentText(errorState.key, errorState.values);
      keepErrorVisible = errorState.persistent;
      console.error(error);
    } finally {
      if (keepErrorVisible) {
        restoreSaveButtonInteraction();
      } else {
        setTimeout(resetSaveButton, 1500);
      }
    }
  }

  function restoreSaveButtonInteraction() {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }

  function resetSaveButton() {
    restoreSaveButtonInteraction();
    button.textContent = contentText("saveWatch");
  }

  function contentText(key, values = {}) {
    const placeholders = {
      rateListing: ["count"],
      rateSource: ["time"],
      saveFailed: ["message"],
      saved: ["priced", "total"]
    };
    const substitution = placeholders[key]?.map((name) => String(values[name] ?? ""));
    try {
      return chrome.i18n?.getMessage?.(key, substitution) || fallbackContentText(key, values);
    } catch {
      return fallbackContentText(key, values);
    }
  }
})();
