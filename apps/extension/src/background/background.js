import "./indexed-db-store.js";
import { handleExtensionMessage } from "./message-router.js";
import {
  fetchPoe2ScoutConversionSnapshot,
  fetchPoe2ScoutCurrencyRates
} from "./poe2scout-rate-provider.js";
import { createTradePageEventRouter } from "./trade-page-events.js";

const tradePageEventRouter = createTradePageEventRouter({
  sendMessage: (tabId, message) => chrome.tabs.sendMessage(tabId, message)
});

chrome.webNavigation.onCommitted.addListener((details) => {
  tradePageEventRouter.handleCommitted(details);
});
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  tradePageEventRouter.handleHistoryStateUpdated(details);
});
chrome.webRequest.onCompleted.addListener((details) => {
  tradePageEventRouter.handleFetchCompleted(details);
}, {
  urls: [
    "https://pathofexile.com/api/trade2/fetch/*",
    "https://*.pathofexile.com/api/trade2/fetch/*"
  ]
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleExtensionMessage(message, {
    store: globalThis.Poe2WatchStore,
    conversionSnapshotProvider: fetchPoe2ScoutConversionSnapshot,
    currencyRatesProvider: fetchPoe2ScoutCurrencyRates,
    openPopup: () => chrome.action.openPopup(),
    notifyTradePageTitleChanged,
    readTradePageEvents: (sourceUrl) => tradePageEventRouter.readState(sender.tab?.id, sourceUrl)
  })
    .then(sendResponse)
    .catch((error) => {
      console.error("PoE2 My Watch: background message failed.", error);
      sendResponse({
        ok: false,
        error: error.message
      });
    });

  return true;
});

async function notifyTradePageTitleChanged() {
  const tabs = await chrome.tabs.query({
    url: "https://*.pathofexile.com/trade2/search/poe2/*"
  });
  await Promise.allSettled(tabs.map((tab) => {
    if (!tab.id) return Promise.resolve();
    return chrome.tabs.sendMessage(tab.id, { type: "tradePageTitleSettingsChanged" });
  }));
}
