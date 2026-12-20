/* ========================================================
   CCL CONNECT — Production Firebase Authentication & RBAC (auth.js)
   Backed by Firebase Auth (Email/Password + Email Verification)
   and Cloud Firestore Security Rules.
   ======================================================== */

import { auth, db } from './firebase-config.js';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  applyActionCode,
  checkActionCode,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  updateProfile,
  reload
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
  addDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  deleteDoc,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

let cachedProfile = null;

// Clean up any legacy mock-auth storage keys from older versions
function clearLegacyStorage() {
  try {
    sessionStorage.removeItem('ccl_auth_session');
    localStorage.removeItem('ccl_auth_session');
  } catch (_) {
    // Ignore storage access issues
  }
}

function validateEmail(email) {
  const clean = (email || '').trim().toLowerCase();
  if (!clean || clean.length > 254 || !EMAIL_REGEX.test(clean)) {
    return { valid: false, email: clean, error: 'Please enter a valid email address.' };
  }
  return { valid: true, email: clean };
}

function validatePasswordStrength(password) {
  const pw = password || '';
  const checks = {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw)
  };
  const score = Object.values(checks).filter(Boolean).length;
  const missing = [];
  if (!checks.length) missing.push('at least 8 characters');
  if (!checks.upper) missing.push('one uppercase letter');
  if (!checks.lower) missing.push('one lowercase letter');
  if (!checks.number) missing.push('one number');

  return {
    valid: score === 4,
    score,
    checks,
    error: missing.length ? `Password must include ${missing.join(', ')}.` : ''
  };
}

function mapFirebaseAuthError(err) {
  const code = err && err.code ? err.code : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please log in or reset your password.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters with uppercase, lowercase, and numbers.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again or reset your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact the CCL administrator.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not currently enabled on the server.';
    default:
      return err && err.message
        ? 'Authentication failed. Please try again.'
        : 'An unexpected authentication error occurred.';
  }
}

function waitForAuthState() {
  return new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

async function fetchUserProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) return null;
  return snap.data();
}

function revealProtectedPage() {
  const guardStyle = document.getElementById('auth-guard-style');
  if (guardStyle) guardStyle.remove();
  document.documentElement.style.visibility = '';
  if (document.body) document.body.style.visibility = '';
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── REGISTRATION (Firebase Auth + Firestore pending profile + Verification Email) ───
async function register(formData) {
  const emailCheck = validateEmail(formData.email);
  if (!emailCheck.valid) {
    return { success: false, error: emailCheck.error };
  }

  const name = (formData.name || '').trim();
  if (name.length < 2 || name.length > 120) {
    return { success: false, error: 'Please enter your full name (2–120 characters).' };
  }

  const pwCheck = validatePasswordStrength(formData.password);
  if (!pwCheck.valid) {
    return { success: false, error: pwCheck.error };
  }

  const membershipType = formData.membershipType === 'consultant' ? 'consultant' : 'alumni';
  const isAlumni = membershipType === 'alumni';
  const institution = (formData.institution || '').trim().slice(0, 120);
  const jobRole = (formData.jobRole || '').trim().slice(0, 120);
  const cohortRaw = (formData.cohort || '').trim().slice(0, 50);
  const cohort = cohortRaw
    ? (cohortRaw.toLowerCase().includes('cohort') ? cohortRaw : `Cohort ${cohortRaw}`).slice(0, 60)
    : 'Class of 2026';
  const gradYear = (formData.gradYear || '').trim().slice(0, 20);
  const headline = `${jobRole || (isAlumni ? 'Alumnus' : 'Consultant')} @ ${institution || 'CCL'}`.slice(0, 200);
  const bio = `Registered applicant for CCL verification. Role: ${jobRole || 'Member'} at ${institution || 'CCL'}. Cohort: ${cohort}.`.slice(0, 1000);

  let createdUser = null;
  try {
    const cred = await createUserWithEmailAndPassword(auth, emailCheck.email, formData.password);
    createdUser = cred.user;

    await updateProfile(createdUser, { displayName: name });

    // Strict Firestore document matching firestore.rules allowlist and anti-escalation constraints
    await setDoc(doc(db, 'users', createdUser.uid), {
      uid: createdUser.uid,
      email: emailCheck.email,
      name,
      role: 'member',
      status: 'pending',
      membershipType,
      category: isAlumni ? 'Alumni Track' : 'Current Consultant',
      track: isAlumni ? 'Alumni Network' : 'Consultant Track',
      institution: institution || 'Consulting Club of Lagos',
      jobRole: jobRole || (isAlumni ? 'Former Consultant' : 'Student Consultant'),
      cohort,
      gradYear,
      headline,
      bio,
      avatar: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      authorizedAt: null,
      authorizedBy: null
    });

    try {
      const actionCodeSettings = {
        url: (window.location.origin || 'http://localhost:3000') + '/login.html',
        handleCodeInApp: true
      };
      await sendEmailVerification(createdUser, actionCodeSettings);
    } catch (verErr) {
      console.warn('sendEmailVerification with actionCodeSettings fell back:', verErr);
      await sendEmailVerification(createdUser);
    }

    // Sign out immediately — account cannot access portal until email is verified AND admin approves
    await signOut(auth);
    clearLegacyStorage();

    return {
      success: true,
      uid: createdUser.uid,
      email: emailCheck.email,
      name
    };
  } catch (err) {
    console.error('Registration error:', err);
    if (createdUser) {
      try {
        await signOut(auth);
      } catch (_) {}
    }
    return {
      success: false,
      error: err && err.code && err.code.startsWith('auth/')
        ? mapFirebaseAuthError(err)
        : 'Registration could not be completed right now. Please check your details and try again.'
    };
  }
}

// ─── STRICT LOGIN (Firebase Auth + Email Verified + Firestore Approval + Role Check) ───
async function login(email, password, requestedRole = 'member', keepSignedIn = true) {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { success: false, error: emailCheck.error };
  }

  if (!password || typeof password !== 'string' || password.length < 1) {
    return { success: false, error: 'Please enter your password.' };
  }

  try {
    await setPersistence(
      auth,
      keepSignedIn ? browserLocalPersistence : browserSessionPersistence
    );

    const cred = await signInWithEmailAndPassword(auth, emailCheck.email, password);
    const firebaseUser = cred.user;

    // Ensure latest emailVerified claim is refreshed
    await reload(firebaseUser);
    await firebaseUser.getIdToken(true);

    // Gate 1: Email verification required
    if (!firebaseUser.emailVerified) {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'email-not-verified',
        error: 'Email Not Verified: Please click the verification link we sent to your inbox before signing in.'
      };
    }

    // Gate 2: Fetch Firestore profile & verify authorization status
    const profile = await fetchUserProfile(firebaseUser.uid);
    if (!profile) {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'profile-missing',
        error: 'Access Denied: No verified CCL member profile was found for this account.'
      };
    }

    if (profile.status === 'pending') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'pending-approval',
        error: 'Verification Pending: Your email is verified, and your profile is currently awaiting administrator approval.'
      };
    }

    if (profile.status === 'rejected') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'rejected',
        error: 'Access Denied: Your membership application was reviewed and not approved by the administrator.'
      };
    }

    if (profile.status === 'suspended') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'suspended',
        error: 'Access Suspended: Your account has been suspended. Please contact the CCL administrator.'
      };
    }

    if (profile.status !== 'authorized') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        error: 'Access Denied: Your account is not authorized to enter the portal.'
      };
    }

    // Gate 3: Strict Administrator Role Check when logging into Admin Console
    if (requestedRole === 'admin' && profile.role !== 'admin') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'not-admin',
        error: 'Access Denied: This account does not have Administrator Console privileges.'
      };
    }

    // Gate 3B: Strict Role Isolation — block Administrator credentials from Consultant/Member Portal
    if (requestedRole !== 'admin' && profile.role === 'admin') {
      await signOut(auth);
      clearLegacyStorage();
      return {
        success: false,
        code: 'admin-in-member-portal',
        error: 'Access Denied: Administrator credentials cannot be used on the Consultant Portal. Please switch to the Staff & Admin tab.'
      };
    }

    cachedProfile = profile;
    clearLegacyStorage();

    return {
      success: true,
      redirect: requestedRole === 'admin' ? 'admin.html' : 'portal.html',
      session: {
        authenticated: true,
        uid: profile.uid,
        role: profile.role,
        name: profile.name,
        email: profile.email,
        status: profile.status,
        membershipType: profile.membershipType,
        category: profile.category,
        track: profile.track,
        avatar: profile.avatar || ''
      }
    };
  } catch (err) {
    console.error('Login error:', err);
    return {
      success: false,
      code: err && err.code ? err.code : 'unknown',
      error: mapFirebaseAuthError(err)
    };
  }
}

// ─── VERIFY EMAIL VIA ACTION CODE OR LINK ───
async function verifyEmailWithCode(oobCodeOrUrl) {
  let code = (oobCodeOrUrl || '').trim();
  if (code.includes('oobCode=')) {
    try {
      const url = new URL(code);
      code = url.searchParams.get('oobCode') || code;
    } catch (_) {
      const match = code.match(/oobCode=([^&]+)/);
      if (match) code = decodeURIComponent(match[1]);
    }
  }
  if (!code) {
    return { success: false, error: 'Please enter a valid verification code or link.' };
  }
  try {
    await applyActionCode(auth, code);
    return {
      success: true,
      message: 'Email verified successfully! You can now sign in with your credentials.'
    };
  } catch (err) {
    console.error('Error verifying email code:', err);
    return {
      success: false,
      error: err && err.code === 'auth/invalid-action-code'
        ? 'This verification link or code is invalid, expired, or has already been used.'
        : mapFirebaseAuthError(err)
    };
  }
}

// ─── RESEND EMAIL VERIFICATION ───
async function resendVerificationEmail(email, password) {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid || !password) {
    return { success: false, error: 'Enter your email and password to resend the verification link.' };
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, emailCheck.email, password);
    await reload(cred.user);
    if (cred.user.emailVerified) {
      await signOut(auth);
      return { success: true, alreadyVerified: true, message: 'Your email is already verified! You can log in now.' };
    }
    try {
      const actionCodeSettings = {
        url: (window.location.origin || 'http://localhost:3000') + '/login.html',
        handleCodeInApp: true
      };
      await sendEmailVerification(cred.user, actionCodeSettings);
    } catch (_) {
      await sendEmailVerification(cred.user);
    }
    await signOut(auth);
    return { success: true, message: 'Verification email sent! Please check your inbox and spam folder.' };
  } catch (err) {
    try { await signOut(auth); } catch (_) {}
    return { success: false, error: mapFirebaseAuthError(err) };
  }
}

// ─── PASSWORD RESET ───
async function sendPasswordReset(email) {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { success: false, error: 'Please enter a valid email address to receive a password reset link.' };
  }

  try {
    await sendPasswordResetEmail(auth, emailCheck.email);
    return {
      success: true,
      message: 'If an account exists for that email address, a password reset link has been sent. Please check your inbox and spam folder.'
    };
  } catch (err) {
    // Avoid user enumeration for user-not-found
    if (err && err.code === 'auth/user-not-found') {
      return {
        success: true,
        message: 'If an account exists for that email address, a password reset link has been sent. Please check your inbox and spam folder.'
      };
    }
    return { success: false, error: mapFirebaseAuthError(err) };
  }
}

// ─── LOGOUT ───
async function logout(redirectUrl = 'login.html') {
  cachedProfile = null;
  clearLegacyStorage();
  try {
    await signOut(auth);
  } catch (err) {
    console.error('Sign-out error:', err);
  }
  window.location.href = redirectUrl;
}

// ─── CURRENT VERIFIED SESSION ───
async function getVerifiedSession() {
  const user = await waitForAuthState();
  if (!user) return null;

  try {
    await reload(user);
  } catch (_) {}

  if (!user.emailVerified) return null;

  try {
    const profile = await fetchUserProfile(user.uid);
    if (!profile || profile.status !== 'authorized') return null;
    cachedProfile = profile;
    return {
      authenticated: true,
      uid: user.uid,
      email: profile.email,
      name: profile.name,
      role: profile.role,
      status: profile.status,
      membershipType: profile.membershipType,
      category: profile.category || '',
      track: profile.track || '',
      institution: profile.institution || '',
      jobRole: profile.jobRole || '',
      cohort: profile.cohort || '',
      avatar: profile.avatar || ''
    };
  } catch (err) {
    console.error('Session verification error:', err);
    return null;
  }
}

function getSession() {
  return cachedProfile
    ? {
        authenticated: true,
        uid: cachedProfile.uid,
        role: cachedProfile.role,
        name: cachedProfile.name,
        email: cachedProfile.email,
        status: cachedProfile.status
      }
    : null;
}

function isAdmin() {
  return !!(cachedProfile && cachedProfile.status === 'authorized' && cachedProfile.role === 'admin');
}

function isConsultant() {
  return !!(cachedProfile && cachedProfile.status === 'authorized' && cachedProfile.role !== 'admin');
}

// ─── PORTAL ROUTE GUARD (ENFORCED ON portal.html) ───
async function protectPortalRoute(onAuthorized) {
  const session = await getVerifiedSession();

  if (!session) {
    try { await signOut(auth); } catch (_) {}
    clearLegacyStorage();
    window.location.replace('login.html?reason=auth_required');
    return null;
  }

  // Strict Role Isolation: Administrator accounts cannot enter the Consultant Portal
  if (session.role === 'admin') {
    const renderRestricted = () => {
      renderPortalRoleRestrictedScreen(session);
      revealProtectedPage();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', renderRestricted, { once: true });
    } else {
      renderRestricted();
    }
    return null;
  }

  const applyPortalUI = () => {
    sanitizePortalForConsultants(session);

    // Reflect authenticated user in sidebar
    const sidebarName = document.getElementById('sidebarName');
    const sidebarRole = document.getElementById('sidebarRole');
    if (sidebarName && session.name) sidebarName.textContent = session.name;
    if (sidebarRole) {
      const roleLabel = `${session.category || 'Verified Member'}${session.cohort ? ' · ' + session.cohort : ''}`;
      sidebarRole.textContent = roleLabel;
    }

    // Wire logout button
    document.querySelectorAll('.logout-btn-link').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        logout('login.html');
      });
    });

    revealProtectedPage();
    if (typeof onAuthorized === 'function') onAuthorized(session);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyPortalUI, { once: true });
  } else {
    applyPortalUI();
  }

  return session;
}

function sanitizePortalForConsultants() {
  document.querySelectorAll('[href="admin.html"], a[title*="Admin"], [data-role="admin-only"], #adminPreviewBanner').forEach((el) => {
    el.remove();
  });
  document.querySelectorAll('.sidebar-section-label').forEach((lbl) => {
    if (lbl.textContent.toLowerCase().includes('admin') || lbl.textContent.toLowerCase().includes('governance')) {
      lbl.remove();
    }
  });
}

// ─── ADMIN ROUTE GUARD (ENFORCED ON admin.html) ───
async function protectAdminRoute(onAuthorized) {
  const session = await getVerifiedSession();

  if (!session || session.role !== 'admin') {
    const renderDenied = () => {
      renderAccessDeniedScreen(session);
      revealProtectedPage();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', renderDenied, { once: true });
    } else {
      renderDenied();
    }
    return null;
  }

  const applyAdminUI = () => {
    // Update admin identity labels dynamically
    const footerAuth = document.getElementById('adminAuthenticatedName');
    if (footerAuth) footerAuth.textContent = session.name || session.email;

    const profileName = document.getElementById('adminProfileName');
    if (profileName) profileName.textContent = session.name || session.email;

    const logoutBtn = document.getElementById('adminLogoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', (e) => {
        e.preventDefault();
        logout('login.html?role=admin');
      });
    }

    revealProtectedPage();
    if (typeof onAuthorized === 'function') onAuthorized(session);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyAdminUI, { once: true });
  } else {
    applyAdminUI();
  }

  return session;
}

function renderAccessDeniedScreen(session) {
  const currentRole = session ? escapeHtml(session.role) : 'unauthenticated guest';
  const currentName = session ? escapeHtml(session.name || session.email) : 'Not signed in';

  document.body.innerHTML = `
    <div style="min-height:100vh;width:100%;background:#0F172A;color:#FFFFFF;display:flex;align-items:center;justify-content:center;padding:24px;font-family:'Outfit',-apple-system,sans-serif;">
      <div style="max-width:540px;width:100%;background:#1E293B;border:1px solid #334155;border-radius:16px;padding:36px 32px;box-shadow:0 20px 40px rgba(0,0,0,0.4);text-align:center;">
        <div style="width:58px;height:58px;border-radius:50%;background:#451A1A;border:1px solid #7F1D1D;color:#EF4444;display:inline-flex;align-items:center;justify-content:center;margin-bottom:20px;">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>

        <div style="display:inline-block;background:#7F1D1D;color:#FECACA;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;padding:3px 10px;border-radius:999px;margin-bottom:12px;">
          403 Forbidden · Role Violation
        </div>

        <h1 style="font-family:'Cormorant Garamond',serif;font-size:28px;margin:0 0 10px;color:#FFFFFF;font-weight:700;">
          Administrative Access Restricted
        </h1>

        <p style="font-size:14px;color:#94A3B8;line-height:1.6;margin:0 0 22px;">
          The Administrator Console requires a verified administrator account. Current status: <strong>${currentRole}</strong> (${currentName}).
        </p>

        <div style="background:#0F172A;border:1px solid #334155;border-radius:8px;padding:12px 16px;font-size:12.5px;color:#CBD5E1;text-align:left;margin-bottom:24px;line-height:1.5;">
          <div style="font-weight:600;color:#F87171;margin-bottom:4px;">Security Policy Notice:</div>
          All administrative operations are verified against Firebase Authentication and Cloud Firestore Security Rules.
        </div>

        <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
          ${session ? `
            <a href="portal.html" style="background:#1B6E3A;color:#FFFFFF;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;font-size:13.5px;display:inline-flex;align-items:center;gap:6px;">
              Return to Member Portal
            </a>
          ` : ''}
          <a href="login.html?role=admin" style="background:${session ? 'transparent' : '#1B6E3A'};color:${session ? '#94A3B8' : '#FFFFFF'};border:${session ? '1px solid #475569' : 'none'};text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13.5px;display:inline-flex;align-items:center;gap:6px;">
            Admin Sign-In
          </a>
        </div>
      </div>
    </div>
  `;
  document.title = '403 Access Denied — CCL Connect';
}

function renderPortalRoleRestrictedScreen(session) {
  const currentEmail = session ? escapeHtml(session.email || session.name || '') : 'Administrator';

  document.body.className = '';
  document.body.style.cssText = 'margin:0;padding:0;display:block;min-height:100vh;background:#F8FAF9;';
  document.body.innerHTML = `
    <div style="min-height:100vh;width:100%;background:#0F172A;color:#FFFFFF;display:flex;align-items:center;justify-content:center;padding:24px;font-family:'Outfit',-apple-system,sans-serif;box-sizing:border-box;">
      <div style="max-width:540px;width:100%;background:#1E293B;border:1px solid #334155;border-radius:16px;padding:36px 32px;box-shadow:0 20px 40px rgba(0,0,0,0.4);text-align:center;">
        <div style="width:58px;height:58px;border-radius:50%;background:#451A1A;border:1px solid #7F1D1D;color:#EF4444;display:inline-flex;align-items:center;justify-content:center;margin-bottom:20px;">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
          </svg>
        </div>

        <div style="display:inline-block;background:#7F1D1D;color:#FECACA;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;padding:3px 10px;border-radius:999px;margin-bottom:12px;">
          403 Forbidden · Role Isolation
        </div>

        <h1 style="font-family:'Cormorant Garamond',serif;font-size:28px;margin:0 0 10px;color:#FFFFFF;font-weight:700;">
          Consultant Portal Restricted for Admin Accounts
        </h1>

        <p style="font-size:14px;color:#94A3B8;line-height:1.6;margin:0 0 22px;">
          You are currently signed in with an Administrator account (<strong>${currentEmail}</strong>). For strict role separation, administrator credentials cannot access the Consultant &amp; Alumni Portal.
        </p>

        <div style="background:#0F172A;border:1px solid #334155;border-radius:8px;padding:12px 16px;font-size:12.5px;color:#CBD5E1;text-align:left;margin-bottom:24px;line-height:1.5;">
          <div style="font-weight:600;color:#F87171;margin-bottom:4px;">Security Policy Notice:</div>
          Use the Administrator Console with this account, or sign out and sign in with a regular verified member account to enter the Consultant Portal.
        </div>

        <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
          <a href="admin.html" style="background:#1B6E3A;color:#FFFFFF;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;font-size:13.5px;display:inline-flex;align-items:center;gap:6px;">
            Go to Administrator Console
          </a>
          <button type="button" id="portalRoleSignOutBtn" style="background:transparent;color:#CBD5E1;border:1px solid #475569;padding:10px 18px;border-radius:8px;font-weight:600;font-size:13.5px;cursor:pointer;font-family:inherit;">
            Sign Out &amp; Use Member Login
          </button>
        </div>
      </div>
    </div>
  `;
  document.title = '403 Role Restricted — CCL Connect';

  const signOutBtn = document.getElementById('portalRoleSignOutBtn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', () => logout('login.html'));
  }
}

// ─── ADMIN FIRESTORE GOVERNANCE API ───
async function fetchAllUsers() {
  const snap = await getDocs(collection(db, 'users'));
  const users = [];
  snap.forEach((d) => {
    users.push({ id: d.id, ...d.data() });
  });
  users.sort((a, b) => {
    const tA = a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0;
    const tB = b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0;
    return tB - tA;
  });
  return users;
}

async function fetchAuthorizedMembers() {
  try {
    const q = query(collection(db, 'users'), where('status', '==', 'authorized'));
    const snap = await getDocs(q);
    const users = [];
    snap.forEach((d) => {
      users.push({ id: d.id, ...d.data() });
    });
    return users;
  } catch (err) {
    console.warn('fetchAuthorizedMembers query error:', err);
    return [];
  }
}

const MAX_AVATAR_DATA_URI_LENGTH = 150000;
const SAFE_AVATAR_DATA_URI_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function sanitizeAvatarValue(rawAvatar) {
  const clean = (rawAvatar || '').trim();
  if (!clean) return { valid: true, value: '' };

  if (clean.toLowerCase().startsWith('data:')) {
    if (!SAFE_AVATAR_DATA_URI_REGEX.test(clean)) {
      return { valid: false, error: 'Unsupported profile photo format. Please upload a JPEG, PNG, or WebP image.' };
    }
    if (clean.length > MAX_AVATAR_DATA_URI_LENGTH) {
      return { valid: false, error: 'Profile photo is too large to save. Please choose a smaller image.' };
    }
    return { valid: true, value: clean };
  }

  if (/^\s*(javascript|vbscript):/i.test(clean)) {
    return { valid: false, error: 'Invalid profile photo URL.' };
  }

  return { valid: true, value: clean.slice(0, 500) };
}

async function updateMemberProfile(data) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');

  const name = (data.name || '').trim();
  const headline = (data.headline || '').trim().slice(0, 200);
  const bio = (data.bio || '').trim().slice(0, 1000);
  const avatarCheck = sanitizeAvatarValue(data.avatar);
  if (!avatarCheck.valid) {
    return { success: false, error: avatarCheck.error };
  }
  const avatar = avatarCheck.value;
  const institution = (data.institution || '').trim().slice(0, 120);
  const jobRole = (data.jobRole || '').trim().slice(0, 120);
  const cohort = (data.cohort || '').trim().slice(0, 60);
  const gradYear = (data.gradYear || '').trim().slice(0, 20);

  if (name.length < 2 || name.length > 120) {
    return { success: false, error: 'Name must be between 2 and 120 characters.' };
  }

  try {
    // Firebase Auth photoURL rejects long base64 data URIs; only sync short URLs there
    const authProfileUpdate = { displayName: name };
    if (!avatar || !avatar.startsWith('data:')) {
      authProfileUpdate.photoURL = avatar || null;
    }
    await updateProfile(currentUser, authProfileUpdate);
  } catch (_) {}

  const docRef = doc(db, 'users', currentUser.uid);
  const payload = {
    name,
    headline,
    bio,
    avatar,
    institution,
    jobRole,
    cohort,
    gradYear,
    updatedAt: serverTimestamp()
  };
  await updateDoc(docRef, payload);

  if (cachedProfile) {
    Object.assign(cachedProfile, payload);
  }

  return { success: true, avatar, message: 'Profile updated successfully!' };
}

async function updateUserGovernance(targetUid, changes, auditAction) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');

  const payload = {
    updatedAt: serverTimestamp()
  };

  if (typeof changes.status === 'string') payload.status = changes.status;
  if (typeof changes.role === 'string') payload.role = changes.role;
  if (typeof changes.category === 'string') payload.category = changes.category;
  if (typeof changes.track === 'string') payload.track = changes.track;

  if (changes.status === 'authorized') {
    payload.authorizedAt = serverTimestamp();
    payload.authorizedBy = currentUser.email || currentUser.uid;
  } else if (changes.status === 'pending' || changes.status === 'rejected' || changes.status === 'suspended') {
    payload.authorizedAt = null;
    payload.authorizedBy = null;
  }

  await updateDoc(doc(db, 'users', targetUid), payload);

  if (auditAction) {
    try {
      await addDoc(collection(db, 'auditLogs'), {
        action: String(auditAction).slice(0, 300),
        actorUid: currentUser.uid,
        actorEmail: (currentUser.email || '').toLowerCase(),
        targetUid: String(targetUid).slice(0, 128),
        createdAt: serverTimestamp()
      });
    } catch (logErr) {
      console.warn('Audit log write failed:', logErr);
    }
  }
}

// ─── ADMIN PROFILE & PASSWORD MANAGEMENT ───
async function updateAdminProfile(data) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');

  const name = (data.name || '').trim();
  const headline = (data.headline || '').trim().slice(0, 200);
  const bio = (data.bio || '').trim().slice(0, 1000);
  const avatarCheck = sanitizeAvatarValue(data.avatar);
  if (!avatarCheck.valid) {
    return { success: false, error: avatarCheck.error };
  }
  const avatar = avatarCheck.value;

  if (name.length < 2 || name.length > 120) {
    return { success: false, error: 'Name must be between 2 and 120 characters.' };
  }

  // Update Firebase Auth profile (skip base64 data URIs for Auth photoURL)
  try {
    const authProfileUpdate = { displayName: name };
    if (!avatar || !avatar.startsWith('data:')) {
      authProfileUpdate.photoURL = avatar || null;
    }
    await updateProfile(currentUser, authProfileUpdate);
  } catch (profErr) {
    console.warn('updateProfile warning:', profErr);
  }

  // Update Cloud Firestore User document
  const docRef = doc(db, 'users', currentUser.uid);
  const payload = {
    name,
    headline,
    bio,
    avatar,
    updatedAt: serverTimestamp()
  };
  await updateDoc(docRef, payload);

  if (cachedProfile) {
    cachedProfile.name = name;
    cachedProfile.headline = headline;
    cachedProfile.bio = bio;
    cachedProfile.avatar = avatar;
  }

  try {
    await addDoc(collection(db, 'auditLogs'), {
      action: `Administrator updated profile details (${name})`,
      actorUid: currentUser.uid,
      actorEmail: (currentUser.email || '').toLowerCase(),
      targetUid: currentUser.uid,
      createdAt: serverTimestamp()
    });
  } catch (_) {}

  return { success: true, avatar, message: 'Administrator profile updated successfully!' };
}

async function changeAdminPassword(newPassword, currentPassword = null) {
  const currentUser = auth.currentUser;
  if (!currentUser) throw new Error('Not authenticated');

  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) {
    return { success: false, error: strength.error };
  }

  try {
    if (currentPassword) {
      const cred = EmailAuthProvider.credential(currentUser.email, currentPassword);
      await reauthenticateWithCredential(currentUser, cred);
    }
    await updatePassword(currentUser, newPassword);

    try {
      await addDoc(collection(db, 'auditLogs'), {
        action: `Administrator updated account password`,
        actorUid: currentUser.uid,
        actorEmail: (currentUser.email || '').toLowerCase(),
        targetUid: currentUser.uid,
        createdAt: serverTimestamp()
      });
    } catch (_) {}

    return { success: true, message: 'Password updated successfully!' };
  } catch (err) {
    console.error('Password change error:', err);
    if (err && err.code === 'auth/requires-recent-login') {
      return {
        success: false,
        requiresRecentLogin: true,
        error: 'Security verification required: Please enter your current password to confirm this change.'
      };
    }
    return {
      success: false,
      error: mapFirebaseAuthError(err)
    };
  }
}

async function fetchAuditLogs(maxEntries = 30) {
  const q = query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(maxEntries));
  const snap = await getDocs(q);
  const logs = [];
  snap.forEach((d) => logs.push({ id: d.id, ...d.data() }));
  return logs;
}

// ========================================================
// OPPORTUNITIES MANAGEMENT & REAL-TIME SYNC
// ========================================================

async function fetchOpportunities() {
  try {
    let opps = [];
    try {
      const q = query(collection(db, 'opportunities'), orderBy('createdAt', 'desc'));
      const snap = await getDocs(q);
      snap.forEach(d => opps.push({ id: d.id, ...d.data() }));
    } catch (queryErr) {
      // Fallback in case orderBy index is building or documents lack createdAt
      const snap = await getDocs(collection(db, 'opportunities'));
      snap.forEach(d => opps.push({ id: d.id, ...d.data() }));
    }
    if (opps.length > 0) {
      try {
        localStorage.setItem('ccl_admin_opps', JSON.stringify(opps));
      } catch (_) {}
      return opps;
    }
  } catch (err) {
    console.warn('Failed to fetch opportunities from Firestore:', err);
  }
  // Fallback to localStorage if offline
  try {
    const raw = localStorage.getItem('ccl_admin_opps');
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return [];
}

async function saveOpportunity(opp) {
  try {
    let currentUser = auth.currentUser;
    if (!currentUser) {
      try {
        currentUser = await waitForAuthState();
      } catch (_) {}
    }
    const oppId = opp.id || ('opp-' + Date.now());
    const docRef = doc(db, 'opportunities', oppId);

    let isExisting = false;
    try {
      const existingSnap = await getDoc(docRef);
      isExisting = existingSnap.exists();
    } catch (_) {}

    const payload = {
      title: (opp.title || '').trim(),
      org: (opp.org || '').trim(),
      category: (opp.category || '').trim(),
      location: (opp.location || 'Lagos Office / Hybrid').trim(),
      deadline: (opp.deadline || 'Open').trim(),
      desc: (opp.desc || '').trim(),
      link: (opp.link || '').trim(),
      updatedAt: serverTimestamp()
    };

    if (!isExisting) {
      payload.createdAt = serverTimestamp();
      if (currentUser && currentUser.email) {
        payload.postedBy = currentUser.email.toLowerCase();
      }
    }

    await setDoc(docRef, payload, { merge: true });

    // Update local cache synchronously for instant response
    try {
      const stored = localStorage.getItem('ccl_admin_opps');
      let list = stored ? JSON.parse(stored) : [];
      const updatedOpp = { ...opp, id: oppId, ...payload, updatedAt: new Date().toISOString() };
      if (!isExisting) updatedOpp.createdAt = new Date().toISOString();
      const idx = list.findIndex(o => o.id === oppId);
      if (idx !== -1) {
        list[idx] = updatedOpp;
      } else {
        list.unshift(updatedOpp);
      }
      localStorage.setItem('ccl_admin_opps', JSON.stringify(list));
    } catch (_) {}

    return { success: true, id: oppId };
  } catch (err) {
    console.error('Error saving opportunity to Firestore:', err);
    return { success: false, error: err.message };
  }
}

async function deleteOpportunity(oppId) {
  try {
    if (oppId) {
      const docRef = doc(db, 'opportunities', oppId);
      await deleteDoc(docRef);
    }
    // Update local cache
    try {
      const stored = localStorage.getItem('ccl_admin_opps');
      if (stored) {
        let list = JSON.parse(stored);
        list = list.filter(o => o.id !== oppId);
        localStorage.setItem('ccl_admin_opps', JSON.stringify(list));
      }
    } catch (_) {}
    return { success: true };
  } catch (err) {
    console.error('Error deleting opportunity from Firestore:', err);
    return { success: false, error: err.message };
  }
}

function subscribeOpportunities(callback) {
  try {
    const oppsCol = collection(db, 'opportunities');
    return onSnapshot(oppsCol, (snap) => {
      const opps = [];
      snap.forEach(d => {
        const data = d.data();
        opps.push({ id: d.id, ...data });
      });
      // Sort newest first
      opps.sort((a, b) => {
        const timeA = (a.createdAt && a.createdAt.seconds) ? a.createdAt.seconds : 0;
        const timeB = (b.createdAt && b.createdAt.seconds) ? b.createdAt.seconds : 0;
        return timeB - timeA;
      });
      if (opps.length > 0) {
        try {
          localStorage.setItem('ccl_admin_opps', JSON.stringify(opps));
        } catch (_) {}
      }
      if (typeof callback === 'function') {
        callback(opps);
      }
    }, (err) => {
      console.warn('Real-time opportunities subscription error:', err);
    });
  } catch (err) {
    console.warn('Could not set up opportunities snapshot listener:', err);
    return () => {};
  }
}

async function syncLocalOpportunitiesToCloud() {
  try {
    const raw = localStorage.getItem('ccl_admin_opps');
    if (!raw) return;
    const localList = JSON.parse(raw);
    if (!Array.isArray(localList) || localList.length === 0) return;

    const cloudOpps = await fetchOpportunities();
    const cloudIds = new Set((cloudOpps || []).map(o => o.id));

    for (const item of localList) {
      if (!cloudIds.has(item.id)) {
        await saveOpportunity(item);
      }
    }
  } catch (err) {
    console.warn('Error syncing local opps to cloud:', err);
  }
}

// ========================================================
// ANNOUNCEMENTS MANAGEMENT & REAL-TIME SYNC
// ========================================================

async function fetchAnnouncements() {
  try {
    let announcements = [];
    try {
      const q = query(collection(db, 'announcements'), orderBy('createdAt', 'desc'));
      const snap = await getDocs(q);
      snap.forEach(d => announcements.push({ id: d.id, ...d.data() }));
    } catch (_) {
      const snap = await getDocs(collection(db, 'announcements'));
      snap.forEach(d => announcements.push({ id: d.id, ...d.data() }));
    }
    if (announcements.length > 0) {
      try {
        localStorage.setItem('ccl_admin_announcements', JSON.stringify(announcements));
      } catch (_) {}
      return announcements;
    }
  } catch (err) {
    console.warn('Failed to fetch announcements from Firestore:', err);
  }
  try {
    const raw = localStorage.getItem('ccl_admin_announcements');
    if (raw) return JSON.parse(raw);
  } catch (_) {}
  return [];
}

async function saveAnnouncement(ann) {
  try {
    let currentUser = auth.currentUser;
    if (!currentUser) {
      try {
        currentUser = await waitForAuthState();
      } catch (_) {}
    }
    const annId = ann.id || ('ann-' + Date.now());
    const docRef = doc(db, 'announcements', annId);

    let isExisting = false;
    try {
      const existingSnap = await getDoc(docRef);
      isExisting = existingSnap.exists();
    } catch (_) {}

    const payload = {
      title: (ann.title || '').trim(),
      category: (ann.category || 'Platform Announcement').trim(),
      priority: (ann.priority || 'Normal').trim(),
      date: (ann.date || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })).trim(),
      body: (ann.body || '').trim(),
      updatedAt: serverTimestamp()
    };

    if (!isExisting) {
      payload.createdAt = serverTimestamp();
      if (currentUser && currentUser.email) {
        payload.postedBy = currentUser.email.toLowerCase();
      }
    }

    await setDoc(docRef, payload, { merge: true });

    try {
      const stored = localStorage.getItem('ccl_admin_announcements');
      let list = stored ? JSON.parse(stored) : [];
      const updatedAnn = { ...ann, id: annId, ...payload, updatedAt: new Date().toISOString() };
      if (!isExisting) updatedAnn.createdAt = new Date().toISOString();
      const idx = list.findIndex(a => a.id === annId);
      if (idx !== -1) {
        list[idx] = updatedAnn;
      } else {
        list.unshift(updatedAnn);
      }
      localStorage.setItem('ccl_admin_announcements', JSON.stringify(list));
    } catch (_) {}

    return { success: true, id: annId };
  } catch (err) {
    console.error('Error saving announcement to Firestore:', err);
    return { success: false, error: err.message };
  }
}

async function deleteAnnouncement(annId) {
  try {
    if (annId) {
      const docRef = doc(db, 'announcements', annId);
      await deleteDoc(docRef);
    }
    try {
      const stored = localStorage.getItem('ccl_admin_announcements');
      if (stored) {
        let list = JSON.parse(stored);
        list = list.filter(a => a.id !== annId);
        localStorage.setItem('ccl_admin_announcements', JSON.stringify(list));
      }
    } catch (_) {}
    return { success: true };
  } catch (err) {
    console.error('Error deleting announcement from Firestore:', err);
    return { success: false, error: err.message };
  }
}

function subscribeAnnouncements(callback) {
  try {
    const annCol = collection(db, 'announcements');
    return onSnapshot(annCol, (snap) => {
      const list = [];
      snap.forEach(d => {
        list.push({ id: d.id, ...d.data() });
      });
      list.sort((a, b) => {
        const timeA = (a.createdAt && a.createdAt.seconds) ? a.createdAt.seconds : 0;
        const timeB = (b.createdAt && b.createdAt.seconds) ? b.createdAt.seconds : 0;
        return timeB - timeA;
      });
      if (list.length > 0) {
        try {
          localStorage.setItem('ccl_admin_announcements', JSON.stringify(list));
        } catch (_) {}
      }
      if (typeof callback === 'function') {
        callback(list);
      }
    }, (err) => {
      console.warn('Real-time announcements subscription error:', err);
    });
  } catch (err) {
    console.warn('Could not set up announcements snapshot listener:', err);
    return () => {};
  }
}

async function syncLocalAnnouncementsToCloud() {
  try {
    const raw = localStorage.getItem('ccl_admin_announcements');
    if (!raw) return;
    const localList = JSON.parse(raw);
    if (!Array.isArray(localList) || localList.length === 0) return;

    const cloudAnn = await fetchAnnouncements();
    const cloudIds = new Set((cloudAnn || []).map(a => a.id));

    for (const item of localList) {
      if (!cloudIds.has(item.id)) {
        await saveAnnouncement(item);
      }
    }
  } catch (err) {
    console.warn('Error syncing local announcements to cloud:', err);
  }
}

export const CCL_AUTH = {
  validateEmail,
  validatePasswordStrength,
  register,
  login,
  verifyEmailWithCode,
  resendVerificationEmail,
  sendPasswordReset,
  logout,
  getVerifiedSession,
  getSession,
  isAdmin,
  isConsultant,
  protectPortalRoute,
  protectAdminRoute,
  sanitizePortalForConsultants,
  fetchAllUsers,
  fetchAuthorizedMembers,
  updateUserGovernance,
  updateAdminProfile,
  updateMemberProfile,
  changeAdminPassword,
  fetchAuditLogs,
  fetchOpportunities,
  saveOpportunity,
  deleteOpportunity,
  subscribeOpportunities,
  syncLocalOpportunitiesToCloud,
  fetchAnnouncements,
  saveAnnouncement,
  deleteAnnouncement,
  subscribeAnnouncements,
  syncLocalAnnouncementsToCloud
};

window.CCL_AUTH = CCL_AUTH;
window.dispatchEvent(new CustomEvent('ccl-auth-ready', { detail: CCL_AUTH }));
