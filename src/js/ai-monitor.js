import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDate,
    formatMalaysiaTime,
    getMalaysiaHeaderDate
} from "../js/utils/dateUtils.js";

const PAGE_SIZE = 8;
const TERMINAL_ONLINE_MAX_MINUTES = 3;
const AUTO_REFRESH_MS = 15000;

let aiResults = [];
let filteredResults = [];
let currentPage = 1;
let isLoading = false;

const $ = id => document.getElementById(id);

function money(value) {
    const amount = Number(value ?? 0);
    return "RM " + (Number.isFinite(amount) ? amount : 0).toLocaleString("en-MY", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = String(value ?? "");
}

function getCategoryLabel(category) {
    const map = {
        transaction_anomaly: "Transaction AI",
        inventory_alert: "Koperasi Stock",
        sales_summary: "Daily Insight",
        weekly_review: "Weekly Review",
        monthly_review: "Monthly Review",
        access_audit: "Admin Access"
    };
    return map[category] || "AI Analysis";
}

function showTableMessage(message) {
    const body = $("aiResultsTableBody");
    if (!body) return;
    body.innerHTML = `<tr><td colspan="5" class="empty-state">${message}</td></tr>`;
}

function mapAIResult(data) {
    const amount = Number(data.amount);
    const isUnusual = Boolean(data.anomaly_flag);

    return {
        id: data.id ?? data.transaction_id,
        transactionId: data.transaction_id || "—",
        sellerId: data.sellerId || "KOPERASI",
        category: data.category || "transaction_anomaly",
        severity: data.severity || (isUnusual ? "warning" : "info"),
        title: data.title || (isUnusual ? "Unusual Activity" : "Normal Activity"),
        summary: data.summary || "Within expected parameters.",
        amount: Number.isFinite(amount) ? amount : 0,
        isUnusual,
        rawTimestamp: data.analyzed_at ?? null
    };
}

function renderPeriodicCards(transactions = []) {
    const daily = aiResults.find(item => item.category === "sales_summary");
    const weekly = aiResults.find(item => item.category === "weekly_review");
    const monthly = aiResults.find(item => item.category === "monthly_review");

    // Sandaran kiraan langsung daripada pos_transactions (Zon Masa Malaysia UTC+8)
    const nowMyt = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const todayKey = nowMyt.toISOString().slice(0, 10);
    const monthKey = nowMyt.toISOString().slice(0, 7);

    const todayTx = transactions.filter(tx => {
        if (!tx.timestamp) return false;
        const txMyt = new Date(new Date(tx.timestamp).getTime() + 8 * 60 * 60 * 1000);
        return txMyt.toISOString().slice(0, 10) === todayKey;
    });

    const monthTx = transactions.filter(tx => {
        if (!tx.timestamp) return false;
        const txMyt = new Date(new Date(tx.timestamp).getTime() + 8 * 60 * 60 * 1000);
        return txMyt.toISOString().slice(0, 7) === monthKey;
    });

    const todaySum = todayTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const monthSum = monthTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);

    // 1. Kad Daily Insights
    if (daily) {
        setText("dailyInsightValue", money(daily.amount));
        setText("dailyInsightSummary", daily.summary);
    } else {
        setText("dailyInsightValue", money(todaySum));
        setText("dailyInsightSummary", `${todayTx.length} transaksi hari ini (${todayKey}).`);
    }

    // 2. Kad Weekly Review
    if (weekly) {
        setText("weeklyReviewValue", money(weekly.amount));
        setText("weeklyReviewSummary", `${weekly.title} • ${weekly.summary}`);
    } else {
        setText("weeklyReviewValue", money(todaySum));
        setText("weeklyReviewSummary", "Jalankan train_model.py untuk ringkasan mingguan AI.");
    }

    // 3. Kad Monthly Review
    if (monthly) {
        setText("monthlyReviewValue", money(monthly.amount));
        setText("monthlyReviewSummary", `${monthly.title} • ${monthly.summary}`);
    } else {
        setText("monthlyReviewValue", money(monthSum));
        setText("monthlyReviewSummary", `${monthTx.length} transaksi bulan ${monthKey}.`);
    }
}

function isTerminalCurrentlyOnline(terminal, nowMs) {
    const rawStatus = String(terminal?.status || "").toLowerCase();
    const rawLastSeen = terminal?.last_seen ?? terminal?.lastSeen ?? terminal?.updated_at ?? null;

    if (rawLastSeen) {
        const lastSeenMs = new Date(rawLastSeen).getTime();
        if (!Number.isNaN(lastSeenMs)) {
            const diffMinutes = (nowMs - lastSeenMs) / 60000;
            return diffMinutes <= TERMINAL_ONLINE_MAX_MINUTES && rawStatus !== "offline";
        }
    }

    return rawStatus === "online";
}

async function loadMonitoringData() {
    if (isLoading) return;
    isLoading = true;
    showTableMessage("Loading AI monitoring results...");

    try {
        const [aiRes, txRes, prodRes, termRes] = await Promise.all([
            supabase.from("ai_monitoring_results").select("*").order("analyzed_at", { ascending: false }),
            supabase.from("pos_transactions").select("amount, timestamp"),
            supabase.from("products").select("id, isActive"),
            supabase.from("terminals").select("*")
        ]);

        if (aiRes.error) throw aiRes.error;
        if (txRes.error) throw txRes.error;

        aiResults = (aiRes.data || []).map(mapAIResult);
        const transactions = txRes.data || [];
        const totalSales = transactions.reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
        const activeProducts = (prodRes.data || []).filter(p => p.isActive === true).length;
        const alertCount = aiResults.filter(item => item.isUnusual).length;

        // 1. Update 4 Kad Statistik Atas
        setText("salesTotalAmount", money(totalSales));
        setText("salesTotalTransactions", transactions.length.toLocaleString("en-MY"));
        setText("salesActiveProducts", activeProducts.toLocaleString("en-MY"));
        setText("aiUnusualTransactions", alertCount.toLocaleString("en-MY"));

        // 2. Update 3 Kad Daily Insights, Weekly Review & Monthly Review
        renderPeriodicCards(transactions);

        // 3. Update System Health (Status Terminal Sebenar)
        const terminals = termRes.data || [];
        const nowMs = Date.now();
        const onlineTerminals = terminals.filter(t => isTerminalCurrentlyOnline(t, nowMs)).length;

        setText("healthDbStatus", "Connected");
        setText("aiModelStatus", "Active");
        setText("healthTerminalStatus", `${onlineTerminals} / ${terminals.length} Online`);
        setText("healthScoreValue", onlineTerminals > 0 ? "100%" : "85%");
        setText("healthScoreLabel", onlineTerminals > 0 ? "Healthy" : "Standby");

        renderAlerts();
        applyFilters();
    } catch (error) {
        console.error("AI Monitoring error:", error);
        setText("healthDbStatus", "Error");
        setText("aiModelStatus", "Offline");
        showTableMessage("Unable to load AI monitoring results.");
    } finally {
        isLoading = false;
    }
}

function renderAlerts() {
    const alertList = $("alertList");
    const priorityItems = aiResults.filter(item => item.isUnusual);

    setText("alertCount", `${priorityItems.length} ${priorityItems.length === 1 ? "alert" : "alerts"}`);
    if (!alertList) return;

    if (priorityItems.length === 0) {
        alertList.innerHTML = `<p class="empty-state">Tiada amaran kritikal dikesan buat masa ini.</p>`;
        return;
    }

    alertList.innerHTML = priorityItems.slice(0, 5).map(item => {
        const isCritical = item.severity === "critical";
        const symbolClass = isCritical ? "pink-symbol" : "warning-symbol";
        const levelClass = isCritical ? "pink-level" : "warning-level";
        const levelText = isCritical ? "Critical" : "Warning";

        return `
            <div class="alert-item">
                <span class="alert-symbol ${symbolClass}">!</span>
                <div class="alert-copy">
                    <strong>${item.title}</strong>
                    <p>${item.summary}</p>
                    <span>${getCategoryLabel(item.category)} • ${formatMalaysiaDate(item.rawTimestamp)} ${formatMalaysiaTime(item.rawTimestamp)}</span>
                </div>
                <span class="alert-level ${levelClass}">${levelText}</span>
            </div>
        `;
    }).join("");
}

function applyFilters() {
    const search = ($("aiResultsSearch")?.value || "").trim().toLowerCase();
    const filter = $("aiResultsFilter")?.value || "all";

    filteredResults = aiResults.filter(item => {
        const matchesSearch =
            item.transactionId.toLowerCase().includes(search) ||
            item.title.toLowerCase().includes(search) ||
            item.summary.toLowerCase().includes(search) ||
            item.sellerId.toLowerCase().includes(search) ||
            getCategoryLabel(item.category).toLowerCase().includes(search);

        const matchesFilter =
            filter === "all" ||
            (filter === "unusual" && item.isUnusual) ||
            (filter === "normal" && !item.isUnusual);

        return matchesSearch && matchesFilter;
    });

    currentPage = 1;
    renderTable();
}

function renderTable() {
    const body = $("aiResultsTableBody");
    if (!body) return;

    const start = (currentPage - 1) * PAGE_SIZE;
    const pageItems = filteredResults.slice(start, start + PAGE_SIZE);

    if (pageItems.length === 0) {
        showTableMessage(aiResults.length ? "No records match your filter." : "No AI results yet. Run train_model.py.");
    } else {
        body.innerHTML = pageItems.map(item => `
            <tr>
                <td>
                    <span class="terminal-id">${item.transactionId}</span>
                    <span class="terminal-secondary">${getCategoryLabel(item.category)} (${item.sellerId})</span>
                </td>
                <td>
                    <strong>${
                        item.category === "access_audit"
                            ? `${item.amount} ${item.amount === 1 ? "entry" : "entries"}`
                            : money(item.amount)
                    }</strong>
                </td>
                <td>
                    <strong>${item.title}</strong>
                    <span class="terminal-secondary">${item.summary}</span>
                </td>
                <td>
                    <span class="status-badge ${item.isUnusual ? "offline" : "online"}">
                        ${item.isUnusual ? "Alert" : "Summary"}
                    </span>
                </td>
                <td>
                    <span>${formatMalaysiaDate(item.rawTimestamp)}</span>
                    <span class="terminal-secondary">${formatMalaysiaTime(item.rawTimestamp)}</span>
                </td>
            </tr>
        `).join("");
    }

    const end = Math.min(start + PAGE_SIZE, filteredResults.length);
    setText("aiResultsCount", filteredResults.length ? `Showing ${start + 1}–${end} of ${filteredResults.length}` : "0 results");
    renderPagination(Math.ceil(filteredResults.length / PAGE_SIZE));
}

function renderPagination(totalPages) {
    const pagination = $("pagination");
    if (!pagination) return;
    pagination.replaceChildren();
    if (totalPages <= 1) return;

    for (let page = 1; page <= totalPages; page++) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `action-btn ${page === currentPage ? "inspect-btn" : ""}`;
        btn.textContent = String(page);
        btn.onclick = () => { currentPage = page; renderTable(); };
        pagination.appendChild(btn);
    }
}

$("aiResultsSearch")?.addEventListener("input", applyFilters);
$("aiResultsFilter")?.addEventListener("change", applyFilters);

$("clearAiResultsBtn")?.addEventListener("click", async () => {
    if (!confirm("Padam semua rekod amaran AI daripada paparan?")) return;

    const btn = $("clearAiResultsBtn");
    if (btn) btn.disabled = true;

    try {
        const { data, error } = await supabase
            .from("ai_monitoring_results")
            .delete()
            .not("transaction_id", "is", null)
            .select("transaction_id");

        if (error) {
            alert("Gagal memadam: " + error.message);
            return;
        }

        if (!data || data.length === 0) {
            alert("Tiada rekod dipadam. Sila jalankan polisi DELETE SQL di Supabase terlebih dahulu.");
            return;
        }

        await loadMonitoringData();
    } finally {
        if (btn) btn.disabled = false;
    }
});

function startLiveHeaderClock() {
    const update = () => {
        const timePart = new Date().toLocaleTimeString("en-MY", {
            timeZone: "Asia/Kuala_Lumpur",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: true
        });
        setText("currentDate", `${getMalaysiaHeaderDate()} • ${timePart}`);
    };
    update();
    setInterval(update, 1000);
}

startLiveHeaderClock();
loadMonitoringData();
setInterval(() => {
    loadMonitoringData();
}, AUTO_REFRESH_MS);