document.addEventListener('DOMContentLoaded', () => {
  const btnStart = document.getElementById('btn-start');
  const btnStop = document.getElementById('btn-stop');
  const statusSpan = document.getElementById('status');
  const byteCountDiv = document.getElementById('byte-count');
  const formatSelect = document.getElementById('format');

  let currentTabId = null;

  // Get current tab
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    currentTabId = tabs[0].id;
    checkStatus();
  });

  // Check if already recording
  function checkStatus() {
    chrome.runtime.sendMessage({ command: "getStatus" }, (response) => {
      if (response && response.attached) {
        setUIState(true);
        updateBytes(response.bytes);
      } else {
        setUIState(false);
      }
    });
  }

  // Listen for progress updates
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "progress") {
      updateBytes(message.bytes);
    }
  });

  function updateBytes(bytes) {
    const kb = (bytes / 1024).toFixed(2);
    byteCountDiv.textContent = `Captured: ${kb} KB`;
  }

  function setUIState(isRecording) {
    if (isRecording) {
      btnStart.disabled = true;
      btnStop.disabled = false;
      statusSpan.textContent = "Listening...";
      statusSpan.className = "status-text status-active";
    } else {
      btnStart.disabled = false;
      btnStop.disabled = true;
      statusSpan.textContent = "Ready";
      statusSpan.className = "status-text";
    }
  }

  btnStart.addEventListener('click', () => {
    chrome.runtime.sendMessage({ command: "start", tabId: currentTabId }, (response) => {
      if (response.status === "started") {
        setUIState(true);
        updateBytes(0);
      } else {
        alert("Error starting: " + response.message);
      }
    });
  });

  btnStop.addEventListener('click', () => {
    chrome.runtime.sendMessage({ command: "stop" }, async (response) => {
      if (response.status === "stopped") {
        setUIState(false);
        const chunks = response.chunks;
        if (!chunks || chunks.length === 0) {
          alert("No audio data captured!");
          return;
        }

        // Reconstruct Uint8Array
        const totalLen = chunks.reduce((acc, chunk) => acc + chunk.length, 0);
        const combined = new Uint8Array(totalLen);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.length;
        }

        const format = formatSelect.value;
        await saveFile(combined, format);
      }
    });
  });

  async function saveFile(data, format) {
    let blob;
    
    // Generate a safe filename: doubao_20251219_103000
    const now = new Date();
    const timestamp = now.getFullYear() +
        String(now.getMonth() + 1).padStart(2, '0') +
        String(now.getDate()).padStart(2, '0') + '_' +
        String(now.getHours()).padStart(2, '0') +
        String(now.getMinutes()).padStart(2, '0') +
        String(now.getSeconds()).padStart(2, '0');
        
    let filename = `doubao_${timestamp}`;

    if (format === 'wav') {
      try {
        statusSpan.textContent = "Transcoding...";
        const wavBuffer = await convertToWav(data);
        blob = new Blob([wavBuffer], { type: 'audio/wav' });
        filename += ".wav";
      } catch (e) {
        alert("Transcoding failed: " + e.message + "\nSaving as AAC instead.");
        blob = new Blob([data], { type: 'audio/aac' });
        filename += ".aac";
      }
    } else if (format === 'mp3') {
      try {
        statusSpan.textContent = "Transcoding to MP3...";
        const mp3Blob = await convertToMp3(data);
        blob = mp3Blob;
        filename += ".mp3";
      } catch (e) {
        console.error(e);
        alert("Transcoding failed: " + e.message + "\nSaving as AAC instead.");
        blob = new Blob([data], { type: 'audio/aac' });
        filename += ".aac";
      }
    } else if (format === 'bin') {
      blob = new Blob([data], { type: 'application/octet-stream' });
      filename += ".bin";
    } else {
      // Default AAC
      blob = new Blob([data], { type: 'audio/aac' });
      filename += ".aac";
    }

    const url = URL.createObjectURL(blob);
    
    // 强制使用 <a> 标签下载，这通常能更好地控制文件名
    // 这种方式比 chrome.downloads API 在处理 Blob URL 重命名时更可靠
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = filename; // 关键：这里设置文件名
    document.body.appendChild(a);
    
    a.click();
    
    setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        statusSpan.textContent = "Saved!";
        setTimeout(() => { statusSpan.textContent = "Ready"; }, 2000);
    }, 100);

    /* 
    // 旧的 chrome.downloads 方式（暂时注释掉，因为在某些环境下无法重命名 Blob）
    chrome.downloads.download({
      url: url,
      filename: filename,
      saveAs: true,
      conflictAction: 'uniquify'
    }, (downloadId) => { ... });
    */
  }

  async function convertToWav(aacData) {
    // We need to decode the AAC data using Web Audio API
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    
    // decodeAudioData requires an ArrayBuffer of a complete file (or at least valid frames)
    // Since we have raw AAC frames concatenated, it usually works as a file.
    const audioBuffer = await audioCtx.decodeAudioData(aacData.buffer);
    
    // Use the helper from wav-encoder.js (we need to load it or include it)
    // Since popup.js is a module or script, we need to make sure audioBufferToWav is available.
    // For simplicity in this extension structure, I'll assume audioBufferToWav is globally available 
    // by including wav-encoder.js in popup.html before popup.js
    
    // Note: In popup.html I included popup.js. I should include wav-encoder.js first.
    return audioBufferToWav(audioBuffer);
  }

  async function convertToMp3(aacData) {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await audioCtx.decodeAudioData(aacData.buffer);
    
    const channels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate;
    const mp3encoder = new lamejs.Mp3Encoder(channels, sampleRate, 128);
    
    const mp3Data = [];
    
    // Get samples for each channel
    const left = audioBuffer.getChannelData(0);
    const right = channels > 1 ? audioBuffer.getChannelData(1) : left;
    
    // Convert float samples to Int16
    const sampleBlockSize = 1152;
    const length = left.length;
    
    for (let i = 0; i < length; i += sampleBlockSize) {
      const leftChunk = left.subarray(i, i + sampleBlockSize);
      const rightChunk = right.subarray(i, i + sampleBlockSize);
      
      const leftInt16 = new Int16Array(leftChunk.length);
      const rightInt16 = new Int16Array(rightChunk.length);
      
      for (let j = 0; j < leftChunk.length; j++) {
        // Convert float [-1, 1] to int16 [-32768, 32767]
        // Clamp values to avoid overflow
        const l = Math.max(-1, Math.min(1, leftChunk[j]));
        const r = Math.max(-1, Math.min(1, rightChunk[j]));
        leftInt16[j] = l < 0 ? l * 0x8000 : l * 0x7FFF;
        rightInt16[j] = r < 0 ? r * 0x8000 : r * 0x7FFF;
      }
      
      const mp3buf = mp3encoder.encodeBuffer(leftInt16, rightInt16);
      if (mp3buf.length > 0) {
        mp3Data.push(mp3buf);
      }
    }
    
    const mp3buf = mp3encoder.flush();
    if (mp3buf.length > 0) {
      mp3Data.push(mp3buf);
    }
    
    return new Blob(mp3Data, { type: 'audio/mp3' });
  }
});
