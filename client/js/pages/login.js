(function () {
  'use strict';

  const tabRegister = document.getElementById('tabRegister');
  const tabLogin = document.getElementById('tabLogin');
  const formTitle = document.getElementById('formTitle');
  const formSub = document.getElementById('formSub');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const footNotePrompt = document.getElementById('footNotePrompt');
  const footNoteLink = document.getElementById('footNoteLink');
  const errorMsg = document.getElementById('errorMsg');
  const regErrorMsg = document.getElementById('regErrorMsg');

  let loginSubmitting = false;
  let registerSubmitting = false;

  function setMode(mode) {
    if (mode === 'register') {
      tabRegister.classList.add('active');
      tabRegister.setAttribute('aria-selected', 'true');
      tabLogin.classList.remove('active');
      tabLogin.setAttribute('aria-selected', 'false');

      formTitle.textContent = 'Create your workspace';
      formSub.textContent = 'Register your organization to start tracking assets.';

      loginForm.style.display = 'none';
      registerForm.style.display = 'block';

      footNotePrompt.textContent = 'Already have a workspace?';
      footNoteLink.textContent = 'Sign in';
      footNoteLink.setAttribute('href', '#signin');
    } else {
      tabLogin.classList.add('active');
      tabLogin.setAttribute('aria-selected', 'true');
      tabRegister.classList.remove('active');
      tabRegister.setAttribute('aria-selected', 'false');

      formTitle.textContent = 'Sign in to your workspace';
      formSub.textContent = 'Enter your credentials to access MyAsset.';

      registerForm.style.display = 'none';
      loginForm.style.display = 'block';

      footNotePrompt.textContent = "Don't have a workspace?";
      footNoteLink.textContent = 'Register your company';
      footNoteLink.setAttribute('href', '#register');
    }
    errorMsg.style.display = 'none';
    errorMsg.textContent = '';
    regErrorMsg.style.display = 'none';
    regErrorMsg.textContent = '';
  }

  tabRegister.addEventListener('click', function () { setMode('register'); });
  tabLogin.addEventListener('click', function () { setMode('login'); });
  footNoteLink.addEventListener('click', function (e) {
    e.preventDefault();
    setMode(tabRegister.classList.contains('active') ? 'login' : 'register');
  });

  const urlParams = new URLSearchParams(window.location.search);
  let registrationEnabled = true;

  fetch('/api/v1/auth/config')
    .then(function (r) { return r.ok ? r.json() : { registrationEnabled: true }; })
    .then(function (cfg) {
      if (cfg && cfg.registrationEnabled === false) {
        registrationEnabled = false;
        const tabsEl = document.querySelector('.tabs');
        const dividerEl = document.querySelector('.divider');
        const footNoteEl = document.getElementById('footNote');
        if (tabsEl) tabsEl.style.display = 'none';
        if (dividerEl) dividerEl.style.display = 'none';
        if (footNoteEl) footNoteEl.style.display = 'none';
        setMode('login');
      }
    })
    .catch(function () {});

  if (registrationEnabled && (window.location.hash === '#register' || urlParams.get('tab') === 'register')) {
    setMode('register');
  }

  loginForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (loginSubmitting) return;
    loginSubmitting = true;

    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const loginBtn = document.getElementById('loginBtn');

    errorMsg.style.display = 'none';
    errorMsg.textContent = '';
    loginBtn.disabled = true;
    loginBtn.textContent = 'Signing in...';

    try {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Login failed');
      const roleName = data.user && (data.user.role_name || data.user.role);
      window.location.href = (window.MyAsset && window.MyAsset.getLandingPage) ? window.MyAsset.getLandingPage(roleName) : '/pages/overview.html';
    } catch (err) {
      errorMsg.textContent = err.message;
      errorMsg.style.display = 'block';
      loginSubmitting = false;
      loginBtn.disabled = false;
      loginBtn.textContent = 'Sign in';
    }
  });

  registerForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (registerSubmitting) return;

    const companyName = document.getElementById('regCompanyName').value.trim();
    const firstName = document.getElementById('regFirstName').value.trim();
    const lastName = document.getElementById('regLastName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;
    const registerBtn = document.getElementById('registerBtn');

    regErrorMsg.style.display = 'none';
    regErrorMsg.textContent = '';

    if (password.length < 12) {
      regErrorMsg.textContent = 'Password must be at least 12 characters.';
      regErrorMsg.style.display = 'block';
      return;
    }

    registerSubmitting = true;
    registerBtn.disabled = true;
    registerBtn.textContent = 'Creating workspace...';

    try {
      const response = await fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: companyName,
          firstName: firstName,
          lastName: lastName,
          email: email,
          password: password
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Registration failed');
      window.location.href = '/pages/overview.html';
    } catch (err) {
      regErrorMsg.textContent = err.message;
      regErrorMsg.style.display = 'block';
      registerSubmitting = false;
      registerBtn.disabled = false;
      registerBtn.textContent = 'Create workspace';
    }
  });
})();
