async function maskOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.map(({ id }) =>
      chrome.scripting.executeScript({
        target: { tabId: id, allFrames: true },
        files: ["mask.js"],
        injectImmediately: true,
      }),
    ),
  );
}
globalThis.maskOpenTabs = maskOpenTabs;
