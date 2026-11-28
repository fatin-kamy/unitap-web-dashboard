import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDate,
    formatMalaysiaTime,
    getMalaysiaDateKey,
    getMalaysiaHeaderDate
} from "../js/utils/dateUtils.js";
import * as XLSX from 'xlsx';

// ==================================================
// STATE
// ==================================================

const PAGE_SIZE = 5;

let transactions = [];
let filteredTransactions = [];
let currentPage = 1;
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

function normalizeRawTimestamp(timestamp) {
    if (!timestamp) return null;
    if (timestamp?.toDate) return timestamp.toDate();
    if (timestamp?.toMillis) return timestamp.toMillis();
    return timestamp;
}

function setText(id, value) {
    const element = $(id);

    if (element) {
        element.textContent = String(value ?? "");
    }
}

function showTableMessage(message) {
    const body = $("transactionBody");

    if (!body) return;

    body.replaceChildren();

    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 7;
    cell.className = "empty-table";
    cell.textContent = message;

    row.appendChild(cell);
    body.appendChild(row);
}

function normalizeStatus(value) {
    const rawStatus = String(value ?? "")
        .trim()
        .toLowerCase();

    const statusMap = {
        success: "completed",
        completed: "completed",
        recorded: "recorded",
        pending: "pending",
        cancelled: "cancelled",
        canceled: "cancelled",
        failed: "failed"
    };

    return statusMap[rawStatus] || "recorded";
}

function getStatusLabel(status) {
    const labels = {
        completed: "Completed",
        recorded: "Recorded",
        pending: "Pending",
        cancelled: "Cancelled",
        failed: "Failed"
    };

    return labels[status] || "Recorded";
}

function getPaymentLabel(value) {
    const rawPayment = String(value ?? "")
        .trim()
        .toLowerCase();

    const paymentMap = {
        payment_nfc: "NFC",
        unitap_nfc: "NFC",
        nfc: "NFC",
        payment_cash: "Cash",
        cash: "Cash",
        payment_qr: "Online",
        bank_transfer: "Online",
        online: "Online",
        "online payment": "Online",
        "qr pay": "Online",
        card: "Online"
    };

    return paymentMap[rawPayment] || value || "—";
}

// ==================================================
// MAP SUPABASE TRANSACTION
// ==================================================

function mapSupabaseTransaction(data) {
    const rawTimestamp = normalizeRawTimestamp(
        data.timestamp ?? data.createdAt ?? data.created_at
    );

    const status = normalizeStatus(data.status);

    const buyerType = String(data.buyerType ?? "")
        .trim()
        .toLowerCase();

    const items = Array.isArray(data.items)
        ? data.items.map(item => {
            const quantity = Math.max(
                0,
                Number(item.quantity) || 0
            );

            const price = Number(
                item.unitPrice ?? item.price
            ) || 0;

            const amount = Number(
                item.lineTotal ?? item.amount
            );

            return {
                productId: item.productId || "",
                name: item.productName || item.name || "Unnamed product",
                price,
                quantity,
                amount: Number.isFinite(amount)
                    ? amount
                    : price * quantity
            };
        })
        : [];

    const itemCount = items.length
        ? items.reduce((sum, item) => sum + item.quantity, 0)
        : Math.max(0, Number(data.quantity) || 0);

    const transactionId = data.transactionId || data.id || "—";

    const amount = Number(data.amount);
    const subtotal = Number(data.subtotal);
    const discount = Number(data.discount);

    return {
        documentId: data.id,
        id: transactionId,

        rawTimestamp,

        buyerType: buyerType || "—",
        reference: data.buyerReference || "",

        customer: buyerType
            ? buyerType.charAt(0).toUpperCase() + buyerType.slice(1)
            : "Walk-in Customer",

        payment: getPaymentLabel(data.paymentMethod),
        rawPayment: String(data.paymentMethod || "")
            .trim()
            .toLowerCase(),

        amount: Number.isFinite(amount) ? amount : 0,
        subtotal: Number.isFinite(subtotal) ? subtotal : 0,
        discount: Number.isFinite(discount) ? discount : 0,

        status,
        rawStatus: String(data.status ?? "").trim().toLowerCase(),

        paymentStatus: data.paymentStatus || "Not confirmed",
        sellerId: data.sellerId || "",

        items,
        itemCount,

        itemDescription: items.length
            ? items.map(item =>
                `${item.name} × ${item.quantity}`
            ).join(", ")
            : data.item || "—"
    };
}

// ==================================================
// LOAD TRANSACTIONS FROM SUPABASE
// ==================================================

async function loadTransactions(user) {
    if (isLoading) return;

    isLoading = true;
    showTableMessage("Loading transactions...");

    try {
        const {
            data: profile,
            error: profileError
        } = await supabase
            .from("users")
            .select("id, uid, role, status")
            .eq("uid", user.id)
            .maybeSingle();

        if (profileError) throw profileError;

        if (
            !profile ||
            String(profile.role || "").trim().toLowerCase() !== "staff" ||
            String(profile.status || "").trim().toLowerCase() !== "active"
        ) {
            throw new Error(
                "An active staff profile could not be found for this account."
            );
        }

        const {
            data,
            error
        } = await supabase
            .from("pos_transactions")
            .select("*")
            .eq("sellerId", profile.id)
            .order("timestamp", { ascending: false });

        if (error) throw error;

        transactions = (data || []).map(
            mapSupabaseTransaction
        );

        renderSummary();
        applyFilters();

    } catch (error) {
        console.error("Supabase history loading error:", error);

        transactions = [];
        filteredTransactions = [];
        currentPage = 1;

        renderSummary();

        showTableMessage(
            "Unable to load transactions. Check your login, staff profile and Supabase permissions."
        );

        setText("resultCount", "Unable to load records");

        const pagination = $("pagination");
        if (pagination) pagination.replaceChildren();

    } finally {
        isLoading = false;
    }
}

// ==================================================
// SUMMARY CARDS
// ==================================================

function renderSummary() {
    const completed = transactions.filter(
        transaction => transaction.status === "completed"
    );

    const pending = transactions.filter(
        transaction => transaction.status === "pending"
    );

    const revenue = transactions.reduce(
        (sum, transaction) => sum + transaction.amount,
        0
    );

    setText("totalTransactions", transactions.length);
    setText("completedTransactions", completed.length);
    setText("pendingTransactions", pending.length);
    setText("totalRevenue", money(revenue));
}

// ==================================================
// SEARCH AND FILTERS
// ==================================================

function applyFilters() {
    const search = ($("searchInput")?.value || "")
        .trim()
        .toLowerCase();

    const status = $("statusFilter")?.value || "all";
    const payment = $("paymentFilter")?.value || "all";
    const date = $("dateFilter")?.value || "";

    filteredTransactions = transactions.filter(transaction => {
        const searchValues = [
            transaction.id,
            transaction.documentId,
            transaction.reference,
            transaction.customer,
            transaction.buyerType,
            transaction.payment,
            transaction.itemDescription
        ];

        const matchesSearch = searchValues.some(value =>
            String(value ?? "").toLowerCase().includes(search)
        );

        const matchesStatus =
            status === "all" || transaction.status === status;

        const matchesPayment =
            payment === "all" || transaction.payment === payment;

        const matchesDate =
            !date || getMalaysiaDateKey(transaction.rawTimestamp) === date;

        return matchesSearch &&
            matchesStatus &&
            matchesPayment &&
            matchesDate;
    });

    currentPage = 1;
    renderTable();
}

// ==================================================
// TABLE
// ==================================================

function renderTable() {
    const body = $("transactionBody");

    if (!body) return;

    body.replaceChildren();

    const start = (currentPage - 1) * PAGE_SIZE;

    const pageTransactions = filteredTransactions.slice(
        start,
        start + PAGE_SIZE
    );

    if (pageTransactions.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 7;
        cell.className = "empty-table";

        cell.textContent = transactions.length
            ? "No transactions match your search or filters."
            : "No transactions recorded yet.";

        row.appendChild(cell);
        body.appendChild(row);

    } else {
        pageTransactions.forEach(transaction => {
            const row = document.createElement("tr");

            // Transaction ID
            const idCell = document.createElement("td");
            const idSpan = document.createElement("span");

            idSpan.className = "transaction-id";
            idSpan.textContent = transaction.id;

            idCell.appendChild(idSpan);

            // Buyer reference
            const referenceCell = document.createElement("td");
            const referenceSpan = document.createElement("span");

            referenceSpan.className = "customer-name";
            referenceSpan.textContent = transaction.reference || "—";

            const buyerSubtitle = document.createElement("span");
            buyerSubtitle.className = "customer-subtitle";
            buyerSubtitle.textContent = transaction.customer;

            referenceCell.append(referenceSpan, buyerSubtitle);

            // Date and time
            const dateCell = document.createElement("td");
            const dateText = document.createElement("span");

            dateText.textContent = formatMalaysiaDate(transaction.rawTimestamp);

            const timeText = document.createElement("span");
            timeText.className = "customer-subtitle";
            timeText.textContent = formatMalaysiaTime(transaction.rawTimestamp);

            dateCell.append(dateText, timeText);

            // Amount
            const amountCell = document.createElement("td");
            const amountStrong = document.createElement("strong");

            amountStrong.className = "amount";
            amountStrong.textContent = money(transaction.amount);

            amountCell.appendChild(amountStrong);

            // Payment method
            const paymentCell = document.createElement("td");
            const paymentBadge = document.createElement("span");

            paymentBadge.className = "payment-badge";
            paymentBadge.textContent =
                transaction.payment === "Online"
                    ? "Online Payment"
                    : transaction.payment;

            paymentCell.appendChild(paymentBadge);

            // Status
            const statusCell = document.createElement("td");
            const statusBadge = document.createElement("span");

            statusBadge.className = `status-badge ${transaction.status}`;
            statusBadge.textContent = getStatusLabel(transaction.status);

            statusCell.appendChild(statusBadge);

            // View details
            const actionCell = document.createElement("td");
            const viewButton = document.createElement("button");

            viewButton.type = "button";
            viewButton.className = "action-btn";
            viewButton.dataset.transactionId = transaction.documentId;
            viewButton.textContent = "View";

            viewButton.setAttribute(
                "aria-label",
                `View transaction ${transaction.id}`
            );

            actionCell.appendChild(viewButton);

            row.append(
                idCell,
                referenceCell,
                dateCell,
                amountCell,
                paymentCell,
                statusCell,
                actionCell
            );

            body.appendChild(row);
        });
    }

    const end = Math.min(
        start + PAGE_SIZE,
        filteredTransactions.length
    );

    setText(
        "resultCount",
        filteredTransactions.length
            ? `Showing ${start + 1}–${end} of ${filteredTransactions.length} transactions`
            : "0 transactions"
    );

    renderPagination(
        Math.ceil(filteredTransactions.length / PAGE_SIZE)
    );
}

// ==================================================
// PAGINATION
// ==================================================

function renderPagination(totalPages) {
    const pagination = $("pagination");

    if (!pagination) return;

    pagination.replaceChildren();

    if (totalPages <= 1) return;

    function addPageButton(label, page, options = {}) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "page-btn";

        if (options.active) {
            button.classList.add("active");
            button.setAttribute("aria-current", "page");
        }

        button.textContent = label;
        button.dataset.page = String(page);
        button.disabled = Boolean(options.disabled);

        pagination.appendChild(button);
    }

    addPageButton("‹", currentPage - 1, {
        disabled: currentPage === 1
    });

    for (let page = 1; page <= totalPages; page++) {
        addPageButton(String(page), page, {
            active: page === currentPage
        });
    }

    addPageButton("›", currentPage + 1, {
        disabled: currentPage === totalPages
    });
}

// ==================================================
// TRANSACTION DETAILS MODAL
// ==================================================

function showTransactionDetails(documentId) {
    const transaction = transactions.find(
        item => item.documentId === documentId
    );

    if (!transaction) return;

    setText("modalTitle", transaction.id);
    setText(
        "modalDescription",
        "Review the details of this transaction."
    );

    const details = [
        ["Transaction ID", transaction.id],
        ["Buyer type", transaction.customer],
        ["Student / buyer reference", transaction.reference || "—"],
        ["Date", formatMalaysiaDate(transaction.rawTimestamp)],
        ["Time", formatMalaysiaTime(transaction.rawTimestamp)],
        [
            "Payment method",
            transaction.payment === "Online"
                ? "Online Payment"
                : transaction.payment
        ],
        ["Payment status", transaction.paymentStatus],
        ["Items sold", transaction.itemCount],
        ["Status", getStatusLabel(transaction.status)],
        ["Subtotal", money(transaction.subtotal)],
        ["Discount", money(transaction.discount)],
        ["Seller ID", transaction.sellerId || "—"]
    ];

    const detailList = $("detailList");

    if (detailList) {
        detailList.replaceChildren();

        details.forEach(([label, value]) => {
            const item = document.createElement("div");
            item.className = "detail-item";

            const labelElement = document.createElement("label");
            labelElement.textContent = label;

            const valueElement = document.createElement("strong");
            valueElement.textContent = String(value ?? "—");

            item.append(labelElement, valueElement);
            detailList.appendChild(item);
        });

        if (transaction.items.length) {
            const itemsContainer = document.createElement("div");
            itemsContainer.className = "detail-item";
            itemsContainer.style.gridColumn = "1 / -1";

            const itemsLabel = document.createElement("label");
            itemsLabel.textContent = "Item breakdown";

            const itemsValue = document.createElement("div");

            transaction.items.forEach(item => {
                const line = document.createElement("p");

                line.style.margin = "7px 0";
                line.textContent =
                    `${item.name} × ${item.quantity} — ${money(item.amount)}`;

                itemsValue.appendChild(line);
            });

            itemsContainer.append(itemsLabel, itemsValue);
            detailList.appendChild(itemsContainer);
        }
    }

    setText("detailTotal", money(transaction.amount));

    const modal = $("transactionModal");

    if (modal) {
        modal.classList.add("show");
        modal.setAttribute("aria-hidden", "false");
        $("modalClose")?.focus();
    }
}

function closeModal() {
    const modal = $("transactionModal");

    if (!modal) return;

    modal.classList.remove("show");
    modal.setAttribute("aria-hidden", "true");
}

// ==================================================
// EXPORT EXCEL (.XLSX)
// ==================================================

function exportExcel() {
    if (!filteredTransactions.length) {
        alert("There are no transactions to export.");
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
        "Buyer Type",
        "Student / Buyer Reference",
        "Payment Method",
        "Subtotal (RM)",
        "Discount (RM)",
        "Amount (RM)",
        "Status",
        "Payment Status",
        "Items Sold",
        "Item Details"
    ];

    const rows = filteredTransactions.map(transaction => [
        transaction.id,
        formatMalaysiaDate(transaction.rawTimestamp),
        formatMalaysiaTime(transaction.rawTimestamp),
        transaction.customer,
        transaction.reference || "—",
        transaction.payment === "Online" ? "Online Payment" : transaction.payment,
        Number(transaction.subtotal.toFixed(2)),
        Number(transaction.discount.toFixed(2)),
        Number(transaction.amount.toFixed(2)),
        getStatusLabel(transaction.status),
        transaction.paymentStatus,
        Number(transaction.itemCount),
        transaction.itemDescription
    ]);

    const totalSubtotal = filteredTransactions.reduce((sum, tx) => sum + tx.subtotal, 0);
    const totalDiscount = filteredTransactions.reduce((sum, tx) => sum + tx.discount, 0);
    const totalExportAmount = filteredTransactions.reduce((sum, tx) => sum + tx.amount, 0);
    const totalItemsSold = filteredTransactions.reduce((sum, tx) => sum + tx.itemCount, 0);

    // Baris TOTAL di bahagian bawah
    rows.push([
        "TOTAL",
        "",
        "",
        "",
        "",
        "",
        Number(totalSubtotal.toFixed(2)),
        Number(totalDiscount.toFixed(2)),
        Number(totalExportAmount.toFixed(2)),
        "",
        "",
        totalItemsSold,
        `${filteredTransactions.length} transaction(s)`
    ]);

    const worksheetData = [headers, ...rows];
    const worksheet = window.XLSX.utils.aoa_to_sheet(worksheetData);

    // Format nombor 2 titik perpuluhan pada lajur Subtotal (G), Discount (H), Amount (I)
    const range = window.XLSX.utils.decode_range(worksheet["!ref"]);
    for (let R = 1; R <= range.e.r; ++R) {
        [6, 7, 8].forEach(C => {
            const cellAddress = window.XLSX.utils.encode_cell({ r: R, c: C });
            if (worksheet[cellAddress] && typeof worksheet[cellAddress].v === "number") {
                worksheet[cellAddress].z = "#,##0.00";
            }
        });
    }

    // Tetapkan lebar lajur automatik supaya tiada paparan '########'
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
    window.XLSX.utils.book_append_sheet(workbook, worksheet, "Transactions");

    const selectedDate = $("dateFilter")?.value || getMalaysiaDateKey();
    const filename = `unitap-transactions-${selectedDate}.xlsx`;

    window.XLSX.writeFile(workbook, filename);
}

// ==================================================
// EVENT LISTENERS
// ==================================================

$("searchInput")?.addEventListener("input", applyFilters);

["statusFilter", "paymentFilter", "dateFilter"].forEach(id => {
    $(id)?.addEventListener("change", applyFilters);
});

$("resetBtn")?.addEventListener("click", () => {
    if ($("searchInput")) $("searchInput").value = "";
    if ($("statusFilter")) $("statusFilter").value = "all";
    if ($("paymentFilter")) $("paymentFilter").value = "all";
    if ($("dateFilter")) $("dateFilter").value = "";

    applyFilters();
});

$("exportBtn")?.addEventListener("click", exportExcel);

$("transactionBody")?.addEventListener("click", event => {
    const button = event.target.closest("[data-transaction-id]");

    if (button) {
        showTransactionDetails(button.dataset.transactionId);
    }
});

$("pagination")?.addEventListener("click", event => {
    const button = event.target.closest("[data-page]");

    if (!button || button.disabled) return;

    const page = Number(button.dataset.page);
    const totalPages = Math.ceil(
        filteredTransactions.length / PAGE_SIZE
    );

    if (page >= 1 && page <= totalPages) {
        currentPage = page;
        renderTable();
    }
});

$("modalClose")?.addEventListener("click", closeModal);
$("closeModalBtn")?.addEventListener("click", closeModal);

$("transactionModal")?.addEventListener("click", event => {
    if (event.target === $("transactionModal")) {
        closeModal();
    }
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
        closeModal();
    }
});

// ==================================================
// INITIALIZE PAGE
// ==================================================

async function initializeHistoryPage() {
    setText("currentDate", getMalaysiaHeaderDate());
    setText("footerYear", new Date().getFullYear());

    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user) {
            transactions = [];
            filteredTransactions = [];

            renderSummary();
            applyFilters();

            showTableMessage(
                "Please sign in to view your transaction history."
            );

            return;
        }

        await loadTransactions(user);

    } catch (error) {
        console.error("History initialization error:", error);

        showTableMessage(
            "Unable to initialize transaction history. Please sign in again."
        );
    }
}

initializeHistoryPage();