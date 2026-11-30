（() => {
  'use strict';

  const escapeHtml = (str) =>
    String(str).replace(/[&<>"']/g, (ch) => {
      const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      };
      return map[ch];
    });

  const getClientId = () => {
    let id = sessionStorage.getItem('lighthouse_client_id');
    if (!id) {
      id =
        (crypto.randomUUID && crypto.randomUUID()) ||
        `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem('lighthouse_client_id', id);
    }
    return id;
  };

  const CLIENT_ID = getClientId();
  const SHORT_TAG = CLIENT_ID.slice(-4).toUpperCase();

  // ---------------------------------------------------------------------------
  // Navigation, Reading Progress & Scroll Spy
  // ---------------------------------------------------------------------------
  const navToggle = document.getElementById('navToggle');
  const siteNav = document.getElementById('siteNav');
  const progressBar = document.getElementById('readingProgress');
  const navLinks = Array.from(document.querySelectorAll('.site-nav a'));

  navToggle?.addEventListener('click', () => {
    const isOpen = siteNav.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(isOpen));
  });

  navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      siteNav.classList.remove('open');
      navToggle?.setAttribute('aria-expanded', 'false');
    });
  });
