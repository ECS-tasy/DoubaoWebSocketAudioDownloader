// Background script to handle debugger and audio capture

// Open Side Panel on icon click
chrome.action.onClicked.addListener((tab) => {
  // Opens the side panel in the current window
  chrome.sidePanel.open({ windowId: tab.windowId });
});

let attachedTabId = null;
let capturedChunks = [];
let totalBytes = 0;

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.command === "start") {
    startCapture(request.tabId)
      .then(() => sendResponse({ status: "started" }))
      .catch(err => sendResponse({ status: "error", message: err.message }));
    return true; // Async response
  } else if (request.command === "stop") {
    stopCapture()
      .then(() => sendResponse({ status: "stopped", chunks: capturedChunks, totalBytes: totalBytes }))
      .catch(err => sendResponse({ status: "error", message: err.message }));
    return true;
  } else if (request.command === "getStatus") {
    sendResponse({ 
      attached: !!attachedTabId, 
      bytes: totalBytes 
    });
  }
});

async function startCapture(tabId) {
  if (attachedTabId) {
    await stopCapture();
  }

  attachedTabId = tabId;
  capturedChunks = [];
  totalBytes = 0;

  // Attach debugger
  await chrome.debugger.attach({ tabId: tabId }, "1.3");
  
  // Enable Network domain
  await chrome.debugger.sendCommand({ tabId: tabId }, "Network.enable");

  // Listen for debugger events
  chrome.debugger.onEvent.addListener(onDebuggerEvent);
}

async function stopCapture() {
  if (attachedTabId) {
    try {
      await chrome.debugger.detach({ tabId: attachedTabId });
    } catch (e) {
      // Ignore if already detached
    }
    chrome.debugger.onEvent.removeListener(onDebuggerEvent);
    attachedTabId = null;
  }
}

function onDebuggerEvent(source, method, params) {
  if (source.tabId !== attachedTabId) return;

  if (method === "Network.webSocketFrameReceived") {
    const payload = params.response.payloadData;
    
    // Check if it's binary data (usually base64 encoded in CDP)
    // CDP sends binary frames as base64 string if opcode is binary (2)
    // But sometimes it's just a string.
    // Doubao audio is likely binary.
    
    // params.response.opcode: 1 (Text), 2 (Binary)
    if (params.response.opcode === 2) {
      // It's binary, payloadData is base64
      const binaryString = atob(payload);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      
      // Filter small control frames (like the Python script did)
      if (len > 100) {
        capturedChunks.push(Array.from(bytes)); // Store as array for messaging
        totalBytes += len;
        
        // Notify popup to update UI
        chrome.runtime.sendMessage({ 
          type: "progress", 
          bytes: totalBytes 
        });
      }
    }
  }
}
