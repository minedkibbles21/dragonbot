// Adaptive site navigation & progressive form validation
(() => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // Conditionally load popover polyfill only if unsupported
  if (typeof HTMLElement !== 'undefined' && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
    import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
  }

  const header = document.querySelector('.site-header');
  const inner = header?.querySelector('.header-inner');
  const menu = header?.querySelector('#site-menu');

  if (header && inner && menu) {
    let lastCollapsedWidth = 0;

    const measure = () => {
      const wasWide = header.classList.contains('is-wide');
      const wasOpen = !wasWide && menu.matches(':popover-open');

      if (!wasWide && inner.clientWidth <= lastCollapsedWidth) return;

      header.classList.add('is-measuring');
      header.classList.add('is-wide');
      menu.removeAttribute('popover');

      const fits = inner.scrollWidth <= inner.clientWidth;

      if (fits) {
        lastCollapsedWidth = 0;
      } else {
        header.classList.remove('is-wide');
        menu.setAttribute('popover', 'auto');
        lastCollapsedWidth = inner.clientWidth;
        if (wasOpen && typeof menu.showPopover === 'function') {
          try { menu.showPopover(); } catch {}
        }
      }

      requestAnimationFrame(() => header.classList.remove('is-measuring'));
    };

    const ro = new ResizeObserver(measure);
    ro.observe(inner);
    ro.observe(menu);
    measure();
  }

  // Accessible validation for blacklist Discord ID form
  const blForm = document.getElementById('blacklist-form');
  if (blForm) {
    const targetInput = document.getElementById('targetId');
    const help = document.getElementById('targetId-help');

    const validateId = () => {
      if (!targetInput) return true;
      const val = targetInput.value.trim();
      const valid = /^\d{17,20}$/.test(val);
      targetInput.setCustomValidity(valid ? '' : 'Enter a 17 to 20 digit Discord User or Role ID.');
      targetInput.setAttribute('aria-invalid', String(!valid));
      if (help) {
        help.textContent = valid ? '17 to 20 digit numeric Discord ID.' : 'Enter a valid 17 to 20 digit Discord User or Role ID.';
        help.classList.toggle('is-error', !valid);
      }
      return valid;
    };

    if (targetInput) {
      let touched = false;
      targetInput.addEventListener('blur', () => {
        touched = true;
        validateId();
      });
      targetInput.addEventListener('input', () => {
        if (touched) validateId();
        else {
          targetInput.setCustomValidity('');
          targetInput.removeAttribute('aria-invalid');
          if (help) help.classList.remove('is-error');
        }
      });
    }

    blForm.addEventListener('submit', (e) => {
      if (!validateId()) {
        e.preventDefault();
        targetInput?.focus();
        return;
      }
      const btn = blForm.querySelector('button[type="submit"]');
      if (btn) {
        btn.setAttribute('aria-busy', 'true');
        btn.disabled = true;
      }
    });
  }
})();
