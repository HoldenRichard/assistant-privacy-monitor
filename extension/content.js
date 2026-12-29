// content.js — AssIstant Privacy Monitor Content Script
// Runs in page context at document_idle. Detects page-level signals
// (permission requests, canvas fingerprinting attempts, localStorage abuse)
// and forwards them to the service worker.

(function () {
  'use strict';

  // Already injected guard (SPA navigation can re-run scripts)
  if (window.__assistantContentLoaded) return;
  window.__assistantContentLoaded = true;

  // ── Signals detected on this page ────────────────────────────────────────
  const signals = {
    canvasFingerprint: false,
    audioFingerprint: false,
    webRTCLeak: false,
    batteryAPI: false,
    geolocationRequest: false,
    notificationRequest: false,
    cameraRequest: false,
    micRequest: false,
    storageAbuse: false,   // >50 localStorage keys
  };

  // ── Canvas fingerprinting detection ──────────────────────────────────────
  // Wrap CanvasRenderingContext2D.getImageData and toDataURL
  try {
    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      signals.canvasFingerprint = true;
      return origGetImageData.apply(this, args);
    };

    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      // Only flag if called on a small hidden canvas (fingerprint pattern)
      if (this.width <= 500 && this.height <= 200) {
        signals.canvasFingerprint = true;
      }
      return origToDataURL.apply(this, args);
    };

    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (this.width <= 500 && this.height <= 200) {
        signals.canvasFingerprint = true;
      }
      return origToBlob.apply(this, args);
    };
  } catch (_) {}

  // ── Audio fingerprinting detection ────────────────────────────────────────
  try {
    const origGetChannelData = AudioBuffer.prototype.getChannelData;
    AudioBuffer.prototype.getChannelData = function (...args) {
      signals.audioFingerprint = true;
      return origGetChannelData.apply(this, args);
    };
  } catch (_) {}

  // ── Battery API detection ─────────────────────────────────────────────────
  try {
    if (navigator.getBattery) {
      const origGetBattery = navigator.getBattery.bind(navigator);
      navigator.getBattery = function () {
        signals.batteryAPI = true;
        return origGetBattery();
      };
    }
  } catch (_) {}

  // ── WebRTC leak detection ─────────────────────────────────────────────────
  try {
    const origRTCPC = window.RTCPeerConnection;
    if (origRTCPC) {
      window.RTCPeerConnection = function (...args) {
        signals.webRTCLeak = true;
        return new origRTCPC(...args);
      };
      Object.assign(window.RTCPeerConnection, origRTCPC);
    }
  } catch (_) {}

  // ── localStorage abuse detection ──────────────────────────────────────────
  try {
    const keyCount = localStorage.length;
    if (keyCount > 50) signals.storageAbuse = true;
  } catch (_) {}

  // ── Permission request detection ──────────────────────────────────────────
  try {
    const origQuery = navigator.permissions && navigator.permissions.query;
    if (origQuery) {
      navigator.permissions.query = function (desc) {
        if (desc && desc.name === 'geolocation') signals.geolocationRequest = true;
        if (desc && desc.name === 'notifications') signals.notificationRequest = true;
        if (desc && desc.name === 'camera') signals.cameraRequest = true;
        if (desc && desc.name === 'microphone') signals.micRequest = true;
        return origQuery.call(navigator.permissions, desc);
      };
    }

    const origGetCurrentPosition = navigator.geolocation && navigator.geolocation.getCurrentPosition;
    if (origGetCurrentPosition) {
      navigator.geolocation.getCurrentPosition = function (...args) {
        signals.geolocationRequest = true;
        return origGetCurrentPosition.apply(navigator.geolocation, args);
      };
    }
  } catch (_) {}

  // ── Send signals to background ────────────────────────────────────────────
  // Wait for page to settle, then send a summary of detected signals
  function sendSignals() {
    const detected = Object.entries(signals)
      .filter(([, v]) => v)
      .map(([k]) => k);

    if (detected.length === 0) return;

    chrome.runtime.sendMessage({
      type: 'PAGE_SIGNALS',
      signals: detected,
      url: location.href,
      title: document.title,
    }).catch(() => {}); // background may not be ready — ignore
  }

  // Send once after 5s (give trackers time to init)
  setTimeout(sendSignals, 5000);
  // Also send on unload in case page navigates away
  window.addEventListener('beforeunload', sendSignals, { once: true });

})();
