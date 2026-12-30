// Posts the contact form and the newsletter form to /api/forms.
// The webhook URL stays on the server.
(function () {
  var SUCCESS = {
    contact: "Thanks! We'll be in touch soon.",
    newsletter: "Almost done! Check your inbox to confirm your email."
  };

  var forms = document.querySelectorAll('form[data-form-type]');
  Array.prototype.forEach.call(forms, function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      submitForm(form);
    });
  });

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

    fetch('/api/forms', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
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
        focusStatus(status);
        return;
      }
      form.reset();
      setStatus(status, (result.json && result.json.message) || SUCCESS[type] || SUCCESS.contact);
      clearInvalid(form);
      focusStatus(status);
    }).catch(function () {
      setStatus(status, 'Something went wrong. Please try again.');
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
})();
