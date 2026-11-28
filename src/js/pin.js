// src/js/pin.js

import { auth, db } from "../firebase/firebase.js";

import {
    onAuthStateChanged
} from "firebase/auth";

import {
    doc,
    getDoc
} from "firebase/firestore";


console.log("pin.js connected");


// ========================================
// ELEMENTS
// ========================================

const pinForm =
    document.getElementById("pinForm");

const pinInput =
    document.getElementById("pin");

const togglePin =
    document.getElementById("togglePin");

const verifyBtn =
    document.getElementById("verifyBtn");

const backBtn =
    document.getElementById("backBtn");

const pinError =
    document.getElementById("pinError");

const selectedRoleText =
    document.getElementById("selectedRole");

const roleIcon =
    document.getElementById("roleIcon");


// ========================================
// GET SELECTED ROLE
// ========================================

const selectedRole =
    sessionStorage.getItem("selectedRole");


if (!selectedRole) {

    window.location.href = "/src/pages/login.html";

}


// ========================================
// DISPLAY ROLE
// ========================================

const roleName =
    selectedRole === "admin"
        ? "Admin"
        : "Staff";


selectedRoleText.textContent =
    roleName;

roleIcon.textContent =
    selectedRole === "admin"
        ? "A"
        : "S";


// ========================================
// SHOW / HIDE PIN
// ========================================

togglePin.addEventListener("click", () => {

    if (pinInput.type === "password") {

        pinInput.type = "text";

        togglePin.textContent = "Hide";

    } else {

        pinInput.type = "password";

        togglePin.textContent = "Show";

    }

});


// ========================================
// BACK TO LOGIN
// ========================================

backBtn.addEventListener("click", () => {

    sessionStorage.removeItem("selectedRole");

    window.location.href =
        "/src/pages/login.html";

});


// ========================================
// PIN FORM
// ========================================

pinForm.addEventListener("submit", async (event) => {

    event.preventDefault();

    pinError.textContent = "";

    const pin =
        pinInput.value.trim();


    // Basic validation

    if (!pin) {

        pinError.textContent =
            "Please enter your PIN.";

        return;

    }


    if (!/^\d{4,6}$/.test(pin)) {

        pinError.textContent =
            "PIN must contain 4 to 6 digits.";

        return;

    }


    verifyBtn.disabled = true;

    verifyBtn.textContent =
        "Verifying...";


    try {

        /*
         * IMPORTANT
         *
         * Firebase Authentication does not
         * authenticate a user using a PIN directly.
         *
         * Therefore, we do NOT compare the PIN
         * against a plaintext PIN in Firestore.
         *
         * The actual authentication method will
         * be connected here.
         */


        const user =
            auth.currentUser;


        // No authenticated user

        if (!user) {

            throw new Error(
                "AUTH_REQUIRED"
            );

        }


        // ========================================
        // GET USER PROFILE FROM FIRESTORE
        // ========================================

        const userRef =
            doc(
                db,
                "users",
                user.uid
            );


        const userSnapshot =
            await getDoc(userRef);


        if (!userSnapshot.exists()) {

            throw new Error(
                "USER_PROFILE_NOT_FOUND"
            );

        }


        const userData =
            userSnapshot.data();


        // ========================================
        // CHECK ACCOUNT STATUS
        // ========================================

        if (userData.status !== "active") {

            throw new Error(
                "ACCOUNT_INACTIVE"
            );

        }


        // ========================================
        // CHECK ACTUAL ROLE
        // ========================================

        if (userData.role !== selectedRole) {

            throw new Error(
                "ROLE_MISMATCH"
            );

        }


        // ========================================
        // SUCCESS
        // ========================================

        sessionStorage.removeItem(
            "selectedRole"
        );


        if (userData.role === "admin") {

            window.location.href =
                "/src/pages/admin-dashboard.html";

        } else if (userData.role === "staff") {

            window.location.href =
                "/src/pages/seller-dashboard.html";

        }


    } catch (error) {

        console.error(
            "Authentication error:",
            error
        );


        switch (error.message) {

            case "AUTH_REQUIRED":

                pinError.textContent =
                    "Authentication required. Please log in again.";

                break;


            case "USER_PROFILE_NOT_FOUND":

                pinError.textContent =
                    "User profile was not found.";

                break;


            case "ACCOUNT_INACTIVE":

                pinError.textContent =
                    "This account is inactive.";

                break;


            case "ROLE_MISMATCH":

                pinError.textContent =
                    "You are not authorized for this role.";

                break;


            default:

                pinError.textContent =
                    "Verification failed. Please try again.";

        }


    } finally {

        verifyBtn.disabled = false;

        verifyBtn.textContent =
            "Continue";

    }

});


// ========================================
// AUTH STATE
// ========================================

onAuthStateChanged(
    auth,
    (user) => {

        if (!user) {

            console.log(
                "No authenticated Firebase user."
            );

        } else {

            console.log(
                "Authenticated user:",
                user.uid
            );

        }

    }
);