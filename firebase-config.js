/* ========================================================
   CCL CONNECT — Firebase Configuration & Service Initialization
   Project: ccl-alumni-connect (CCL Connect)
   ======================================================== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyAOwCQm-RSmO6dkTnQ-hRyUsfjV4Ki3P74',
  authDomain: 'ccl-alumni-connect.firebaseapp.com',
  projectId: 'ccl-alumni-connect',
  storageBucket: 'ccl-alumni-connect.firebasestorage.app',
  messagingSenderId: '232998805667',
  appId: '1:232998805667:web:560d9be90d68ae66679f16'
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
