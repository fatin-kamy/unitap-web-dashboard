// ========================================
// Firebase Core
// ========================================

import { initializeApp } from "firebase/app";

// Firebase Authentication
import { getAuth } from "firebase/auth";

// Cloud Firestore
import { getFirestore } from "firebase/firestore";


// ========================================
// Firebase Configuration
// ========================================

const firebaseConfig = {

    apiKey: "AIzaSyDCzxn7X5ijV7RJ2tgVb1bAl7NVxWL3adM",

    authDomain: "webdashboard-b6664.firebaseapp.com",

    projectId: "webdashboard-b6664",

    storageBucket: "webdashboard-b6664.firebasestorage.app",

    messagingSenderId: "830941619960",

    appId: "1:830941619960:web:8d165f1c2fb0ed23657d0d"

};


// ========================================
// Initialize Firebase
// ========================================

export const app =
    initializeApp(firebaseConfig);

// ========================================
// Firebase Authentication
// ========================================

export const auth =
    getAuth(app);


// ========================================
// Cloud Firestore
// ========================================

export const db =
    getFirestore(app);