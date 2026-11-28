// =====================================================
// UniTap Seller Dashboard — Supabase
// File: src/js/seller-dashboard.js
// =====================================================

import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDate,
    formatMalaysiaTime,
    getMalaysiaDateKey,
    getMalaysiaHeaderDate
} from "./utils/dateUtils.js";

console.log("UniTap Seller Dashboard connected to Supabase");

// =====================================================
// STATE
// =====================================================

let currentSellerId = null;
let currentAuthUser = null;
let currentProfile = null;

let transactions = [];
let filteredTransactions = [];
let products = [];
let categories = [];

let realtimeChannel = null;
let dashboardLoading = false;

const $ = (id) => document.getElementById(id);

// =====================================================
// AUTHENTICATION & INITIALIZATION
// =====================================================

async function initializeDashboard() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user) {
            window.location.href = "../index.html";
            return;
        }

        currentAuthUser = user;

        // Resolve the application profile.
        // users.uid = Supabase Auth UUID.
        // users.id  = application ID, e.g. STF03.
        const { data: profile, error: profileError } =
            await supabase
                .from("users")
                .select("*")
                .eq("uid", user.id)
                .maybeSingle();

        if (profileError) throw profileError;

        if (!profile) {
            throw new Error("Seller profile not found.");
        }

        if (
            !["staff", "seller"].includes(
                String(profile.role || "").toLowerCase()
            ) ||
            String(profile.status || "").toLowerCase() !== "active"
        ) {
            throw new Error(
                "This account is not an active seller account."
            );
        }

        // Prevent an admin from accessing the seller dashboard.
        const sessionRole = String(
            sessionStorage.getItem("unitapRole") || ""
        ).toLowerCase();

        if (
            sessionRole &&
            !["staff", "seller"].includes(sessionRole)
        ) {
            throw new Error("Invalid seller session.");
        }

        currentProfile = profile;
        currentSellerId = profile.id;

        sessionStorage.setItem("unitapRole", "staff");
        sessionStorage.setItem("unitapUserId", user.id);
        sessionStorage.setItem(
            "unitapUserName",
            profile.name || "Seller"
        );

        if ($("sellerEmail")) {
            $("sellerEmail").textContent =
                user.email || profile.email || "";
        }

        if ($("currentDate")) {
            $("currentDate").textContent = getMalaysiaHeaderDate();
        }

        updateSellerProfile();

        await refreshDashboardData();
        subscribeToRealtime();

        console.log("Seller dashboard initialized:", currentSellerId);
    } catch (error) {
        console.error("Dashboard initialization failed:", error);

        alert(
            error.message ||
            "Unable to load the seller dashboard. Please log in again."
        );
    }
}

// =====================================================
// SELLER PROFILE
// =====================================================

function updateSellerProfile() {
    if (!currentProfile) return;

    const sellerName = currentProfile.name || "Seller";

    if ($("sellerName")) {
        $("sellerName").textContent = sellerName;
    }

    if ($("welcomeSeller")) {
        $("welcomeSeller").textContent = `Welcome, ${sellerName}`;
    }

    if ($("sellerEmail")) {
        $("sellerEmail").textContent =
            currentAuthUser?.email ||
            currentProfile.email ||
            "";
    }
}

// =====================================================
// LOAD / REFRESH DATA
// =====================================================

async function refreshDashboardData() {
    if (!currentSellerId || dashboardLoading) return;

    dashboardLoading = true;

    try {
        await Promise.all([
            loadProducts(),
            loadCategories(),
            loadTransactions()
        ]);
    } finally {
        dashboardLoading = false;
    }
}

// =====================================================
// PRODUCTS
// Table: public.products
// =====================================================

async function loadProducts() {
    const { data, error } = await supabase
        .from("products")
        .select("*")
        .order("productName", { ascending: true });

    if (error) {
        console.error("Dashboard products error:", error);
        return;
    }

    products = data || [];
    updateProductStats();
}

// =====================================================
// PRODUCT STATS & LOW STOCK
// =====================================================

function updateProductStats() {
    if ($("totalProducts")) {
        $("totalProducts").textContent = products.length;
    }

    const activeProducts = products.filter(
        product => product.isActive !== false
    );

    const lowStockProducts = activeProducts.filter(product => {
        const stock = Number(product.stockQuantity ?? 0);
        const minimum = Number(product.minStockLevel ?? 3);
        return stock <= minimum;
    });

    if ($("lowStockCount")) {
        $("lowStockCount").textContent = lowStockProducts.length;
    }

    if ($("totalStock")) {
        $("totalStock").textContent = activeProducts.reduce(
            (total, product) =>
                total + Number(product.stockQuantity ?? 0),
            0
        );
    }

    renderLowStockProducts(lowStockProducts);
}

// =====================================================
// LOW STOCK TABLE
// =====================================================

function renderLowStockProducts(lowStockProducts) {
    const tbody = $("lowStockTableBody");
    if (!tbody) return;

    tbody.replaceChildren();

    if (!lowStockProducts.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" class="empty">
                    No low-stock products.
                </td>
            </tr>
        `;
        return;
    }

    lowStockProducts.forEach(product => {
        const row = document.createElement("tr");

        const values = [
            product.productName || "Unnamed product",
            Number(product.stockQuantity ?? 0),
            Number(product.minStockLevel ?? 3),
            "Low stock"
        ];

        values.forEach(value => {
            const cell = document.createElement("td");
            cell.textContent = String(value);
            row.appendChild(cell);
        });

        tbody.appendChild(row);
    });
}

// =====================================================
// CATEGORIES
// Table: public.categories
// =====================================================

async function loadCategories() {
    const { data, error } = await supabase
        .from("categories")
        .select("*")
        .eq("isActive", true);

    if (error) {
        console.error("Categories query failed:", error);
        return;
    }

    categories = data || [];

    updateCategoryStats();
    populateCategoryFilters();
}

function updateCategoryStats() {
    if ($("totalCategories")) {
        $("totalCategories").textContent = categories.length;
    }
}

function populateCategoryFilters() {
    const filterIds = [
        "transactionCategoryFilter",
        "reportCategory"
    ];

    filterIds.forEach(id => {
        const select = $(id);
        if (!select) return;

        const previousValue = select.value || "all";

        select.replaceChildren();

        const allOption = document.createElement("option");
        allOption.value = "all";
        allOption.textContent = "All Categories";
        select.appendChild(allOption);

        categories.forEach(category => {
            const name = category.categoryName;
            if (!name) return;

            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            select.appendChild(option);
        });

        select.value = Array.from(select.options).some(
            option => option.value === previousValue
        ) ? previousValue : "all";
    });

    applyTransactionFilters();
    updateSalesReport();
}

// =====================================================
// TRANSACTIONS — ONLY CURRENT SELLER
// Table: public.pos_transactions
// =====================================================

async function loadTransactions() {
    const { data, error } = await supabase
        .from("pos_transactions")
        .select("*")
        .eq("sellerId", currentSellerId)
        .order("timestamp", { ascending: false });

    if (error) {
        console.error("Transactions query failed:", error);
        return;
    }

    transactions = data || [];

    applyTransactionFilters();
    renderTransactionTables();
    updateTransactionStats();
    updateSalesReport();
    updateSalesChart();
}

// =====================================================
// SUPABASE REALTIME
// =====================================================

function subscribeToRealtime() {
    if (realtimeChannel || !currentSellerId) return;

    realtimeChannel = supabase
        .channel(`seller-dashboard-${currentSellerId}`)
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "products"
            },
            () => loadProducts()
        )
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "pos_transactions",
                filter: `sellerId=eq.${currentSellerId}`
            },
            () => loadTransactions()
        )
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "categories"
            },
            () => loadCategories()
        )
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "users",
                filter: `id=eq.${currentSellerId}`
            },
            async () => {
                const { data, error } = await supabase
                    .from("users")
                    .select("*")
                    .eq("uid", currentAuthUser.id)
                    .maybeSingle();

                if (!error && data) {
                    currentProfile = data;
                    updateSellerProfile();
                }
            }
        )
        .subscribe(status => {
            console.log("Seller dashboard Realtime:", status);
        });
}

async function stopDashboardRealtime() {
    if (realtimeChannel) {
        await supabase.removeChannel(realtimeChannel);
        realtimeChannel = null;
    }
}

// =====================================================
// DATE, STATUS & FORMATTING HELPERS
// =====================================================

function isCompletedTransaction(transaction) {
    const status = String(transaction.status || "").trim().toLowerCase();
    return status === "completed" || status === "success";
}

function isFailedTransaction(transaction) {
    const status = String(transaction.status || "").trim().toLowerCase();
    return status === "failed" || status === "cancelled" || status === "canceled";
}

function getDate(timestamp) {
    if (!timestamp) return null;
    if (timestamp instanceof Date) {
        return Number.isNaN(timestamp.getTime()) ? null : timestamp;
    }
    if (timestamp?.toDate) return timestamp.toDate();
    if (timestamp?.toMillis) return new Date(timestamp.toMillis());

    let raw = String(timestamp).trim();
    if (!raw.endsWith("Z") && !/[+-]\d{2}(:\d{2})?$/.test(raw)) {
        raw = raw.replace(" ", "T") + "Z";
    }

    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function getDateValue(timestamp) {
    const date = getDate(timestamp);
    return date ? date.getTime() : 0;
}

function sameDate(dateA, dateB) {
    if (!dateA || !dateB) return false;
    return getMalaysiaDateKey(dateA) === getMalaysiaDateKey(dateB);
}

function formatInputDate(date) {
    return getMalaysiaDateKey(date);
}

function formatFileDate(date) {
    return getMalaysiaDateKey(date) || "report";
}

function safeCssClass(value) {
    return String(value || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "");
}

function capitalize(value) {
    const str = String(value || "").trim();
    return str ? str.charAt(0).toUpperCase() + str.slice(1).toLowerCase() : "";
}

// =====================================================
// TRANSACTION HELPERS
// =====================================================

function getTransactionTotal(transaction) {
    if (
        transaction.amount !== undefined &&
        transaction.amount !== null &&
        Number.isFinite(Number(transaction.amount))
    ) {
        return Number(transaction.amount);
    }

    if (Array.isArray(transaction.items)) {
        return transaction.items.reduce((sum, item) => {
            const quantity = Number(item.quantity ?? 0);

            const total = item.subtotal !== undefined
                ? Number(item.subtotal)
                : item.total !== undefined
                    ? Number(item.total)
                    : Number(item.price ?? item.unitPrice ?? 0) * quantity;

            return sum + (Number.isFinite(total) ? total : 0);
        }, 0);
    }

    return Number(
        transaction.unitPrice ?? transaction.price ?? 0
    ) * Number(transaction.quantity ?? 0);
}

function getTransactionItemName(transaction) {
    if (transaction.item) return String(transaction.item);

    if (Array.isArray(transaction.items) && transaction.items.length) {
        return transaction.items.map(item =>
            item.name ||
            item.productName ||
            item.item ||
            "Unknown"
        ).join(", ");
    }

    return transaction.productName || "Unknown";
}

function getTransactionQuantity(transaction) {
    if (Array.isArray(transaction.items)) {
        return transaction.items.reduce(
            (sum, item) => sum + Number(item.quantity ?? 0),
            0
        );
    }

    return Number(transaction.quantity ?? 1);
}

function getTransactionCategory(transaction) {
    if (transaction.category) {
        return String(transaction.category);
    }

    if (Array.isArray(transaction.items)) {
        const names = transaction.items
            .map(item => item.category)
            .filter(Boolean);

        if (names.length) return names.join(", ");
    }

    return "Others";
}

function transactionMatchesCategory(transaction, category) {
    if (category === "all") return true;
    if (transaction.category === category) return true;

    if (Array.isArray(transaction.items)) {
        return transaction.items.some(
            item => item.category === category
        );
    }

    return false;
}

// =====================================================
// TRANSACTION FILTERS
// =====================================================

function applyTransactionFilters() {
    const search = ($("transactionSearch")?.value || "")
        .trim()
        .toLowerCase();

    const status = $("transactionStatusFilter")?.value || "all";
    const category = $("transactionCategoryFilter")?.value || "all";
    const selectedDate = $("transactionDateFilter")?.value || "";

    filteredTransactions = transactions.filter(transaction => {
        const id = String(
            transaction.transactionId || transaction.id || ""
        ).toLowerCase();

        const item = getTransactionItemName(transaction).toLowerCase();
        const transactionStatus = String(transaction.status || "pending").toLowerCase();

        const matchesSearch =
            !search || id.includes(search) || item.includes(search);

        const matchesStatus =
            status === "all" || transactionStatus === status;

        const matchesCategory =
            transactionMatchesCategory(transaction, category);

        let matchesDate = true;
        if (selectedDate) {
            matchesDate = getMalaysiaDateKey(transaction.timestamp) === selectedDate;
        }

        return (
            matchesSearch &&
            matchesStatus &&
            matchesCategory &&
            matchesDate
        );
    });

    renderTransactionTables();
}

function renderTransactionTables() {
    renderRecentTransactions();
    renderTransactionHistory();
}

function renderRecentTransactions() {
    const tbody = $("recentTransactionTableBody");
    if (!tbody) return;

    tbody.replaceChildren();

    const recent = [...transactions]
        .sort((a, b) => getDateValue(b.timestamp) - getDateValue(a.timestamp))
        .slice(0, 5);

    if (!recent.length) {
        tbody.innerHTML = `
            <tr><td colspan="6" class="empty">No transactions yet.</td></tr>
        `;
        return;
    }

    recent.forEach(transaction => {
        tbody.appendChild(createTransactionRow(transaction, false));
    });
}

function renderTransactionHistory() {
    const tbody = $("transactionTableBody");
    if (!tbody) return;

    tbody.replaceChildren();

    const search = $("transactionSearch")?.value || "";
    const status = $("transactionStatusFilter")?.value || "all";
    const category = $("transactionCategoryFilter")?.value || "all";
    const date = $("transactionDateFilter")?.value || "";

    const hasFilters =
        search || status !== "all" || category !== "all" || date;

    const list = hasFilters ? filteredTransactions : transactions;

    if (!list.length) {
        tbody.innerHTML = `
            <tr><td colspan="7" class="empty">No transactions found.</td></tr>
        `;
        return;
    }

    list.forEach(transaction => {
        tbody.appendChild(createTransactionRow(transaction, true));
    });
}

function createTransactionRow(transaction, includeCategory) {
    const row = document.createElement("tr");

    const id = transaction.transactionId || transaction.id || "-";
    const item = getTransactionItemName(transaction);
    const category = getTransactionCategory(transaction);
    const quantity = getTransactionQuantity(transaction);
    const amount = getTransactionTotal(transaction);
    const status = transaction.status || "pending";
    const formattedDateTime = transaction.timestamp
        ? `${formatMalaysiaDate(transaction.timestamp)} · ${formatMalaysiaTime(transaction.timestamp)}`
        : "-";

    const values = includeCategory
        ? [id, item, category, quantity, `RM${amount.toFixed(2)}`, status, formattedDateTime]
        : [id, item, quantity, `RM${amount.toFixed(2)}`, status, formattedDateTime];

    values.forEach((value, index) => {
        const cell = document.createElement("td");
        const isStatus = includeCategory ? index === 5 : index === 4;

        if (isStatus) {
            const badge = document.createElement("span");
            badge.className = `status ${safeCssClass(status)}`;
            badge.textContent = capitalize(status);
            cell.appendChild(badge);
        } else {
            cell.textContent = String(value);
        }

        row.appendChild(cell);
    });

    return row;
}

// =====================================================
// TRANSACTION STATISTICS
// =====================================================

function updateTransactionStats() {
    const successful = transactions.filter(isCompletedTransaction);
    const failed = transactions.filter(isFailedTransaction);

    if ($("successfulTransactions")) {
        $("successfulTransactions").textContent = successful.length;
    }

    if ($("failedTransactions")) {
        $("failedTransactions").textContent = failed.length;
    }

    const todayKey = getMalaysiaDateKey();

    const todayTransactions = transactions.filter(
        transaction => getMalaysiaDateKey(transaction.timestamp) === todayKey
    );

    const todaySuccessful = todayTransactions.filter(isCompletedTransaction);

    const todayRevenue = todaySuccessful.reduce(
        (sum, transaction) => sum + getTransactionTotal(transaction),
        0
    );

    if ($("todayOrders")) {
        $("todayOrders").textContent = todaySuccessful.length;
    }

    if ($("todayRevenue")) {
        $("todayRevenue").textContent = `RM${todayRevenue.toFixed(2)}`;
    }

    if ($("totalTransactions")) {
        $("totalTransactions").textContent = transactions.length;
    }

    if ($("totalSales")) {
        const totalSales = successful.reduce(
            (sum, transaction) => sum + getTransactionTotal(transaction),
            0
        );

        $("totalSales").textContent = `RM${totalSales.toFixed(2)}`;
    }
}

// =====================================================
// SALES REPORT
// =====================================================

function updateSalesReport() {
    const period = $("reportPeriod")?.value || "all";
    const category = $("reportCategory")?.value || "all";

    const reportTransactions = getReportTransactions(period, category);

    const successful = reportTransactions.filter(isCompletedTransaction);
    const failed = reportTransactions.filter(isFailedTransaction);

    const revenue = successful.reduce(
        (sum, transaction) => sum + getTransactionTotal(transaction),
        0
    );

    if ($("reportRevenue")) {
        $("reportRevenue").textContent = `RM${revenue.toFixed(2)}`;
    }

    if ($("reportOrders")) {
        $("reportOrders").textContent = successful.length;
    }

    if ($("reportSuccess")) {
        $("reportSuccess").textContent = successful.length;
    }

    if ($("reportFailed")) {
        $("reportFailed").textContent = failed.length;
    }

    renderProductSales(successful);
    updateReportChart(reportTransactions);
}

function getReportTransactions(period, category) {
    const now = new Date();

    return transactions.filter(transaction => {
        const date = getDate(transaction.timestamp);
        if (!date) return false;

        if (!transactionMatchesCategory(transaction, category)) {
            return false;
        }

        if (period === "all") return true;
        if (period === "today") return sameDate(date, now);

        const days = Number(period);
        if (!days) return true;

        const start = new Date(now);
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - (days - 1));

        return date >= start && date <= now;
    });
}

function renderProductSales(successfulTransactions) {
    const tbody = $("productSalesTableBody");
    if (!tbody) return;

    tbody.replaceChildren();

    const sales = {};

    successfulTransactions.forEach(transaction => {
        if (Array.isArray(transaction.items) && transaction.items.length) {
            transaction.items.forEach(item => {
                const name =
                    item.name || item.productName || item.item || "Unknown";

                const quantity = Number(item.quantity ?? 0);

                const revenue = item.subtotal !== undefined
                    ? Number(item.subtotal)
                    : item.total !== undefined
                        ? Number(item.total)
                        : Number(item.price ?? item.unitPrice ?? 0) * quantity;

                if (!sales[name]) {
                    sales[name] = { quantity: 0, revenue: 0 };
                }

                sales[name].quantity += quantity;
                sales[name].revenue += Number.isFinite(revenue) ? revenue : 0;
            });

            return;
        }

        const name = getTransactionItemName(transaction);

        if (!sales[name]) {
            sales[name] = { quantity: 0, revenue: 0 };
        }

        sales[name].quantity += getTransactionQuantity(transaction);
        sales[name].revenue += getTransactionTotal(transaction);
    });

    const entries = Object.entries(sales)
        .sort((a, b) => b[1].revenue - a[1].revenue);

    if (!entries.length) {
        tbody.innerHTML = `
            <tr><td colspan="3" class="empty">No sales data.</td></tr>
        `;
        return;
    }

    entries.forEach(([name, data]) => {
        const row = document.createElement("tr");

        [name, data.quantity, `RM${data.revenue.toFixed(2)}`]
            .forEach(value => {
                const cell = document.createElement("td");
                cell.textContent = String(value);
                row.appendChild(cell);
            });

        tbody.appendChild(row);
    });
}

// =====================================================
// SALES CHART
// =====================================================

function updateSalesChart() {
    const canvas = $("salesChart");
    if (!canvas) return;

    const selected = String(
        $("dashboardChartPeriod")?.value || "7"
    ).toLowerCase();

    const monthly = [
        "12months", "12-months", "last 12 months", "365"
    ].includes(selected);

    const count = monthly
        ? 12
        : ["30", "30days", "30-days", "last 30 days"].includes(selected)
            ? 30
            : Math.max(1, Number(selected) || 7);

    const now = new Date();
    const data = [];

    for (let i = count - 1; i >= 0; i--) {
        const date = monthly
            ? new Date(now.getFullYear(), now.getMonth() - i, 1)
            : new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);

        const revenue = transactions
            .filter(transaction => {
                const transactionDate = getDate(transaction.timestamp);

                return isCompletedTransaction(transaction) &&
                    transactionDate &&
                    (monthly
                        ? transactionDate.getFullYear() === date.getFullYear() &&
                          transactionDate.getMonth() === date.getMonth()
                        : sameDate(transactionDate, date));
            })
            .reduce(
                (sum, transaction) => sum + getTransactionTotal(transaction),
                0
            );

        data.push({
            label: monthly
                ? date.toLocaleDateString("en-MY", {
                    month: "short", year: "2-digit"
                })
                : `${date.getDate()}/${date.getMonth() + 1}`,
            value: revenue
        });
    }

    drawLineChart(canvas, data);

    const total = data.reduce((sum, item) => sum + item.value, 0);

    if ($("chartSalesTotal")) {
        $("chartSalesTotal").textContent = `RM${total.toFixed(2)}`;
    }
}

function updateReportChart(reportTransactions) {
    const canvas = $("reportChart");
    if (!canvas) return;

    const grouped = {};

    reportTransactions
        .filter(isCompletedTransaction)
        .forEach(transaction => {
            const key = getMalaysiaDateKey(transaction.timestamp);
            if (!key) return;

            grouped[key] = (grouped[key] || 0) +
                getTransactionTotal(transaction);
        });

    const data = Object.entries(grouped)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => {
            const [, month, day] = key.split("-");
            return {
                label: `${Number(day)}/${Number(month)}`,
                value
            };
        });

    drawLineChart(canvas, data);
}

function drawLineChart(canvas, data) {
    if (!canvas?.parentElement) return;

    const width = canvas.parentElement.clientWidth;
    const height = canvas.parentElement.clientHeight;

    if (!width || !height) return;

    const ratio = window.devicePixelRatio || 1;

    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!data.length) {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "14px Poppins, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("No sales data available", width / 2, height / 2);
        return;
    }

    const padding = 45;
    const chartWidth = Math.max(1, width - padding * 2);
    const chartHeight = Math.max(1, height - padding * 2);
    const max = Math.max(...data.map(item => item.value), 1);

    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
        const y = padding + chartHeight - chartHeight / 4 * i;
        ctx.beginPath();
        ctx.moveTo(padding, y);
        ctx.lineTo(width - padding, y);
        ctx.stroke();
    }

    data.forEach((item, index) => {
        const x = data.length === 1
            ? width / 2
            : padding + chartWidth / (data.length - 1) * index;

        const y = padding + chartHeight - item.value / max * chartHeight;

        if (index === 0) ctx.beginPath();
        if (index === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });

    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 3;
    ctx.stroke();

    data.forEach((item, index) => {
        const x = data.length === 1
            ? width / 2
            : padding + chartWidth / (data.length - 1) * index;

        const y = padding + chartHeight - item.value / max * chartHeight;

        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#2563eb";
        ctx.fill();

        if (data.length <= 15 || index === data.length - 1) {
            ctx.fillStyle = "#64748b";
            ctx.font = "10px Poppins, sans-serif";
            ctx.textAlign = "center";
            ctx.fillText(item.label, x, height - 15);
        }
    });

    ctx.fillStyle = "#64748b";
    ctx.font = "10px Poppins, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`RM${max.toFixed(2)}`, 5, padding + 4);
    ctx.fillText("RM0", 5, height - padding);
}

// =====================================================
// EXPORT PDF
// =====================================================

$("exportPdfBtn")?.addEventListener("click", exportPDF);

async function exportPDF() {
    const reportTransactions = getReportTransactions(
        $("reportPeriod")?.value || "all",
        $("reportCategory")?.value || "all"
    );

    if (!reportTransactions.length) {
        alert("No transaction data to export.");
        return;
    }

    try {
        const { jsPDF } = await import(
            "https://cdn.jsdelivr.net/npm/jspdf@2.5.2/+esm"
        );

        const pdf = new jsPDF();

        const successful = reportTransactions.filter(isCompletedTransaction);
        const failed = reportTransactions.filter(isFailedTransaction);

        const revenue = successful.reduce(
            (sum, transaction) => sum + getTransactionTotal(transaction),
            0
        );

        pdf.setFontSize(20);
        pdf.text("UniTap Sales Report", 15, 20);

        pdf.setFontSize(11);
        pdf.text(`Seller: ${currentProfile?.name || "Seller"}`, 15, 30);
        pdf.text(
            `Generated: ${formatMalaysiaDate(new Date())} · ${formatMalaysiaTime(new Date())}`,
            15,
            37
        );
        pdf.text(`Revenue: RM${revenue.toFixed(2)}`, 15, 50);
        pdf.text(`Successful: ${successful.length}`, 15, 58);
        pdf.text(`Failed: ${failed.length}`, 15, 66);

        let y = 80;

        pdf.setFontSize(10);
        pdf.text("Transaction ID", 15, y);
        pdf.text("Item", 65, y);
        pdf.text("Qty", 110, y);
        pdf.text("Amount", 130, y);
        pdf.text("Status", 165, y);

        y += 7;

        reportTransactions.slice(0, 25).forEach(transaction => {
            if (y > 275) {
                pdf.addPage();
                y = 20;
            }

            pdf.text(
                String(transaction.transactionId || transaction.id || "-")
                    .substring(0, 20),
                15,
                y
            );

            pdf.text(
                getTransactionItemName(transaction).substring(0, 20),
                65,
                y
            );

            pdf.text(
                String(getTransactionQuantity(transaction)),
                110,
                y
            );

            pdf.text(
                `RM${getTransactionTotal(transaction).toFixed(2)}`,
                130,
                y
            );

            pdf.text(capitalize(transaction.status || "-"), 165, y);

            y += 7;
        });

        pdf.save(`UniTap_Sales_Report_${formatFileDate(new Date())}.pdf`);
    } catch (error) {
        console.error("Failed to export PDF:", error);
        alert("Unable to export PDF report. Please check your internet connection.");
    }
}

// =====================================================
// EVENT LISTENERS & CLEANUP
// =====================================================

$("transactionSearch")?.addEventListener("input", applyTransactionFilters);
$("transactionStatusFilter")?.addEventListener("change", applyTransactionFilters);
$("transactionCategoryFilter")?.addEventListener("change", applyTransactionFilters);
$("transactionDateFilter")?.addEventListener("change", applyTransactionFilters);

$("dashboardChartPeriod")?.addEventListener("change", updateSalesChart);
$("reportPeriod")?.addEventListener("change", updateSalesReport);
$("reportCategory")?.addEventListener("change", updateSalesReport);

window.addEventListener("resize", () => {
    updateSalesChart();
    updateSalesReport();
});

window.addEventListener("pagehide", () => {
    stopDashboardRealtime();
});

initializeDashboard();

const savedAvatar = sessionStorage.getItem("unitapSellerAvatar");
const savedName = sessionStorage.getItem("unitapSellerName");

if (savedAvatar) {
    document.querySelectorAll(".seller-avatar, .sidebar .profile-avatar")
        .forEach(el => { el.textContent = savedAvatar; });
}
if (savedName) {
    document.querySelectorAll(".sidebar .profile-info strong")
        .forEach(el => { el.textContent = savedName; });
}