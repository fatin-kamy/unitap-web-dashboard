import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDate,
    formatMalaysiaTime,
    getMalaysiaDateKey,
    getMalaysiaHeaderDate
} from "./utils/dateUtils.js";

console.log("admin-dashboard.js connected");

// =================================================
// SESSION & ADMIN VERIFICATION
// =================================================

const LOGIN_PAGE = "/src/index.html";
const ONLINE_THRESHOLD_MS = 2 * 60 * 1000;

const userId = sessionStorage.getItem("unitapUserId");
const role = sessionStorage.getItem("unitapRole");
const logoutBtn = document.getElementById("logoutBtn");

let adminVerified = false;
let terminals = [];
let terminalRealtimeChannel = null;
let dashboardRefreshInterval = null;

const $ = id => document.getElementById(id);

function redirectToLogin() {
    sessionStorage.removeItem("unitapUserId");
    sessionStorage.removeItem("unitapRole");
    sessionStorage.removeItem("unitapUserName");
    window.location.replace(LOGIN_PAGE);
}

async function verifyAdmin() {
    if (!userId || role !== "admin") {
        alert("Please login using an admin account.");
        redirectToLogin();
        return;
    }

    try {
        const {
            data: { user: authUser },
            error: authError
        } = await supabase.auth.getUser();

        if (authError || !authUser || authUser.id !== userId) {
            alert("Session expired. Please login again.");
            redirectToLogin();
            return;
        }

        const { data: profile, error: profileError } = await supabase
            .from("users")
            .select("id, uid, email, name, role, status")
            .eq("uid", authUser.id)
            .maybeSingle();

        if (profileError || !profile) {
            alert("Admin profile not found in Supabase.");
            redirectToLogin();
            return;
        }

        const actualRole = String(profile.role || "").trim().toLowerCase();
        const actualStatus = String(profile.status || "").trim().toLowerCase();
        const profileEmail = String(profile.email || "").trim().toLowerCase();
        const authEmail = String(authUser.email || "").trim().toLowerCase();

        if (
            actualRole !== "admin" ||
            actualStatus !== "active" ||
            profileEmail !== authEmail
        ) {
            alert("Access denied. Admin access only.");
            redirectToLogin();
            return;
        }

        sessionStorage.setItem("unitapUserId", String(profile.uid));
        sessionStorage.setItem("unitapRole", actualRole);
        sessionStorage.setItem("unitapUserName", profile.name || "");

        adminVerified = true;
        await initializeDashboard();
    } catch (error) {
        console.error("Admin verification failed:", error);
        alert("Unable to verify admin profile. Please try again.");
    }
}

// =================================================
// HELPERS (MALAYSIA TIMEZONE & FORMATTING)
// =================================================

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function setStat(id, value) {
    const element = $(id);
    if (element) element.textContent = String(value);
}

function getCategoryIcon(category = "") {
    const cat = String(category).toLowerCase();
    if (cat.includes("user")) return { icon: "♙", bg: "purple-bg" };
    if (cat.includes("terminal")) return { icon: "▣", bg: "orange-bg" };
    if (cat.includes("pos") || cat.includes("transaction")) return { icon: "↗", bg: "pink-bg" };
    return { icon: "⚙", bg: "orange-bg" };
}

function getTerminalStatus(terminal) {
    const rawStatus = String(terminal.status || "").trim().toLowerCase();
    if (rawStatus === "maintenance") return "Maintenance";

    const lastSeen = terminal.lastSeen ?? terminal.last_seen;
    if (!lastSeen) {
        return rawStatus === "active" || rawStatus === "online" ? "Online" : "Offline";
    }

    const date = new Date(lastSeen);
    if (Number.isNaN(date.getTime())) return "Offline";

    const age = Date.now() - date.getTime();
    return age >= 0 && age <= ONLINE_THRESHOLD_MS ? "Online" : "Offline";
}

// =================================================
// LOAD OVERVIEW STATISTICS & RECENT ACTIVITY
// =================================================

async function loadOverviewStats() {
    const todayKey = getMalaysiaDateKey();

    const results = await Promise.allSettled([
        supabase.from("users").select("id, role, status"),
        supabase.from("pos_transactions").select("id, timestamp"),
        supabase
            .from("systemActivity")
            .select("id, createdAt, level, category, description, performedBy")
            .order("createdAt", { ascending: false })
            .limit(5)
    ]);

    let successCount = 0;

    // 1. USERS & ACTIVE SELLERS (role = staff / seller)
    if (results[0].status === "fulfilled" && !results[0].value.error) {
        const data = results[0].value.data || [];
        successCount++;

        setStat("totalUsers", data.length);
        setStat(
            "totalSellers",
            data.filter(user => {
                const r = String(user.role || "").toLowerCase();
                const s = String(user.status || "").toLowerCase();
                return (r === "staff" || r === "seller") && s === "active";
            }).length
        );
    } else {
        console.error("Failed to load users:", results[0]);
        setStat("totalUsers", "—");
        setStat("totalSellers", "—");
    }

    // 2. TODAY'S TRANSACTIONS (MYT)
    if (results[1].status === "fulfilled" && !results[1].value.error) {
        const txList = results[1].value.data || [];
        successCount++;

        const todayCount = txList.filter(tx => {
            const rawTime = tx.timestamp || tx.created_at;
            return rawTime && getMalaysiaDateKey(rawTime) === todayKey;
        }).length;

        setStat("todayTransactions", todayCount);
    } else {
        console.error("Failed to load transactions:", results[1]);
        setStat("todayTransactions", "—");
    }

    // 3. RECENT SYSTEM ACTIVITY
    if (results[2].status === "fulfilled" && !results[2].value.error) {
        successCount++;
        renderRecentActivity(results[2].value.data || []);
    } else {
        console.error("Failed to load systemActivity:", results[2]);
        renderRecentActivity([]);
    }

    // 4. CONNECTION BANNER
    const bannerTitle = document.querySelector(".system-banner-copy strong");
    const bannerText = document.querySelector(".system-banner-copy p");
    const statusPill = document.querySelector(".demo-pill, .connected-pill");

    if (successCount === 3) {
        if (bannerTitle) bannerTitle.textContent = "System operational";
        if (bannerText) {
            bannerText.textContent =
                "Overview statistics and recent system activity are live from Supabase.";
        }
        if (statusPill) {
            statusPill.textContent = "LIVE";
            statusPill.classList.remove("demo-pill");
            statusPill.classList.add("connected-pill");
        }
    } else {
        if (bannerTitle) bannerTitle.textContent = "Partial data loaded";
        if (bannerText) {
            bannerText.textContent =
                "Some overview records could not be loaded. Check Supabase RLS policies.";
        }
        if (statusPill) statusPill.textContent = "PARTIAL DATA";
    }
}

function renderRecentActivity(activities) {
    const container = $("activityList");
    if (!container) return;

    if (!activities.length) {
        container.innerHTML = `
            <div class="activity-item">
                <span class="activity-icon purple-bg">⚙</span>
                <div class="activity-copy">
                    <strong>No recent activity</strong>
                    <p>No system activity records found in Supabase.</p>
                </div>
                <time>—</time>
            </div>
        `;
        return;
    }

    container.innerHTML = activities
        .map(activity => {
            const { icon, bg } = getCategoryIcon(activity.category);
            const dateStr = formatMalaysiaDate(activity.createdAt);
            const timeStr = formatMalaysiaTime(activity.createdAt);

            return `
                <div class="activity-item">
                    <span class="activity-icon ${bg}">${icon}</span>
                    <div class="activity-copy">
                        <strong>${escapeHTML(activity.category || "System")} · ${escapeHTML(activity.level || "Info")}</strong>
                        <p>
                            ${escapeHTML(activity.description || "No description")}
                            ${activity.performedBy ? ` — ${escapeHTML(activity.performedBy)}` : ""}
                        </p>
                    </div>
                    <time>${escapeHTML(dateStr)} · ${escapeHTML(timeStr)}</time>
                </div>
            `;
        })
        .join("");
}

// =================================================
// LOAD TERMINALS FROM SUPABASE
// =================================================

async function loadTerminals() {
    const { data, error } = await supabase
        .from("terminals")
        .select("*")
        .order("id", { ascending: true });

    if (error) {
        console.error("Failed to load terminals:", error);
        setStat("totalTerminals", "—");
        setStat("onlineTerminals", "—");
        return;
    }

    terminals = data || [];

    setStat(
        "onlineTerminals",
        terminals.filter(t => getTerminalStatus(t) === "Online").length
    );
    setStat("totalTerminals", terminals.length);
}

function initializeTerminalRealtime() {
    if (terminalRealtimeChannel) return;

    terminalRealtimeChannel = supabase
        .channel("dashboard-terminals")
        .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "terminals" },
            () => loadTerminals()
        )
        .subscribe();
}

// =================================================
// INITIALIZE & CLEANUP
// =================================================

async function initializeDashboard() {
    if (!adminVerified) return;

    const currentDate = $("currentDate");
    if (currentDate) {
        currentDate.textContent = getMalaysiaHeaderDate();
    }

    await Promise.all([loadOverviewStats(), loadTerminals()]);
    initializeTerminalRealtime();

    if (dashboardRefreshInterval) clearInterval(dashboardRefreshInterval);
    dashboardRefreshInterval = setInterval(() => {
        loadOverviewStats();
        loadTerminals();
    }, 15000);
}

if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
        if (dashboardRefreshInterval) clearInterval(dashboardRefreshInterval);
        if (terminalRealtimeChannel) {
            await supabase.removeChannel(terminalRealtimeChannel);
            terminalRealtimeChannel = null;
        }
        redirectToLogin();
    });
}

window.addEventListener("pagehide", () => {
    if (dashboardRefreshInterval) clearInterval(dashboardRefreshInterval);
    if (terminalRealtimeChannel) {
        supabase.removeChannel(terminalRealtimeChannel);
        terminalRealtimeChannel = null;
    }
});

verifyAdmin();