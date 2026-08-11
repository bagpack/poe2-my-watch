import assert from "node:assert/strict";
import test from "node:test";
import {
  createTradePageEventRouter,
  TRADE_FETCH_COMPLETED,
  TRADE_LOCATION_CHANGED
} from "./trade-page-events.js";

const SEARCH_URL = "https://www.pathofexile.com/trade2/search/poe2/Standard/abc";
const NEXT_SEARCH_URL = "https://www.pathofexile.com/trade2/search/poe2/Standard/def";
const FETCH_URL = "https://www.pathofexile.com/api/trade2/fetch/items?query=abc&realm=poe2";

test("trade page events notify the tab without replacing page functions", () => {
  const messages = [];
  const router = createTradePageEventRouter({
    sendMessage: (tabId, message) => messages.push({ tabId, message })
  });

  router.handleCommitted({ tabId: 7, frameId: 0, documentId: "doc-a", url: SEARCH_URL });
  router.handleHistoryStateUpdated({
    tabId: 7,
    frameId: 0,
    documentId: "doc-a",
    url: NEXT_SEARCH_URL
  });

  assert.deepEqual(messages.map(({ message }) => message.type), [
    TRADE_LOCATION_CHANGED,
    TRADE_LOCATION_CHANGED
  ]);
  assert.deepEqual(messages[1], {
    tabId: 7,
    message: {
      type: TRADE_LOCATION_CHANGED,
      payload: {
        url: NEXT_SEARCH_URL,
        navigationVersion: 1,
        changed: true
      }
    }
  });
});

test("trade fetch completion is recorded only for the active document", () => {
  const messages = [];
  const router = createTradePageEventRouter({
    sendMessage: (tabId, message) => messages.push({ tabId, message })
  });

  router.handleCommitted({ tabId: 7, frameId: 0, documentId: "doc-a", url: SEARCH_URL });
  router.handleFetchCompleted({
    tabId: 7,
    frameId: 0,
    documentId: "old-doc",
    url: FETCH_URL,
    timeStamp: 10
  });
  router.handleFetchCompleted({
    tabId: 7,
    frameId: 0,
    documentId: "doc-a",
    url: FETCH_URL,
    timeStamp: 20
  });

  assert.deepEqual(messages.at(-1), {
    tabId: 7,
    message: {
      type: TRADE_FETCH_COMPLETED,
      payload: {
        url: FETCH_URL,
        navigationVersion: 0,
        completedAt: 20
      }
    }
  });
  assert.deepEqual(router.readState(7, SEARCH_URL), {
    navigationVersion: 0,
    completedFetches: [{ url: FETCH_URL, navigationVersion: 0, completedAt: 20 }]
  });
});

test("trade fetch completion can initialize state after the service worker restarts", () => {
  const messages = [];
  const router = createTradePageEventRouter({
    sendMessage: (tabId, message) => messages.push({ tabId, message })
  });

  router.handleFetchCompleted({
    tabId: 7,
    frameId: 0,
    documentId: "doc-a",
    url: FETCH_URL,
    timeStamp: 30
  });

  assert.equal(messages[0].message.type, TRADE_FETCH_COMPLETED);
  assert.deepEqual(router.readState(7, SEARCH_URL), {
    navigationVersion: 0,
    completedFetches: []
  });
});

test("trade page state is reset when the SPA changes the URL", () => {
  const router = createTradePageEventRouter({ sendMessage: () => {} });

  router.handleCommitted({ tabId: 7, frameId: 0, documentId: "doc-a", url: SEARCH_URL });
  router.handleFetchCompleted({
    tabId: 7,
    frameId: 0,
    documentId: "doc-a",
    url: FETCH_URL
  });
  router.handleHistoryStateUpdated({
    tabId: 7,
    frameId: 0,
    documentId: "doc-a",
    url: NEXT_SEARCH_URL
  });

  assert.deepEqual(router.readState(7, NEXT_SEARCH_URL), {
    navigationVersion: 1,
    completedFetches: []
  });
});
