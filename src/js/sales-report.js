
import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDate,
    formatMalaysiaTime,
    getMalaysiaDateKey,
    getMalaysiaHeaderDate,
    parseMalaysiaDate
} from "./utils/dateUtils.js";
import * as XLSX from 'xlsx';

const DEFAULT_PERIOD = "30";

let allTransactions = [];
let selectedTransactions = [];
let salesChart = null;
let isLoading = false;

const $ = id => document.getElementById(id);

// ==================================================
// HELPERS
// ==================================================

function money(value) {
    const amount = Number(value ?? 0);

    return "RM " + (
        Number.isFinite(amount) ? amount : 0
    ).toLocaleString("en-MY", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

function setText(id, value) {
    const element = $(id);

    if (element) {
        element.textContent = String(value ?? "");
    }
}

function firstValue(data, fields, fallback = null) {
    for (const field of fields) {
        if (
            data[field] !== undefined &&
            data[field] !== null &&
            data[field] !== ""
        ) {
            return data[field];
        }
    }

    return fallback;
}

function getDate(value) {
    return parseMalaysiaDate(value);
}

function getDateKey(date) {
    return getMalaysiaDateKey(date);
}

// ==================================================
// NORMALIZE STATUS AND PAYMENT
// ==================================================

function normalizeStatus(value) {
    // POS currently may save status as NULL.
    // This means recorded, not confirmed completed.
    if (value === null || value === undefined ||
        String(value).trim() === "") {
        return "recorded";
    }

    const status = String(value)
        .trim()
        .toLowerCase()
        .replace(/[_-]+/g, " ");

    if ([
        "success",
        "completed",
        "complete",
        "successful",
        "paid"
    ].includes(status)) {
        return "completed";
    }

    if ([
        "pending",
        "processing",
        "unpaid",
        "in progress"
    ].includes(status)) {
        return "pending";
    }

    if ([
        "cancelled",
        "canceled",
        "void"
    ].includes(status)) {
        return "cancelled";
    }

    if (["failed", "refunded"].includes(status)) {
        return status;
    }

    if (status === "recorded") {
        return "recorded";
    }

    return "recorded";
}

function normalizePayment(value) {
    const payment = String(value ?? "").trim();
    const lower = payment.toLowerCase();

    if (!payment) return "Unknown";

    if (lower.includes("nfc")) return "NFC";
    if (lower.includes("cash")) return "Cash";

    if (
        lower.includes("qr") ||
        lower.includes("duitnow") ||
        lower.includes("online") ||
        lower.includes("transfer") ||
        lower.includes("card") ||
        lower.includes("fpx") ||
        lower.includes("bank")
    ) {
        return "Online";
    }

    return payment;
}

// ==================================================
// NORMALIZE PRODUCT ITEMS
// Supabase POS JSON:
// productId, productName, quantity, unitPrice, lineTotal
// ==================================================

function normalizeItems(rawItems) {
    if (!rawItems) return [];

    if (
        !Array.isArray(rawItems) &&
        typeof rawItems === "object"
    ) {
        rawItems = Object.values(rawItems);
    }

    if (!Array.isArray(rawItems)) return [];

    return rawItems.map(item => {
        if (!item || typeof item !== "object") {
            return null;
        }

        const quantity = Math.max(
            0,
            Number(item.quantity ?? item.qty ?? 0) || 0
        );

        const price = Number(
            item.unitPrice ?? item.price ?? 0
        ) || 0;

        const rawAmount = item.lineTotal
            ?? item.amount;

        const amount = rawAmount !== undefined &&
            rawAmount !== null &&
            rawAmount !== "" &&
            Number.isFinite(Number(rawAmount))
                ? Number(rawAmount)
                : price * quantity;

        return {
            productId: item.productId || "",
            name: String(
                item.productName ||
                item.name ||
                "Unnamed product"
            ),
            quantity,
            price,
            amount
        };
    }).filter(Boolean);
}

// ==================================================
// NORMALIZE SUPABASE TRANSACTION
// ==================================================

function normalizeTransaction(data) {
    const date = getDate(firstValue(data, [
        "timestamp",
        "createdAt",
        "transactionDate",
        "date"
    ]));

    const items = normalizeItems(data.items);

    const amountValue = firstValue(data, [
        "amount",
        "totalAmount",
        "grandTotal",
        "total"
    ], 0);

    const amount = Number(amountValue) || 0;

    const subtotal = Number(data.subtotal) || 0;
    const discount = Number(data.discount) || 0;

    const itemCount = items.length
        ? items.reduce(
            (sum, item) => sum + item.quantity,
            0
        )
        : Math.max(0, Number(data.quantity) || 0);

    return {
        documentId: data.id,
        id: String(data.transactionId || data.id || "—"),

        date,
        dateKey: date ? getDateKey(date) : "",

        amount,
        subtotal,
        discount,

        status: normalizeStatus(data.status),
        payment: normalizePayment(data.paymentMethod),

        // A missing payment status is not confirmation of payment.
        paymentStatus: data.paymentStatus || "Not confirmed",

        sellerId: data.sellerId || "",
        buyerReference: data.buyerReference || "",
        buyerType: data.buyerType || "",

        items,
        itemCount,

        itemDescription: items.length
            ? items.map(item =>
                `${item.name} x${item.quantity}`
            ).join("; ")
            : data.item || "—"
    };
}

// ==================================================
// LOAD TRANSACTIONS FROM SUPABASE
// ==================================================

async function loadTransactions(user) {
    if (isLoading) return;

    isLoading = true;
    showMessage("Loading transactions from Supabase...");

    try {
        // Find the staff profile linked to the signed-in user.
        const {
            data: profile,
            error: profileError
        } = await supabase
            .from("users")
            .select("id, uid, role, status")
            .eq("uid", user.id)
            .maybeSingle();

        console.log("Signed-in auth user ID:", user.id);
console.log("Staff profile:", profile);
console.log("Profile error:", profileError);

if (profileError) throw profileError;

        if (
            !profile ||
            String(profile.role || "").trim().toLowerCase() !== "staff" ||
            String(profile.status || "").trim().toLowerCase() !== "active"
        ) {
            throw new Error(
                "Active staff profile not found for this account."
            );
        }

        // transactions.sellerId stores public.users.id, e.g. STF03.
        const {
            data,
            error
        } = await supabase
            .from("pos_transactions")
            .select("*")
            .eq("sellerId", profile.id)
            .order("timestamp", { ascending: false });
        console.log("Seller ID used:", profile.id);
        console.log("Transaction query error:", error);
        console.log("Transactions returned:", data);
        console.log("Transaction count:", data?.length ?? 0);    
        
        console.table((data ?? []).map(t => ({
    id: t.id,
    sellerId: t.sellerId,
    timestamp: t.timestamp,
    amount: t.amount,
    status: t.status,
    paymentStatus: t.paymentStatus,
    items: t.items
})));
        if (error) throw error;

        allTransactions = (data || [])
            .map(normalizeTransaction)
            .filter(transaction => transaction.date !== null)
            .sort((a, b) => b.date - a.date);

        renderReport();

        if (allTransactions.length === 0) {
            showMessage(
                "No transactions found for this seller. Check that POS has saved records using this sellerId."
            );
        }
    } catch (error) {
        console.error("Supabase sales report loading error:", error);

        allTransactions = [];
        selectedTransactions = [];

        renderReport();

        showMessage(
            "Unable to load transactions. Check your login, staff profile and Supabase permissions."
        );
    } finally {
        isLoading = false;
    }
}

// ==================================================
// PERIOD FILTER
// ==================================================

function getFilteredTransactions() {
    const period = $("period")?.value || DEFAULT_PERIOD;

    if (period === "all") {
        return [...allTransactions];
    }

    const days = Number(period) || 30;

    const cutoff = new Date();
    cutoff.setHours(0, 0, 0, 0);
    cutoff.setDate(cutoff.getDate() - days + 1);

    return allTransactions.filter(
        transaction => transaction.date >= cutoff
    );
}

// ==================================================
// REPORT STATISTICS
// ==================================================

function renderReport() {
    selectedTransactions = getFilteredTransactions();

    const completed = selectedTransactions.filter(
        transaction => transaction.status === "completed"
    );

    const revenue = completed.reduce(
        (sum, transaction) => sum + transaction.amount,
        0
    );

    const average = completed.length
        ? revenue / completed.length
        : 0;

    setText("transactions", selectedTransactions.length);
    setText("completed", completed.length);
    setText("revenue", money(revenue));
    setText("average", money(average));
    setText("chartTotal", money(revenue));

    renderSalesChart(completed);
    renderPaymentBreakdown(completed, revenue);
    renderTopProducts(completed);
}

// ==================================================
// REVENUE CHART
// ==================================================

function renderSalesChart(completed) {
    const canvas = $("salesChart");

    if (!canvas || typeof Chart === "undefined") {
        console.error("Chart.js or salesChart canvas not found.");
        return;
    }

    const period = $("period")?.value || DEFAULT_PERIOD;

    let days = period === "all"
        ? 30
        : Number(period) || 30;

    if (period === "all" && allTransactions.length) {
        const oldestDate = allTransactions.reduce(
            (oldest, transaction) =>
                transaction.date < oldest
                    ? transaction.date
                    : oldest,
            allTransactions[0].date
        );

        const start = new Date(oldestDate);
        start.setHours(0, 0, 0, 0);

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        days = Math.floor((today - start) / 86400000) + 1;
    }

    // Keep the chart readable.
    days = Math.max(1, Math.min(days, 365));

    const dailyRevenue = {};

    completed.forEach(transaction => {
        if (!transaction.dateKey) return;

        dailyRevenue[transaction.dateKey] =
            (dailyRevenue[transaction.dateKey] || 0) +
            transaction.amount;
    });

    const labels = [];
    const values = [];

    for (let offset = days - 1; offset >= 0; offset--) {
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        date.setDate(date.getDate() - offset);

        labels.push(date.toLocaleDateString("en-MY", {
            day: "numeric",
            month: "short"
        }));

        values.push(dailyRevenue[getDateKey(date)] || 0);
    }

    if (salesChart) {
        salesChart.destroy();
    }

    salesChart = new Chart(canvas, {
        type: "line",

        data: {
            labels,
            datasets: [{
                label: "Revenue (RM)",
                data: values,
                borderColor: "#7950d9",
                backgroundColor: "rgba(121,80,217,0.12)",
                fill: true,
                tension: 0.35,
                pointRadius: 2,
                pointHoverRadius: 5
            }]
        },

        options: {
            responsive: true,
            maintainAspectRatio: false,

            plugins: {
                legend: { display: false },

                tooltip: {
                    callbacks: {
                        label: context => money(context.parsed.y)
                    }
                }
            },

            scales: {
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: value => "RM " + value
                    }
                },

                x: {
                    grid: { display: false },
                    ticks: { maxTicksLimit: 8 }
                }
            }
        }
    });
}

// ==================================================
// PAYMENT METHOD BREAKDOWN
// ==================================================

function renderPaymentBreakdown(completed, totalRevenue) {
    const container = $("paymentBreakdown");
    if (!container) return;

    const totals = {};

    completed.forEach(transaction => {
        const method = transaction.payment || "Unknown";

        totals[method] =
            (totals[method] || 0) + transaction.amount;
    });

    const entries = Object.entries(totals)
        .sort((a, b) => b[1] - a[1]);

    if (!entries.length) {
        container.textContent =
            "No completed sales for this period.";
        return;
    }

    const colors = [
        "#7950d9",
        "#f39a48",
        "#e879a9",
        "#f4b49a",
        "#5b9bd5",
        "#55a68a"
    ];

    container.innerHTML = entries.map(([name, amount], index) => {
        const percentage = totalRevenue > 0
            ? Math.round(amount / totalRevenue * 100)
            : 0;

        const width = totalRevenue > 0
            ? Math.min(100, amount / totalRevenue * 100)
            : 0;

        return `
            <div class="break-row">
                <div class="break-info">
                    <span>${escapeHTML(name)}</span>
                    <span>${money(amount)} · ${percentage}%</span>
                </div>
                <div class="bar">
                    <div class="bar-fill"
                        style="width:${width}%;background:${colors[index % colors.length]}">
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

// ==================================================
// TOP PRODUCTS
// ==================================================

function renderTopProducts(completed) {
    const tbody = $("productBody");
    if (!tbody) return;

    const products = {};

    completed.forEach(transaction => {
        transaction.items.forEach(item => {
            if (!products[item.name]) {
                products[item.name] = {
                    quantity: 0,
                    revenue: 0
                };
            }

            products[item.name].quantity += item.quantity;
            products[item.name].revenue += item.amount;
        });
    });

    const topProducts = Object.entries(products)
        .sort((a, b) => b[1].quantity - a[1].quantity)
        .slice(0, 5);

    if (!topProducts.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4">No completed product sales available.</td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = topProducts.map(([name, product], index) => `
        <tr>
            <td><span class="rank">${index + 1}</span></td>
            <td class="product-name">${escapeHTML(name)}</td>
            <td>${product.quantity}</td>
            <td>${money(product.revenue)}</td>
        </tr>
    `).join("");
}

// ==================================================
// LOADING / ERROR MESSAGE
// ==================================================


function showMessage(message) {
    const notice = $("reportNotice");
    const paymentBreakdown = $("paymentBreakdown");
    const productBody = $("productBody");

    if (notice) {
        notice.textContent = message;
    }

    if (paymentBreakdown) {
        paymentBreakdown.textContent = message;
    }

    if (productBody) {
        productBody.replaceChildren();

        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 4;
        cell.textContent = message;

        row.appendChild(cell);
        productBody.appendChild(row);
    }
}


// ==================================================
// EXPORT EXCEL (.XLSX)
// ==================================================

function exportExcel() {
    if (!selectedTransactions.length) {
        alert("No transactions to export for this period.");
        return;
    }

    if (typeof window.XLSX === "undefined") {
        alert("Excel library (SheetJS) failed to load. Please refresh the page.");
        return;
    }

    const headers = [
        "Transaction ID",
        "Date",
        "Time",
        "Amount (RM)",
        "Status",
        "Payment Method",
        "Payment Status",
        "Items"
    ];

    const rows = selectedTransactions.map(transaction => [
        transaction.id,
        transaction.date ? formatMalaysiaDate(transaction.date) : "—",
        transaction.date ? formatMalaysiaTime(transaction.date) : "—",
        Number(transaction.amount.toFixed(2)),
        transaction.status.charAt(0).toUpperCase() + transaction.status.slice(1),
        transaction.payment,
        transaction.paymentStatus,
        transaction.itemDescription
    ]);

    const totalAmount = selectedTransactions.reduce(
        (sum, tx) => sum + tx.amount,
        0
    );

    rows.push([
        "TOTAL",
        "",
        "",
        Number(totalAmount.toFixed(2)),
        "",
        "",
        "",
        `${selectedTransactions.length} transaction(s)`
    ]);

    const worksheetData = [headers, ...rows];
    const worksheet = window.XLSX.utils.aoa_to_sheet(worksheetData);

    // Format nombor 2 titik perpuluhan pada lajur Amount (D / indeks 3)
    const range = window.XLSX.utils.decode_range(worksheet["!ref"]);
    for (let R = 1; R <= range.e.r; ++R) {
        const cellAddress = window.XLSX.utils.encode_cell({ r: R, c: 3 });
        if (worksheet[cellAddress] && typeof worksheet[cellAddress].v === "number") {
            worksheet[cellAddress].z = "#,##0.00";
        }
    }

    // Tetapkan lebar lajur automatik
    worksheet["!cols"] = headers.map((header, colIndex) => {
        let maxLen = header.length;
        rows.forEach(row => {
            const val = row[colIndex] !== null && row[colIndex] !== undefined
                ? String(row[colIndex])
                : "";
            if (val.length > maxLen) {
                maxLen = val.length;
            }
        });
        return { wch: Math.min(maxLen + 4, 45) };
    });

    const workbook = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(workbook, worksheet, "Sales Report");

    const periodLabel = $("period")?.value === "all"
        ? "all-time"
        : `last-${$("period")?.value || DEFAULT_PERIOD}-days`;

    window.XLSX.writeFile(workbook, `unitap-sales-report-${periodLabel}.xlsx`);
}

// ==================================================
// INITIALIZE PAGE
// ==================================================

function initializePage() {
    setText("currentDate", getMalaysiaHeaderDate());

    $("period")?.addEventListener("change", renderReport);

    $("resetPeriod")?.addEventListener("click", () => {
        if ($("period")) {
            $("period").value = DEFAULT_PERIOD;
        }

        renderReport();
    });

    $("exportCsv")?.addEventListener("click", exportExcel);

}

initializePage();

// ==================================================
// AUTHENTICATION WITH SUPABASE
// ==================================================

async function initializeSalesReport() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user) {
            allTransactions = [];
            selectedTransactions = [];

            renderReport();
            showMessage("Please sign in to view your sales report.");

            return;
        }

        await loadTransactions(user);

    } catch (error) {
        console.error("Sales report initialization error:", error);

        allTransactions = [];
        selectedTransactions = [];

        renderReport();

        showMessage(
            "Unable to initialize the sales report. Please sign in again."
        );
    }
}

initializeSalesReport();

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