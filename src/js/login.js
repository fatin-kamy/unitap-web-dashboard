
// src/js/login.js

import { supabase } from "../supabaseClient.js";

console.log("login.js connected");

// DOM elements
const roleScreen = document.getElementById("roleScreen");
const pinScreen = document.getElementById("pinScreen");
const roleCards = document.querySelectorAll(".role-card");
const continueBtn = document.getElementById("continueBtn");
const backBtn = document.getElementById("backBtn");
const pinForm = document.getElementById("pinForm");

const pinInput = document.getElementById("pinInput");
const passwordInput = document.getElementById("passwordInput");
const togglePin = document.getElementById("togglePin");
const verifyBtn = document.getElementById("verifyBtn");
const pinError = document.getElementById("pinError");

const selectedRoleIcon = document.getElementById("selectedRoleIcon");
const selectedRoleName = document.getElementById("selectedRoleName");

// Destinations
const destinations = {
    admin: "/src/pages/admin-dashboard.html",
    staff: "/src/pages/seller-dashboard.html",
    seller: "/src/pages/seller-dashboard.html"
};

let selectedRole = null;
let isVerifying = false;

// Normalize roles
function normalizeRole(role) {
    const normalized = String(role ?? "").trim().toLowerCase();
    return normalized === "seller" ? "staff" : normalized;
}

// Select role
roleCards.forEach((card) => {
    card.addEventListener("click", () => {
        const role = normalizeRole(card.dataset.role);

        if (!Object.hasOwn(destinations, role)) return;

        selectedRole = role;

        roleCards.forEach((item) => {
            const active = item === card;
            item.classList.toggle("selected", active);
            item.setAttribute("aria-pressed", String(active));
        });

        continueBtn.disabled = false;
        pinError.textContent = "";
    });
});

// Continue to login screen
continueBtn.addEventListener("click", () => {
    if (!selectedRole) return;

    selectedRoleIcon.textContent =
        selectedRole === "admin" ? "A" : "S";

    selectedRoleName.textContent =
        selectedRole === "admin" ? "Admin" : "Staff";

    roleScreen.classList.remove("active");
    pinScreen.classList.add("active");

    resetLoginForm();
    pinInput.focus();
});

// Show/hide password
togglePin.addEventListener("click", () => {
    const visible = passwordInput.type === "text";

    passwordInput.type = visible ? "password" : "text";
    togglePin.textContent = visible ? "Show" : "Hide";
    togglePin.setAttribute("aria-pressed", String(!visible));

    passwordInput.focus();
});

// Clear errors when typing
pinInput.addEventListener("input", () => {
    pinError.textContent = "";
});

passwordInput.addEventListener("input", () => {
    pinError.textContent = "";
});

// Back to role selection
backBtn.addEventListener("click", () => {
    if (isVerifying) return;

    pinScreen.classList.remove("active");
    roleScreen.classList.add("active");

    resetLoginForm();
    selectedRole = null;

    roleCards.forEach((card) => {
        card.classList.remove("selected");
        card.setAttribute("aria-pressed", "false");
    });

    continueBtn.disabled = true;
});

// Login using Supabase Authentication
pinForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (isVerifying) return;

    // This input must contain the user's email.
    const email = pinInput.value.trim();
    const password = passwordInput.value;

    pinError.textContent = "";

    if (!selectedRole || !destinations[selectedRole]) {
        pinError.textContent = "Please select a role.";
        return;
    }

    if (!email || !password) {
        pinError.textContent = "Please enter your email and password.";
        return;
    }

    isVerifying = true;
    verifyBtn.disabled = true;

    // Declare outside try so finally can access it.
    const label = verifyBtn.querySelector("span");

    if (label) label.textContent = "Signing in...";

    let authenticated = false;

    try {
        // 1. Authenticate with Supabase
        const { data, error } =
            await supabase.auth.signInWithPassword({
                email,
                password
            });

        if (error) {
            console.error("Supabase Auth error:", {
                code: error.code,
                message: error.message
            });

            if (error.code === "email_not_confirmed") {
                pinError.textContent =
                    "Please confirm your email before signing in.";
            } else if (
                error.code === "too_many_requests" ||
                error.status === 429
            ) {
                pinError.textContent =
                    "Too many attempts. Please try again later.";
            } else {
                pinError.textContent =
                    "Invalid email or password. Please check your credentials.";
            }

            return;
        }

        authenticated = true;

        const authUser = data.user;

        if (!authUser?.email) {
            throw new Error("AUTH_USER_EMAIL_MISSING");
        }

        // 2. Fetch the profile.
        // Normalize email for case-insensitive matching.
        const authEmail = authUser.email.trim().toLowerCase();

        const { data: profiles, error: userError } =
            await supabase
                .from("users")
                .select("uid, email, name, role, status")
                .ilike("email", authEmail)
                .limit(2);

        if (userError) {
            console.error("Profile query error:", userError);
            throw new Error("PROFILE_QUERY_FAILED");
        }

        console.log("Authenticated email:", authEmail);
        console.log("Matching profile count:", profiles?.length ?? 0);

        // Avoid silently accepting missing or duplicate profiles.
        if (!profiles || profiles.length !== 1) {
            throw new Error(
                profiles?.length > 1
                    ? "DUPLICATE_USER_PROFILES"
                    : "USER_PROFILE_NOT_FOUND"
            );
        }

        const user = profiles[0];

        console.log("Profile role:", user.role);
        console.log("Profile status:", user.status);
        console.log("Selected role:", selectedRole);

        // 3. Verify email, role and account status
        const actualRole = normalizeRole(user.role);
        const requestedRole = normalizeRole(selectedRole);
        const profileEmail = String(user.email ?? "")
            .trim()
            .toLowerCase();
        const status = String(user.status ?? "")
            .trim()
            .toLowerCase();

        if (profileEmail !== authEmail) {
            throw new Error("PROFILE_EMAIL_MISMATCH");
        }

        if (actualRole !== requestedRole) {
            throw new Error("ROLE_MISMATCH");
        }

        if (status !== "active") {
            throw new Error("ACCOUNT_NOT_ACTIVE");
        }

        if (!destinations[actualRole]) {
            throw new Error("INVALID_ROLE");
        }

        // 4. Store display information
        sessionStorage.setItem(
            "unitapUserId",
            String(user.uid || authUser.id)
        );
        sessionStorage.setItem("unitapRole", actualRole);
        sessionStorage.setItem("unitapUserName", user.name || "");

        // 5. Redirect
        window.location.assign(destinations[actualRole]);

    } catch (error) {
        console.error("Login/profile verification failed:", {
            code: error.code,
            message: error.message
        });

        if (error.message === "USER_PROFILE_NOT_FOUND") {
            pinError.textContent =
                "Login succeeded, but your user profile was not found. Contact your administrator.";
        } else if (error.message === "DUPLICATE_USER_PROFILES") {
            pinError.textContent =
                "Multiple user profiles found. Please contact your administrator.";
        } else if (error.message === "PROFILE_QUERY_FAILED") {
            pinError.textContent =
                "Unable to read your user profile. Check Supabase table permissions (RLS).";
        } else if (error.message === "ROLE_MISMATCH") {
            pinError.textContent =
                "You selected the wrong role for this account.";
        } else if (error.message === "ACCOUNT_NOT_ACTIVE") {
            pinError.textContent =
                "Your account is not active. Please contact your administrator.";
        } else if (error.message === "PROFILE_EMAIL_MISMATCH") {
            pinError.textContent =
                "Your profile email does not match your login email.";
        } else if (error.message === "INVALID_ROLE") {
            pinError.textContent =
                "Your account has an invalid role. Please contact your administrator.";
        } else {
            pinError.textContent =
                "Login verification failed. Check the browser Console for details.";
        }

        // Sign out only if authentication succeeded but profile
        // verification failed.
        if (authenticated) {
            const { error: signOutError } =
                await supabase.auth.signOut();

            if (signOutError) {
                console.error("Sign-out failed:", signOutError.message);
            }
        }

    } finally {
        isVerifying = false;
        verifyBtn.disabled = false;

        if (label) label.textContent = "Sign In";
    }
});

// Reset login form
function resetLoginForm() {
    pinInput.value = "";
    passwordInput.value = "";
    passwordInput.type = "password";

    pinError.textContent = "";

    togglePin.textContent = "Show";
    togglePin.setAttribute("aria-pressed", "false");

    verifyBtn.disabled = false;

    const label = verifyBtn.querySelector("span");
    if (label) label.textContent = "Sign In";
}

// Initial state
continueBtn.disabled = true;

roleCards.forEach((card) => {
    card.classList.remove("selected");
    card.setAttribute("aria-pressed", "false");
});

resetLoginForm();

console.log("UniTap login initialized.");