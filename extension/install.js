// Dynamic rules persist across restarts. Only installation/update needs JS.
chrome.runtime.onInstalled.addListener(() => {
  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      condition: {
        resourceTypes: ["main_frame"],
        requestMethods: ["get"],
        isUrlFilterCaseSensitive: true,
        regexFilter: "^(https?://[^/?#@]+/([^?#]*/)?index\\.wasm(\\?[^#]*)?)(#.*)?$",
      },
      action: {
        type: "redirect",
        redirect: { regexSubstitution: chrome.runtime.getURL("viewer.html") + "#\\1" },
      },
    }],
  });
});
