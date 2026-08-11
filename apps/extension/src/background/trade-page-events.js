import { isPoe2TradeFetchUrl, isPoe2TradePageUrl } from "../shared/trade-url.js";

export const TRADE_LOCATION_CHANGED = "tradeLocationChanged";
export const TRADE_FETCH_COMPLETED = "tradeFetchCompleted";

export function createTradePageEventRouter({ sendMessage }) {
  const states = new Map();

  return {
    handleCommitted(details) {
      if (!isMainFrame(details)) {
        return;
      }
      if (!isPoe2TradePageUrl(details.url)) {
        states.delete(details.tabId);
        return;
      }
      replaceState(details.tabId, details, 0);
      notifyLocation(details.tabId, details.url, 0, false);
    },

    handleHistoryStateUpdated(details) {
      if (!isMainFrame(details) || !isPoe2TradePageUrl(details.url)) {
        return;
      }

      const previous = states.get(details.tabId);
      if (previous?.url === details.url) {
        return;
      }

      const navigationVersion = sameDocument(previous, details)
        ? previous.navigationVersion + 1
        : 0;
      replaceState(details.tabId, details, navigationVersion);
      notifyLocation(details.tabId, details.url, navigationVersion, true);
    },

    handleFetchCompleted(details) {
      if (!isMainFrame(details) || !isPoe2TradeFetchUrl(details.url)) {
        return;
      }

      const state = states.get(details.tabId) ?? createEmptyState(details);
      if (!sameDocument(state, details)) {
        return;
      }
      states.set(details.tabId, state);

      const completedAt = details.timeStamp ?? null;
      const payload = {
        url: details.url,
        navigationVersion: state.navigationVersion,
        completedAt
      };
      const key = `${payload.url}:${payload.completedAt}`;
      if (state.completedKeys.has(key)) {
        return;
      }
      state.completedKeys.add(key);
      state.completedFetches.push(payload);
      notify(details.tabId, { type: TRADE_FETCH_COMPLETED, payload });
    },

    readState(tabId, sourceUrl) {
      const state = states.get(tabId);
      if (!state || state.url !== sourceUrl) {
        return { navigationVersion: 0, completedFetches: [] };
      }
      return {
        navigationVersion: state.navigationVersion,
        completedFetches: [...state.completedFetches]
      };
    }
  };

  function replaceState(tabId, details, navigationVersion) {
    states.set(tabId, createState(details, navigationVersion));
  }

  function createEmptyState(details) {
    return createState({ ...details, url: null }, 0);
  }

  function createState(details, navigationVersion) {
    return {
      documentId: details.documentId ?? null,
      url: details.url,
      navigationVersion,
      completedFetches: [],
      completedKeys: new Set()
    };
  }

  function notifyLocation(tabId, url, navigationVersion, changed) {
    notify(tabId, {
      type: TRADE_LOCATION_CHANGED,
      payload: { url, navigationVersion, changed }
    });
  }

  function notify(tabId, message) {
    try {
      Promise.resolve(sendMessage(tabId, message)).catch(() => {});
    } catch {
      // The tab may have closed before the event could be delivered.
    }
  }
}

function isMainFrame(details) {
  return Number.isInteger(details?.tabId)
    && details.tabId >= 0
    && (details.frameId === undefined || details.frameId === 0);
}

function sameDocument(previous, details) {
  if (!previous) {
    return false;
  }
  if (!previous.documentId || !details.documentId) {
    return true;
  }
  return previous.documentId === details.documentId;
}
