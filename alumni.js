/* ========================================================
   CCL CONNECT — Alumni Interactive System (alumni.js)
   Handles modals, search filters, accordion, and Firebase Auth UI wiring
   ======================================================== */

document.addEventListener('DOMContentLoaded', function () {
  // ─── MODAL CONTROLLERS ───
  const reminderModal = document.getElementById('reminderModal');
  const registerModal = document.getElementById('registerModal');

  let selectedTrack = 'alumni';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function waitForAuthModule(timeoutMs = 5000) {
    if (window.CCL_AUTH) return Promise.resolve(window.CCL_AUTH);
    return new Promise((resolve) => {
      let settled = false;
      const onReady = () => {
        if (settled) return;
        settled = true;
        resolve(window.CCL_AUTH);
      };
      window.addEventListener('ccl-auth-ready', onReady, { once: true });
      setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(window.CCL_AUTH || null);
        }
      }, timeoutMs);
    });
  }

  // Open Reminder Modal or open Registration directly
  window.openSignupFlow = function (track) {
    selectedTrack = track || 'alumni';
    const badge = document.getElementById('modalTrackBadge');
    if (badge) {
      badge.textContent = track === 'consultant' ? 'Current Consultant Track' : 'Alumni & Former Consultant';
    }
    const regTrackSelect = document.getElementById('regTrack');
    if (regTrackSelect) {
      regTrackSelect.value = track === 'consultant' ? 'consultant' : 'alumni';
    }
    if (reminderModal) {
      reminderModal.classList.add('open');
    } else if (registerModal) {
      registerModal.classList.add('open');
    }
  };

  // Navigate to dedicated login page
  window.openLoginModal = function () {
    window.location.href = 'login.html';
  };

  // ─── SHOW / HIDE PASSWORD TOGGLE ───
  window.togglePasswordVisibility = function (btn) {
    const wrapper = btn.closest('.password-input-wrapper');
    if (!wrapper) return;
    const input = wrapper.querySelector('input');
    if (!input) return;

    const eyeOpen = btn.querySelector('.eye-open');
    const eyeClosed = btn.querySelector('.eye-closed');

    if (input.type === 'password') {
      input.type = 'text';
      btn.setAttribute('aria-label', 'Hide password');
      if (eyeOpen) eyeOpen.style.display = 'none';
      if (eyeClosed) eyeClosed.style.display = 'block';
    } else {
      input.type = 'password';
      btn.setAttribute('aria-label', 'Show password');
      if (eyeOpen) eyeOpen.style.display = 'block';
      if (eyeClosed) eyeClosed.style.display = 'none';
    }
  };

  // Close All Modals
  window.closeAllModals = function () {
    if (reminderModal) reminderModal.classList.remove('open');
    if (registerModal) registerModal.classList.remove('open');
  };

  // Close on overlay click
  [reminderModal, registerModal].forEach((modal) => {
    if (!modal) return;
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeAllModals();
    });
  });

  // Reminder checkbox toggle
  const reminderCheckbox = document.getElementById('reminderCheckbox');
  const reminderContinueBtn = document.getElementById('reminderContinueBtn');
  if (reminderCheckbox && reminderContinueBtn) {
    reminderCheckbox.addEventListener('change', function () {
      reminderContinueBtn.disabled = !this.checked;
    });

    reminderContinueBtn.addEventListener('click', function () {
      if (!reminderCheckbox.checked) return;
      reminderModal.classList.remove('open');
      if (registerModal) registerModal.classList.add('open');
    });
  }

  // ─── LIVE PASSWORD STRENGTH METER ON SIGNUP ───
  const regPasswordInput = document.getElementById('regPassword');
  if (regPasswordInput) {
    const meter = document.createElement('div');
    meter.id = 'passwordStrengthHints';
    meter.style.cssText = 'margin-top:8px;font-size:12px;display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;color:#6B7280;';
    meter.innerHTML = `
      <span data-check="length">○ 8+ characters</span>
      <span data-check="upper">○ 1 uppercase (A-Z)</span>
      <span data-check="lower">○ 1 lowercase (a-z)</span>
      <span data-check="number">○ 1 number (0-9)</span>
    `;
    const formGroup = regPasswordInput.closest('.modal-form-group');
    if (formGroup) formGroup.appendChild(meter);

    regPasswordInput.addEventListener('input', function () {
      const pw = this.value || '';
      const checks = {
        length: pw.length >= 8,
        upper: /[A-Z]/.test(pw),
        lower: /[a-z]/.test(pw),
        number: /[0-9]/.test(pw)
      };
      Object.entries(checks).forEach(([key, ok]) => {
        const el = meter.querySelector(`[data-check="${key}"]`);
        if (!el) return;
        const label = el.textContent.slice(2);
        el.textContent = (ok ? '✓ ' : '○ ') + label;
        el.style.color = ok ? '#1B6E3A' : '#6B7280';
        el.style.fontWeight = ok ? '600' : '400';
      });
    });
  }

  // ─── REGISTRATION FORM SUBMISSION (Firebase Auth + Firestore) ───
  const registerForm = document.getElementById('registerForm');
  const registerFeedback = document.getElementById('registerFeedback');
  if (registerForm) {
    registerForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      const submitBtn = registerForm.querySelector('button[type="submit"]');
      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating Secure Account...';

      if (registerFeedback) registerFeedback.style.display = 'none';

      const authMod = await waitForAuthModule();
      if (!authMod) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
        if (registerFeedback) {
          registerFeedback.style.display = 'block';
          registerFeedback.innerHTML = `
            <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;margin-top:14px;color:#DC2626;font-size:13px;">
              Authentication service could not initialize. Ensure you are accessing the site over HTTP/HTTPS (not file://).
            </div>
          `;
        }
        return;
      }

      const payload = {
        membershipType: document.getElementById('regTrack') ? document.getElementById('regTrack').value : selectedTrack,
        name: document.getElementById('regName') ? document.getElementById('regName').value.trim() : '',
        email: document.getElementById('regEmail') ? document.getElementById('regEmail').value.trim() : '',
        cohort: document.getElementById('regCohort') ? document.getElementById('regCohort').value.trim() : '',
        gradYear: document.getElementById('regGradYear') ? document.getElementById('regGradYear').value.trim() : '',
        institution: document.getElementById('regOrg') ? document.getElementById('regOrg').value.trim() : '',
        jobRole: document.getElementById('regRole') ? document.getElementById('regRole').value.trim() : '',
        password: document.getElementById('regPassword') ? document.getElementById('regPassword').value : ''
      };

      const res = await authMod.register(payload);

      submitBtn.disabled = false;
      submitBtn.textContent = originalText;

      if (!res.success) {
        if (registerFeedback) {
          registerFeedback.style.display = 'block';
          registerFeedback.innerHTML = `
            <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;margin-top:14px;text-align:left;color:#DC2626;font-size:13px;font-weight:600;">
              ${escapeHtml(res.error)}
            </div>
          `;
        }
        return;
      }

      if (registerFeedback) {
        registerFeedback.style.display = 'block';
        registerFeedback.innerHTML = `
          <div style="background:#EBF7EE;border:1.5px solid #1B6E3A;border-radius:10px;padding:18px;margin-top:16px;text-align:left;">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
              <div style="width:28px;height:28px;border-radius:50%;background:#1B6E3A;color:#FFFFFF;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              </div>
              <h4 style="color:#0D4220;margin:0;font-size:16px;font-weight:700;">Account Created — Verify Your Email</h4>
            </div>
            <p style="color:#2B4535;font-size:13.5px;margin:0 0 10px;line-height:1.5;">
              Thank you, <strong>${escapeHtml(res.name)}</strong>. Two steps remain before you can enter CCL Connect:
            </p>
            <ol style="color:#2B4535;font-size:13px;margin:0 0 14px;padding-left:18px;line-height:1.6;">
              <li>Open the verification email sent to <strong>${escapeHtml(res.email)}</strong> and click the link.</li>
              <li>Wait for an administrator to approve your membership in the CCL registry.</li>
            </ol>
            <div style="display:flex;gap:10px;align-items:center;margin-top:10px;">
              <a href="login.html" class="btn btn-green" style="padding:7px 16px;font-size:12.5px;text-decoration:none;">Go to Login Page →</a>
              <button type="button" class="btn btn-outline" style="padding:7px 14px;font-size:12.5px;" onclick="closeAllModals()">Close</button>
            </div>
          </div>
        `;
        registerForm.reset();
        const hints = document.getElementById('passwordStrengthHints');
        if (hints) {
          hints.querySelectorAll('span').forEach((el) => {
            el.textContent = '○ ' + el.textContent.slice(2);
            el.style.color = '#6B7280';
            el.style.fontWeight = '400';
          });
        }
      }
    });
  }

  // ─── LOGIN FORM SUBMISSION (Strict Firebase Auth + Firestore Approval Gate) ───
  const loginForm = document.getElementById('loginForm');
  const loginFeedback = document.getElementById('loginFeedback');
  if (loginForm) {
    loginForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      const submitBtn = loginForm.querySelector('button[type="submit"]');
      const originalText = submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Authenticating...';

      if (loginFeedback) loginFeedback.style.display = 'none';

      const emailInput = document.getElementById('loginEmail');
      const passInput = document.getElementById('loginPass');
      const keepSignedInInput = document.getElementById('keepSignedIn');
      const email = emailInput ? emailInput.value.trim() : '';
      const pass = passInput ? passInput.value : '';
      const keepSignedIn = keepSignedInInput ? keepSignedInInput.checked : true;

      // Render Animated Rolling Status Box
      if (loginFeedback) {
        loginFeedback.style.display = 'block';
        loginFeedback.innerHTML = `
          <div class="rolling-auth-box">
            <div class="rolling-auth-header">
              <div class="rolling-spinner"></div>
              <div class="rolling-text-group">
                <div class="rolling-title" id="rollingTitle">Verifying credentials...</div>
                <div class="rolling-subtitle" id="rollingSubtitle">Checking email & password against encrypted records</div>
              </div>
            </div>
            <div class="rolling-progress-track">
              <div class="rolling-progress-bar" id="rollingProgressBar" style="width:35%;"></div>
            </div>
            <div class="rolling-steps-row">
              <span class="rolling-step-dot active" id="dot1"></span>
              <span class="rolling-step-dot" id="dot2"></span>
              <span class="rolling-step-dot" id="dot3"></span>
            </div>
          </div>
        `;
      }

      const updateRollingStep = (title, sub, pct, activeDotId) => {
        const titleEl = document.getElementById('rollingTitle');
        const subEl = document.getElementById('rollingSubtitle');
        const barEl = document.getElementById('rollingProgressBar');
        if (titleEl) titleEl.textContent = title;
        if (subEl) subEl.textContent = sub;
        if (barEl) barEl.style.width = pct + '%';
        if (activeDotId) {
          const dot = document.getElementById(activeDotId);
          if (dot) dot.classList.add('active');
        }
      };

      const step2Timer = setTimeout(() => {
        updateRollingStep('Validating membership status...', 'Checking verified role in Cloud Firestore', 70, 'dot2');
      }, 500);

      const authMod = await waitForAuthModule();
      if (!authMod) {
        clearTimeout(step2Timer);
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
        if (loginFeedback) {
          loginFeedback.style.display = 'block';
          loginFeedback.innerHTML = `
            <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;margin-top:14px;text-align:left;color:#DC2626;font-size:13px;font-weight:600;">
              Authentication service unavailable. Please run the app on a web server (HTTP/HTTPS) and refresh.
            </div>
          `;
        }
        return;
      }

      const authRes = await authMod.login(email, pass, window.currentLoginMode || 'member', keepSignedIn);
      clearTimeout(step2Timer);

      if (!authRes.success) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
        if (loginFeedback) {
          loginFeedback.style.display = 'block';
          const showResend = authRes.code === 'email-not-verified';
          loginFeedback.innerHTML = `
            <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;margin-top:14px;text-align:left;">
              <div style="color:#DC2626;font-weight:600;font-size:13px;display:flex;align-items:flex-start;gap:8px;line-height:1.45;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;margin-top:1px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                <span>${escapeHtml(authRes.error)}</span>
              </div>
              ${showResend ? `
                <div style="margin-top:8px;font-size:12px;color:#64748B;line-height:1.5;">
                  <strong>Tip:</strong> Automated activation emails are frequently filtered to your <strong>Spam, Junk, or Promotions folder</strong> by Gmail and Yahoo. Search for <em>ccl-alumni-connect</em>.
                </div>
                <div style="margin-top:10px;padding-top:10px;border-top:1px solid #FECACA;display:flex;align-items:center;flex-wrap:wrap;gap:8px;">
                  <button type="button" id="resendVerifyBtn" style="background:#FFFFFF;color:#991B1B;border:1px solid #FCA5A5;border-radius:6px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;">
                    Resend Verification Email
                  </button>
                  <span id="resendVerifyStatus" style="font-size:12px;color:#4B5563;"></span>
                </div>
              ` : ''}
            </div>
          `;

          if (showResend) {
            const resendBtn = document.getElementById('resendVerifyBtn');
            const resendStatus = document.getElementById('resendVerifyStatus');
            if (resendBtn) {
              resendBtn.addEventListener('click', async () => {
                resendBtn.disabled = true;
                resendBtn.textContent = 'Sending...';
                const r = await authMod.resendVerificationEmail(email, pass);
                resendBtn.disabled = false;
                resendBtn.textContent = 'Resend Verification Email';
                if (resendStatus) {
                  resendStatus.style.color = r.success ? '#0D4220' : '#DC2626';
                  resendStatus.textContent = r.success ? r.message : r.error;
                }
              });
            }
          }
        }
        return;
      }

      // Success: Final Rolling Step with Verified Badge
      const isAdminDest = authRes.redirect === 'admin.html';
      const portalLabel = isAdminDest ? 'Administrator Control Center' : 'Verified Member Portal';

      updateRollingStep(`Access Granted! Welcome, ${authRes.session.name}`, `Loading your ${portalLabel}...`, 100, 'dot3');

      const spinner = document.querySelector('.rolling-spinner');
      if (spinner) {
        spinner.style.borderColor = '#1B6E3A';
        spinner.style.borderTopColor = '#10B981';
      }

      setTimeout(() => {
        window.location.href = authRes.redirect;
      }, 700);
    });
  }

  // ─── INTERACTIVE DIRECTORY SEARCH & FILTER ───
  const dirSearchInput = document.getElementById('dirSearchInput');
  const dirFilterPills = document.querySelectorAll('.dir-pill');
  const dirCards = document.querySelectorAll('.dir-card');

  function filterDirectory() {
    const query = dirSearchInput ? dirSearchInput.value.toLowerCase().trim() : '';
    const activePill = document.querySelector('.dir-pill.active');
    const selectedCategory = activePill ? activePill.dataset.category : 'all';

    dirCards.forEach((card) => {
      const name = (card.dataset.name || '').toLowerCase();
      const firm = (card.dataset.firm || '').toLowerCase();
      const role = (card.dataset.role || '').toLowerCase();
      const cohort = (card.dataset.cohort || '').toLowerCase();
      const category = card.dataset.category || '';
      const textContent = card.textContent.toLowerCase();

      const matchesQuery = !query ||
        name.includes(query) ||
        firm.includes(query) ||
        role.includes(query) ||
        cohort.includes(query) ||
        textContent.includes(query);

      const matchesCategory = selectedCategory === 'all' || category === selectedCategory;

      card.style.display = (matchesQuery && matchesCategory) ? 'flex' : 'none';
    });
  }

  if (dirSearchInput) {
    dirSearchInput.addEventListener('input', filterDirectory);
  }

  dirFilterPills.forEach((pill) => {
    pill.addEventListener('click', function () {
      dirFilterPills.forEach((p) => p.classList.remove('active'));
      this.classList.add('active');
      filterDirectory();
    });
  });

  // Connect button click brings consultants to the portal (protected by auth guard)
  document.querySelectorAll('.dir-connect-btn').forEach((btn) => {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      window.location.href = 'portal.html';
    });
  });

  // ─── FAQ ACCORDION ───
  const faqItems = document.querySelectorAll('.faq-item');
  faqItems.forEach((item) => {
    const questionBtn = item.querySelector('.faq-question');
    if (!questionBtn) return;
    questionBtn.addEventListener('click', function () {
      const isActive = item.classList.contains('active');
      faqItems.forEach((i) => i.classList.remove('active'));
      if (!isActive) {
        item.classList.add('active');
      }
    });
  });
});
