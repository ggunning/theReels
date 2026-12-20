// iPhones and iPads never offer to install a site, so the player explains how.
// Only shown there, only in the browser (not in the installed app), and not
// again for a while once it has been closed.
(() => {
  'use strict';

  const STORE_KEY = 'reels.install-closed';
  const QUIET_DAYS = 30;

  const ua = navigator.userAgent;
  const isIos = /iP(hone|ad|od)/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPads say they're Macs
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

  function closedRecently() {
    try { return Date.now() - Number(localStorage.getItem(STORE_KEY)) < QUIET_DAYS * 864e5; } catch { return false; }
  }

  const prompt = document.getElementById('install');
  if (!isIos || installed || closedRecently()) return;

  // Browsers inside other apps (Facebook, Instagram ...) can't add to the Home Screen.
  const insideOtherApp = !/Safari\//.test(ua);
  document.getElementById('install-how').hidden = insideOtherApp;
  document.getElementById('install-safari').hidden = !insideOtherApp;

  document.getElementById('install-close').addEventListener('click', () => {
    prompt.hidden = true;
    try { localStorage.setItem(STORE_KEY, String(Date.now())); } catch { /* it'll ask again */ }
  });
  prompt.hidden = false;
})();
