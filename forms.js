// Posts the contact form and the newsletter form to /api/forms.
// The webhook URL stays on the server.
// Spam protection loads only on pages that already include a form.
(function () {
  var SUCCESS = {
    contact: "Thanks! We'll be in touch soon.",
    newsletter: "Almost done! Check your inbox to confirm your email."
  };
  var FALLBACK = 'If this form does not send, call (412) 998-8404 and we will help you.';
  var TOKEN_REFRESH_MS = 90 * 60 * 1000;
  var TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

  var forms = document.querySelectorAll('form[data-form-type]');
  if (!forms.length) return;

  var protection = {
    token: '',
    issuedAt: 0,
    siteKey: '',
    ready: false,
    failed: false
  };
  var widgets = [];

  Array.prototype.forEach.call(forms, function (form) {
    prepareForm(form);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submitForm(form);
    });
  });

  loadProtection();

  function prepareForm(form) {
    var slot = document.createElement('div');
    slot.className = 'turnstile-slot';
    slot.setAttribute('data-turnstile', '');
    var status = form.querySelector('[data-form-status]');
    if (status) form.insertBefore(slot, status);
    else form.appendChild(slot);

    var fallback = document.createElement('p');
    fallback.className = 'form-fallback';
    fallback.setAttribute('data-form-fallback', '');
    fallback.hidden = true;
    fallback.innerHTML = 'If this form does not send, call <a href="tel:412-998-8404">(412) 998-8404</a> and we will help you.';
    if (status) form.insertBefore(fallback, status);
    else form.appendChild(fallback);
  }

  function loadProtection() {
    fetch('/api/form-token', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = {};
        try { json = text ? JSON.parse(text) : {}; } catch (err) { json = {}; }
        return { ok: res.ok, json: json };
      });
    }).then(function (result) {
      if (!result.ok || !result.json || !result.json.token) {
        markProtectionFailed();
        return;
      }
      protection.token = String(result.json.token);
      protection.issuedAt = Date.now();
      protection.siteKey = result.json.turnstileSiteKey ? String(result.json.turnstileSiteKey) : '';
      if (!protection.siteKey) {
        protection.ready = true;
        return;
      }
      return loadTurnstile().then(function () {
        renderWidgets();
        protection.ready = true;
      });
    }).catch(function () {
      markProtectionFailed();
    });
  }

  function loadTurnstile() {
    return new Promise(function (resolve, reject) {
      if (window.turnstile && typeof window.turnstile.render === 'function') {
        resolve();
        return;
      }
      var existing = document.querySelector('script[data-turnstile-script]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', function () { reject(new Error('turnstile')); });
        return;
      }
      var script = document.createElement('script');
      script.src = TURNSTILE_SRC;
      script.async = true;
      script.defer = true;
      script.setAttribute('data-turnstile-script', '');
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('turnstile')); };
      document.head.appendChild(script);
    });
  }

  function renderWidgets() {
    widgets = [];
    Array.prototype.forEach.call(forms, function (form, index) {
      var slot = form.querySelector('[data-turnstile]');
      if (!slot || !window.turnstile) return;
      slot.id = slot.id || ('turnstile-slot-' + index);
      var widgetId = window.turnstile.render(slot, {
        sitekey: protection.siteKey,
        theme: 'light',
        size: 'flexible',
        appearance: 'interaction-only',
        'error-callback': function () {
          showFallback(form);
        },
        'expired-callback': function () {
          if (window.turnstile) window.turnstile.reset(widgetId);
        }
      });
      widgets.push({ form: form, id: widgetId });
    });
  }

  function widgetFor(form) {
    for (var i = 0; i < widgets.length; i++) {
      if (widgets[i].form === form) return widgets[i];
    }
    return null;
  }

  function turnstileResponse(form) {
    if (!protection.siteKey) return '';
    var widget = widgetFor(form);
    if (!widget || !window.turnstile) return '';
    try {
      return String(window.turnstile.getResponse(widget.id) || '');
    } catch (err) {
      return '';
    }
  }

  function resetTurnstile(form) {
    var widget = widgetFor(form);
    if (!widget || !window.turnstile) return;
    try { window.turnstile.reset(widget.id); } catch (err) {}
  }

  function refreshTokenIfNeeded() {
    if (!protection.token) return Promise.resolve();
    if (Date.now() - protection.issuedAt < TOKEN_REFRESH_MS) return Promise.resolve();
    return fetch('/api/form-token', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    }).then(function (res) {
      return res.json();
    }).then(function (json) {
      if (json && json.token) {
        protection.token = String(json.token);
        protection.issuedAt = Date.now();
      }
    }).catch(function () {});
  }

  function waitForProtection() {
    if (protection.ready || protection.failed) return Promise.resolve();
    return new Promise(function (resolve) {
      var started = Date.now();
      var timer = setInterval(function () {
        if (protection.ready || protection.failed || Date.now() - started > 8000) {
          clearInterval(timer);
          resolve();
        }
      }, 50);
    });
  }

  function waitForTurnstileToken(form) {
    if (!protection.siteKey) return Promise.resolve('');
    var existing = turnstileResponse(form);
    if (existing) return Promise.resolve(existing);
    return new Promise(function (resolve) {
      var started = Date.now();
      var timer = setInterval(function () {
        var token = turnstileResponse(form);
        if (token || Date.now() - started > 8000) {
          clearInterval(timer);
          resolve(token);
        }
      }, 50);
    });
  }

  function submitForm(form) {
    if (form.getAttribute('aria-busy') === 'true') return;
    var type = form.getAttribute('data-form-type');
    var status = form.querySelector('[data-form-status]');
    var button = form.querySelector('[type="submit"]');
    var label = button ? (button.getAttribute('data-label') || button.textContent) : '';
    if (button && !button.getAttribute('data-label')) button.setAttribute('data-label', label);

    var data = new FormData(form);
    var body = {
      form_type: type,
      first_name: field(data, 'first_name') || field(data, 'first'),
      last_name: field(data, 'last_name') || field(data, 'last'),
      name: field(data, 'name'),
      email: field(data, 'email'),
      phone: field(data, 'phone'),
      message: field(data, 'message'),
      company_website: field(data, 'company_website'),
      page_url: window.location.href
    };

    form.setAttribute('aria-busy', 'true');
    if (button) {
      button.disabled = true;
      button.textContent = 'Sending...';
    }
    setStatus(status, 'Sending...');

    waitForProtection().then(function () {
      return refreshTokenIfNeeded();
    }).then(function () {
      return waitForTurnstileToken(form);
    }).then(function (turnstileToken) {
      if (!protection.token) {
        throw new Error('protection');
      }
      if (protection.siteKey && !turnstileToken) {
        throw new Error('turnstile');
      }
      body.token = protection.token;
      if (turnstileToken) body.turnstile_token = turnstileToken;
      return fetch('/api/forms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(body)
      });
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = {};
        try { json = text ? JSON.parse(text) : {}; } catch (err) { json = {}; }
        return { ok: res.ok, json: json };
      });
    }).then(function (result) {
      if (!result.ok) {
        var error = result.json && result.json.error
          ? String(result.json.error).slice(0, 300)
          : 'Something went wrong. Please try again.';
        setStatus(status, error);
        markInvalid(form, error);
        showFallback(form);
        resetTurnstile(form);
        focusStatus(status);
        return;
      }
      form.reset();
      setStatus(status, (result.json && result.json.message) || SUCCESS[type] || SUCCESS.contact);
      clearInvalid(form);
      hideFallback(form);
      resetTurnstile(form);
      focusStatus(status);
    }).catch(function () {
      setStatus(status, FALLBACK);
      showFallback(form);
      resetTurnstile(form);
      focusStatus(status);
    }).then(function () {
      form.removeAttribute('aria-busy');
      if (button) {
        button.disabled = false;
        button.textContent = label;
      }
    });
  }

  function field(data, name) {
    var value = data.get(name);
    return value == null ? '' : String(value);
  }

  function setStatus(status, text) {
    if (!status) return;
    status.textContent = text;
  }

  function focusStatus(status) {
    if (!status) return;
    status.setAttribute('tabindex', '-1');
    status.focus();
  }

  function markInvalid(form, error) {
    clearInvalid(form);
    var email = form.querySelector('[name="email"]');
    if (email && /email/i.test(error)) email.setAttribute('aria-invalid', 'true');
    if (/name/i.test(error)) {
      var name = form.querySelector('[name="first_name"], [name="first"], [name="name"]');
      if (name) name.setAttribute('aria-invalid', 'true');
    }
  }

  function clearInvalid(form) {
    var fields = form.querySelectorAll('[aria-invalid]');
    Array.prototype.forEach.call(fields, function (field) {
      field.removeAttribute('aria-invalid');
    });
  }

  function markProtectionFailed() {
    protection.failed = true;
    Array.prototype.forEach.call(forms, function (form) {
      showFallback(form);
    });
  }

  function showFallback(form) {
    var fallback = form.querySelector('[data-form-fallback]');
    if (fallback) fallback.hidden = false;
  }

  function hideFallback(form) {
    var fallback = form.querySelector('[data-form-fallback]');
    if (fallback) fallback.hidden = true;
  }
})();
