import { supabase } from "../supabaseClient.js";

const defaults = {
    profile: {
        sellerName: "Seller Account",
        sellerEmail: ""
    },
    store: {
        storeName: "UniTap Campus Store",
        storePhone: "",
        storeAddress: ""
    },
    preferences: {
        lowStock: 10
    }
};

let currentUser = null;
let userRef = null;
let lockedEmail = "";

const navButtons = document.querySelectorAll(".settings-nav button");
const sections = document.querySelectorAll(".settings-section");

navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
        const target = btn.dataset.section;
        navButtons.forEach((b) => b.classList.toggle("active", b === btn));
        sections.forEach((sec) => sec.classList.toggle("active", sec.id === `section-${target}`));
    });
});

function formatDate() {
    const el = document.getElementById("currentDate");
    if (!el) return;
    el.textContent = new Date().toLocaleDateString("en-MY", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

function getInitial(name) {
    const clean = (name || "").trim();
    return clean ? clean.charAt(0).toUpperCase() : "S";
}

function applySellerAvatar() {
    const name = (currentUser?.name || defaults.profile.sellerName).trim() || "Seller Account";
    const initial = getInitial(name);

    sessionStorage.setItem("unitapSellerName", name);
    sessionStorage.setItem("unitapSellerAvatar", initial);

    document.querySelectorAll(".seller-avatar, .sidebar .profile-avatar, #largeAvatar")
        .forEach((el) => {
            el.textContent = initial;
        });

    document.querySelectorAll(".sidebar .profile-info strong, #profilePreviewName")
        .forEach((el) => {
            el.textContent = name;
        });
}

function showMessage(container, text, isError = false) {
    if (!container) return;
    container.textContent = text;
    container.classList.toggle("error", isError);
    container.classList.toggle("success", !isError && Boolean(text));
}

function fillFormValues(form, data) {
    if (!form || !data) return;
    Array.from(form.elements).forEach((input) => {
        if (!input.name || !(input.name in data)) return;
        const value = data[input.name];
        if (input.type === "checkbox") {
            input.checked = value === true;
        } else {
            input.value = value ?? "";
        }
    });
}

function readFormValues(form) {
    const result = {};
    Array.from(form.elements).forEach((el) => {
        if (!el.name) return;
        if (el.type === "checkbox") {
            result[el.name] = el.checked;
        } else if (el.type === "number") {
            const num = Number.parseInt(el.value, 10);
            result[el.name] = Number.isNaN(num) ? 0 : Math.max(0, num);
        } else {
            result[el.name] = el.value.trim();
        }
    });
    return result;
}

async function resolveAuthenticatedUser() {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session?.user) {
        window.location.href = "../index.html";
        return null;
    }

    const authUser = session.user;
    lockedEmail = authUser.email || "";

    const { data: userRow, error: userError } = await supabase
        .from("users")
        .select("id, uid, name, email, role, status")
        .eq("uid", authUser.id)
        .maybeSingle();

    if (userError || !userRow) {
        return null;
    }

    if (userRow.status && userRow.status !== "active") {
        return null;
    }

    if (userRow.role && !["staff", "admin"].includes(userRow.role)) {
        return null;
    }

    userRef = userRow.id;
    lockedEmail = authUser.email || userRow.email || "";

    return {
        id: userRow.id,
        uid: authUser.id,
        name: userRow.name || defaults.profile.sellerName,
        email: lockedEmail,
        role: userRow.role || "staff"
    };
}

async function loadSettings() {
    currentUser = await resolveAuthenticatedUser();
    if (!currentUser || !userRef) return;

    const { data: row, error } = await supabase
        .from("user_settings")
        .select("userId, profile, store, preferences")
        .eq("userId", userRef)
        .maybeSingle();

    if (error) {
        console.error("Failed to load user_settings:", error);
    }

    const mergedProfile = {
        sellerName: row?.profile?.sellerName || currentUser.name || defaults.profile.sellerName,
        sellerEmail: lockedEmail
    };

    const mergedStore = {
        storeName: row?.store?.storeName || defaults.store.storeName,
        storePhone: row?.store?.storePhone || defaults.store.storePhone,
        storeAddress: row?.store?.storeAddress || defaults.store.storeAddress
    };

    const mergedPreferences = {
        lowStock: typeof row?.preferences?.lowStock === "number"
            ? Math.max(0, row.preferences.lowStock)
            : defaults.preferences.lowStock
    };

    currentUser.name = mergedProfile.sellerName;

    fillFormValues(document.getElementById("profileForm"), mergedProfile);
    fillFormValues(document.getElementById("storeForm"), mergedStore);
    fillFormValues(document.getElementById("posForm"), mergedPreferences);
    applySellerAvatar();
}

async function upsertUserSettings(patch) {
    if (!userRef) {
        throw new Error("User reference not found.");
    }

    const { data: existing } = await supabase
        .from("user_settings")
        .select("profile, store, preferences")
        .eq("userId", userRef)
        .maybeSingle();

    const payload = {
        userId: userRef,
        profile: {
            sellerName: patch.profile?.sellerName ?? existing?.profile?.sellerName ?? defaults.profile.sellerName,
            sellerEmail: lockedEmail
        },
        store: {
            storeName: patch.store?.storeName ?? existing?.store?.storeName ?? defaults.store.storeName,
            storePhone: patch.store?.storePhone ?? existing?.store?.storePhone ?? defaults.store.storePhone,
            storeAddress: patch.store?.storeAddress ?? existing?.store?.storeAddress ?? defaults.store.storeAddress
        },
        preferences: {
            lowStock: typeof patch.preferences?.lowStock === "number"
                ? Math.max(0, patch.preferences.lowStock)
                : (typeof existing?.preferences?.lowStock === "number"
                    ? Math.max(0, existing.preferences.lowStock)
                    : defaults.preferences.lowStock)
        },
        updatedAt: new Date().toISOString()
    };

    const { error } = await supabase
        .from("user_settings")
        .upsert(payload, { onConflict: "userId" });

    if (error) {
        throw error;
    }

    return payload;
}

function attachFormHandlers() {
    const profileForm = document.getElementById("profileForm");
    const storeForm = document.getElementById("storeForm");
    const posForm = document.getElementById("posForm");

    profileForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msgEl = profileForm.querySelector(".message");
        if (!currentUser || !userRef) {
            showMessage(msgEl, "Session is still loading. Please try again.", true);
            return;
        }

        const values = readFormValues(profileForm);
        const nextProfile = {
            sellerName: values.sellerName || defaults.profile.sellerName,
            sellerEmail: lockedEmail
        };

        try {
            await upsertUserSettings({ profile: nextProfile });
            currentUser.name = nextProfile.sellerName;
            fillFormValues(profileForm, nextProfile);
            applySellerAvatar();
            showMessage(msgEl, "Profile saved.");
        } catch (err) {
            console.error(err);
            showMessage(msgEl, err.message || "Failed to save profile.", true);
        }
    });

    storeForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msgEl = storeForm.querySelector(".message");
        if (!currentUser || !userRef) {
            showMessage(msgEl, "Session is still loading. Please try again.", true);
            return;
        }

        const values = readFormValues(storeForm);
        const nextStore = {
            storeName: values.storeName || defaults.store.storeName,
            storePhone: values.storePhone || "",
            storeAddress: values.storeAddress || ""
        };

        try {
            await upsertUserSettings({ store: nextStore });
            fillFormValues(storeForm, nextStore);
            showMessage(msgEl, "Store details saved.");
        } catch (err) {
            console.error(err);
            showMessage(msgEl, err.message || "Failed to save store details.", true);
        }
    });

    posForm?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const msgEl = posForm.querySelector(".message");
        if (!currentUser || !userRef) {
            showMessage(msgEl, "Session is still loading. Please try again.", true);
            return;
        }

        const values = readFormValues(posForm);
        const nextPreferences = {
            lowStock: typeof values.lowStock === "number" ? values.lowStock : defaults.preferences.lowStock
        };

        try {
            await upsertUserSettings({ preferences: nextPreferences });
            fillFormValues(posForm, nextPreferences);
            showMessage(msgEl, "POS preferences saved.");
        } catch (err) {
            console.error(err);
            showMessage(msgEl, err.message || "Failed to save POS preferences.", true);
        }
    });

    document.querySelectorAll(".reset-section").forEach((btn) => {
        btn.addEventListener("click", () => {
            const form = btn.closest("form");
            const type = form?.dataset.storage;
            const msgEl = form?.querySelector(".message");

            if (type === "profile") {
                fillFormValues(form, { ...defaults.profile, sellerEmail: lockedEmail });
            } else if (type === "store") {
                fillFormValues(form, defaults.store);
            } else if (type === "pos") {
                fillFormValues(form, defaults.preferences);
            }

            showMessage(msgEl, "Fields reset to default values. Click Save to apply.");
        });
    });
}

formatDate();
attachFormHandlers();
loadSettings();