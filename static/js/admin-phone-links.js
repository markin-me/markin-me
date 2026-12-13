(function () {
  'use strict';

  function number(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (digits.length === 10) digits = '7' + digits;
    if (digits.length === 11 && digits[0] === '8') digits = '7' + digits.slice(1);
    return digits.length >= 7 && digits.length <= 15 ? '+' + digits : '';
  }

  function escape(value) {
    return String(value || '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  }

  function html(value, text, className, tag) {
    const phone = number(value);
    const label = escape(text == null ? value : text);
    if (!phone) return label;
    const element = tag === 'span' ? 'span' : 'a';
    const attributes = element === 'a' ? `href="tel:${phone}"` : `role="link" tabindex="0" data-dial-phone="${phone}"`;
    return `<${element} class="admin-phone-link ${escape(className)}" ${attributes} aria-label="Позвонить: ${escape(text == null ? value : text)}">${label}</${element}>`;
  }

  function set(element, value) {
    if (!element) return;
    const phone = number(value);
    element.classList.toggle('admin-phone-link', !!phone);
    if (element.tagName === 'A') {
      if (phone) element.setAttribute('href', 'tel:' + phone);
      else element.removeAttribute('href');
    } else {
      if (phone) {
        element.setAttribute('data-dial-phone', phone);
        element.setAttribute('role', 'link');
        element.setAttribute('tabindex', '0');
      } else {
        ['data-dial-phone', 'role', 'tabindex'].forEach(attribute => element.removeAttribute(attribute));
      }
    }
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('[data-dial-phone], a[href^="tel:"]');
    if (!link) return;
    event.stopPropagation();
    if (link.hasAttribute('data-dial-phone')) {
      event.preventDefault();
      window.location.href = 'tel:' + link.getAttribute('data-dial-phone');
    }
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const link = event.target.closest('[data-dial-phone], a[href^="tel:"]');
    if (!link) return;
    event.stopPropagation();
    if (link.hasAttribute('data-dial-phone') || event.key === ' ') {
      event.preventDefault();
      link.click();
    }
  }, true);

  window.AdminPhoneLinks = { number, html, set };
})();
