import { supabase } from "../supabaseClient.js";
import {
    formatMalaysiaDateTime,
    getMalaysiaDateKey,
    parseMalaysiaDate
} from "../js/utils/dateUtils.js";

// ==================================================
// STATE
// ==================================================

let posProducts = [];
let posCategories = [];
let posTransactions = [];
const posCart = new Map();

let posCurrentUser = null;
let posSelectedCategory = "all";
let posSearchTerm = "";
let posLoading = false;
let posMessageTimer = null;
let posPendingTransaction = null;
let posSelectedTerminalId = null;
let posTxSubscription = null;

const pos$ = id => document.getElementById(id);

// ==================================================
// HELPERS
// ==================================================

function posMoney(value) {
    const amount = Number(value ?? 0);

    return "RM " + (Number.isFinite(amount) ? amount : 0)
        .toLocaleString("en-MY", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
}

function posCents(value) {
    return Math.round((Number(value) || 0) * 100);
}

function posCategoryName(category) {
    return category.categoryName ||
        category.name ||
        category.category ||
        "Uncategorised";
}

function posGetCategoryName(categoryId) {
    const category = posCategories.find(item => item.id === categoryId);
    return category ? posCategoryName(category) : "Uncategorised";
}

function posGetStock(product) {
    const stock = Number(product.stockQuantity ?? 0);

    return Number.isFinite(stock)
        ? Math.max(0, Math.floor(stock))
        : 0;
}

function posIsActive(product) {
    return product.isActive !== false &&
        String(product.status || "").toLowerCase() !== "inactive";
}

function posIsAvailable(product) {
    return posIsActive(product) && posGetStock(product) > 0;
}


function posGetPrice(product) {
    const price = Number(product.sellingPrice ?? 0);

    return Number.isFinite(price) && price >= 0 ? price : 0;
}

function posGetBarcode(product) {
    return String(product?.barcode ?? "").trim();
}

function posHandleBarcodeScan(rawCode) {
    const code = String(rawCode || "").trim();
    if (!code) return false;

    const matched = posProducts.find(product => {
        if (!posIsActive(product)) return false;
        const productBarcode = posGetBarcode(product);
        return productBarcode !== "" && productBarcode.toLowerCase() === code.toLowerCase();
    });

    if (!matched) {
        posShowMessage(`No product found for barcode "${code}".`, true);
        return false;
    }

    if (!posIsAvailable(matched)) {
        posShowMessage(`${matched.productName || "Product"} is out of stock.`, true);
        return false;
    }

    posAddToCart(matched.id);
    return true;
}

function posFormatPaymentMethodLabel(method) {
    if (method === "payment_nfc") return "Student NFC Card";
    if (method === "payment_qr" || method === "qr") return "QR Payment";
    if (method === "payment_cash" || method === "cash") return "Cash";
    return method || "—";
}

function posIsTerminalPayment(method) {
    return (
        method === "payment_nfc" ||
        method === "payment_qr" ||
        method === "payment_cash"
    );
}

function posShowMessage(message, isError = false) {
    let element = pos$("pos-message");

    if (!element) {
        element = document.createElement("div");
        element.id = "pos-message";
        element.className = "message";
        element.setAttribute("role", "status");
        element.setAttribute("aria-live", "polite");

        document.querySelector(".main-content")?.prepend(element);
    }

    element.hidden = false;
    element.textContent = message;
    element.classList.toggle("message-error", isError);
    element.classList.toggle("message-success", !isError);

    if (posMessageTimer) clearTimeout(posMessageTimer);

    posMessageTimer = setTimeout(() => {
        element.hidden = true;
    }, 6000);
}

function posGetTimestamp(transaction) {
    const rawDate = transaction?.timestamp || transaction?.createdAt;
    const parsed = parseMalaysiaDate(rawDate);
    return parsed ? parsed.getTime() : 0;
}

function posFormatDate(transaction) {
    const rawDate = transaction.timestamp || transaction.createdAt;
    return formatMalaysiaDateTime(rawDate);
}

function posCreateCell(value, className = "") {
    const cell = document.createElement("td");
    cell.textContent = String(value ?? "—");

    if (className) cell.className = className;

    return cell;
}

function posSetStat(id, value) {
    const element = pos$(id);
    if (element) element.textContent = value;
}

function posMakeTransactionId() {
    const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `EIT-${Date.now()}-${randomPart}`;
}

function posGetDiscountInput() {
    const rawType = String(pos$("discount-type")?.value || "fixed")
        .trim()
        .toLowerCase();

    const discountType = (
        rawType === "percentage" ||
        rawType === "percent" ||
        rawType === "%"
    )
        ? "percentage"
        : "fixed";

    const rawValue = String(pos$("discount-value")?.value ?? "0")
        .replace(/[^0-9.-]/g, "")
        .trim();

    const parsed = rawValue === "" ? 0 : Number(rawValue);
    const discountValue = Number.isFinite(parsed)
        ? Math.round(parsed * 100) / 100
        : NaN;

    return { discountType, discountValue };
}

function posRenderPaymentConfirmation() {
    const confirmation = pos$("payment-confirmation");
    const checkoutSummary = pos$("checkout-summary");
    const checkoutButton = pos$("checkout-button");
    const formFields = pos$("checkout-form-fields");
    const cartItemsBox = pos$("cart-items");

    if (!confirmation || !checkoutSummary || !checkoutButton) return;

    const pending = posPendingTransaction;
    const isTerminal = pending && posIsTerminalPayment(pending.paymentMethod);

    const retryButton = pos$("retry-terminal-request-button");
    if (retryButton) {
        retryButton.hidden = !isTerminal;
        retryButton.disabled = posLoading;
    }

    confirmation.hidden = !pending;
    checkoutSummary.hidden = !!pending;
    checkoutButton.hidden = !!pending;
    if (formFields) formFields.hidden = !!pending;
    if (cartItemsBox) cartItemsBox.hidden = !!pending;

    const newSaleButton = pos$("new-sale-button");
    if (newSaleButton) {
        newSaleButton.disabled = !!pending || posLoading;
    }

    if (!pending) return;

    pos$("pending-transaction-id").textContent =
        pending.transactionId || pending.id;

    pos$("pending-payment-method").textContent =
        posFormatPaymentMethodLabel(pending.paymentMethod);

    pos$("pending-total").textContent =
        posMoney(pending.total);

    const statusEl = pos$("pending-payment-status");
    if (statusEl) {
        if (pending.paymentMethod === "payment_nfc") {
            statusEl.textContent = pending.buyerReference
                ? "Pending (NFC Card Verified — Ready to Confirm)"
                : "Pending (Waiting for Student NFC Tap)";
        } else if (pending.paymentMethod === "payment_qr") {
            statusEl.textContent = "Pending (Waiting for QR Scan & Confirmation)";
        } else {
            statusEl.textContent = "Pending (Cash at Counter)";
        }
    }

    const confirmButton = pos$("confirm-payment-button");
    if (confirmButton) {
        const waitingForNfc =
            pending.paymentMethod === "payment_nfc" && !pending.buyerReference;
        confirmButton.disabled = posLoading || waitingForNfc;
        confirmButton.textContent = posLoading
            ? "Confirming Payment..."
            : waitingForNfc
                ? "Waiting for NFC Tap..."
                : "Confirm Payment";
    }

    const cancelButton = pos$("cancel-payment-button");
    if (cancelButton) {
        cancelButton.disabled = posLoading;
    }
}

async function posGetActiveTerminalId() {
    const { data, error } = await supabase
        .from("terminals")
        .select("terminalId, lastSeen")
        .eq("purpose", "payment")
        .eq("status", "active");

    if (error) {
        console.error("Terminal lookup failed:", error);
        throw new Error("Unable to find payment terminal.");
    }

    const now = Date.now();

    const onlineTerminals = (data || []).filter(terminal => {
        if (!terminal.lastSeen) return false;

        const lastSeen = new Date(terminal.lastSeen).getTime();
        const age = now - lastSeen;

        return age >= 0 && age <= 120000;
    });

    if (onlineTerminals.length === 0) {
        throw new Error("No online payment terminal available.");
    }

    if (onlineTerminals.length > 1) {
        throw new Error(
            "Multiple payment terminals are online. Please check terminal configuration."
        );
    }

    return onlineTerminals[0].terminalId;
}

async function posSendPaymentRequest(transaction) {
    if (!transaction?.id) {
        throw new Error("Invalid transaction.");
    }

    const terminalId = await posGetActiveTerminalId();
    posSelectedTerminalId = terminalId;

    const { data, error } = await supabase.functions.invoke(
        "posrequest",
        {
            body: {
                transactionId: transaction.id,
                terminalId
            }
        }
    );

    if (error) {
        let detailedError = error.message;
        try {
            const errBody = await error.context?.json();
            if (errBody?.error) detailedError = errBody.error;
        } catch (_) {}
        throw new Error(detailedError || "Unable to send payment request.");
    }

    if (!data?.success) {
        throw new Error(
            data?.error || "Unable to send payment request."
        );
    }

    return data;
}

// ==================================================
// LOAD PRODUCTS AND CATEGORIES
// ==================================================

async function posLoadProducts() {
    try {
        const [
            { data: products, error: productsError },
            { data: categories, error: categoriesError }
        ] = await Promise.all([
            supabase.from("products").select("*"),
            supabase.from("categories").select("*")
        ]);

        if (productsError) throw productsError;
        if (categoriesError) throw categoriesError;

        posProducts = products || [];

        posCategories = (categories || []).filter(
            category => category.isActive !== false
        );

        posRenderCategories();
        posRenderProducts();
    } catch (error) {
        console.error("Product loading error:", error);
        posShowMessage(
            "Unable to load products and categories.",
            true
        );
    }
}

// ==================================================
// CATEGORY FILTERS
// ==================================================

function posRenderCategories() {
    const select = pos$("category-filter");
    const chips = pos$("category-chips");

    if (
        posSelectedCategory !== "all" &&
        !posCategories.some(category => category.id === posSelectedCategory)
    ) {
        posSelectedCategory = "all";
    }

    if (select) {
        select.replaceChildren();

        const allOption = document.createElement("option");
        allOption.value = "all";
        allOption.textContent = "All Categories";
        select.appendChild(allOption);

        posCategories.forEach(category => {
            const option = document.createElement("option");
            option.value = category.id;
            option.textContent = posCategoryName(category);
            select.appendChild(option);
        });

        select.value = posSelectedCategory;
    }

    if (chips) {
        chips.replaceChildren();

        const categories = [
            { id: "all", name: "All Products" },
            ...posCategories.map(category => ({
                id: category.id,
                name: posCategoryName(category)
            }))
        ];

        categories.forEach(category => {
            const button = document.createElement("button");
            button.type = "button";
            button.className =
                "category-chip" +
                (category.id === posSelectedCategory ? " active" : "");
            button.dataset.category = category.id;
            button.textContent = category.name;
            chips.appendChild(button);
        });
    }
}

pos$("category-filter")?.addEventListener("change", event => {
    posSelectedCategory = event.target.value || "all";
    posRenderCategories();
    posRenderProducts();
});

pos$("category-chips")?.addEventListener("click", event => {
    const button = event.target.closest("[data-category]");
    if (!button) return;

    posSelectedCategory = button.dataset.category || "all";
    posRenderCategories();
    posRenderProducts();
});

// ==================================================
// PRODUCT GRID AND SEARCH
// ==================================================

function posRenderProducts() {
    const grid = pos$("product-grid");
    if (!grid) return;

    grid.replaceChildren();

    const filteredProducts = posProducts.filter(product => {
        if (!posIsActive(product)) return false;

        const name = String(product.productName || "").toLowerCase();
        const categoryName =
            posGetCategoryName(product.categoryId).toLowerCase();
        const barcode = posGetBarcode(product).toLowerCase();
    

        const matchesSearch =
            name.includes(posSearchTerm) ||
            categoryName.includes(posSearchTerm) ||
            barcode.includes(posSearchTerm);

        const matchesCategory =
            posSelectedCategory === "all" ||
            product.categoryId === posSelectedCategory;

        return matchesSearch && matchesCategory;
    });

    if (!filteredProducts.length) {
        const empty = document.createElement("p");
        empty.className = "empty-table";
        empty.textContent = "No matching products found.";
        grid.appendChild(empty);
        return;
    }

    filteredProducts.forEach(product => {
        const card = document.createElement("article");
        card.className = "product-card";

        const name = document.createElement("h3");
        name.className = "product-name";
        name.textContent = product.productName || "Unnamed product";

        const category = document.createElement("p");
        category.className = "product-category";
        category.textContent = posGetCategoryName(product.categoryId);

        const price = document.createElement("p");
        price.className = "product-price";
        price.textContent = posMoney(posGetPrice(product));

        const stock = document.createElement("p");
        stock.className = "product-stock";
        stock.textContent = posIsAvailable(product)
            ? `${posGetStock(product)} in stock`
            : "Out of stock";

        const addButton = document.createElement("button");
        addButton.type = "button";
        addButton.className = "add-to-cart-btn";
        addButton.dataset.productId = product.id;
        addButton.disabled = !posIsAvailable(product);
        addButton.textContent = posIsAvailable(product)
            ? "Add to Cart +"
            : "Out of Stock";

        card.append(name, category, price, stock, addButton);
        grid.appendChild(card);
    });
}

pos$("product-search")?.addEventListener("input", event => {
    posSearchTerm = String(event.target.value || "").trim().toLowerCase();
    posRenderProducts();
});

pos$("product-grid")?.addEventListener("click", event => {
    const button = event.target.closest("[data-product-id]");
    if (!button || button.disabled) return;

    posAddToCart(button.dataset.productId);
});

pos$("product-grid")?.addEventListener("click", event => {
    const button = event.target.closest("[data-product-id]");
    if (!button || button.disabled) return;

    posAddToCart(button.dataset.productId);
});

let posBarcodeBuffer = "";
let posLastBarcodeKeyTime = 0;

document.addEventListener("keydown", event => {
    if (posPendingTransaction || posLoading) return;

    const activeTag = document.activeElement?.tagName?.toLowerCase();
    const isTypingInField =
        activeTag === "input" ||
        activeTag === "textarea" ||
        activeTag === "select" ||
        document.activeElement?.isContentEditable;

    if (document.activeElement === pos$("product-search") && event.key === "Enter") {
        const value = pos$("product-search").value.trim();
        if (value && posHandleBarcodeScan(value)) {
            event.preventDefault();
            pos$("product-search").value = "";
            posSearchTerm = "";
            posRenderProducts();
        }
        return;
    }

    if (isTypingInField) return;

    const now = Date.now();
    if (now - posLastBarcodeKeyTime > 120) {
        posBarcodeBuffer = "";
    }
    posLastBarcodeKeyTime = now;

    if (event.key === "Enter") {
        if (posBarcodeBuffer.length >= 2) {
            posHandleBarcodeScan(posBarcodeBuffer);
        }
        posBarcodeBuffer = "";
        return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        posBarcodeBuffer += event.key;
    }
});


// ==================================================
// CART
// ==================================================

function posAddToCart(productId) {
    const product = posProducts.find(item => item.id === productId);

    if (!product || !posIsAvailable(product)) {
        posShowMessage("This product is unavailable or out of stock.", true);
        return;
    }

    const existing = posCart.get(productId);
    const nextQuantity = (existing?.quantity || 0) + 1;

    if (nextQuantity > posGetStock(product)) {
        posShowMessage("Quantity exceeds available stock.", true);
        return;
    }

    posCart.set(productId, {
        productId,
        name: product.productName || "Unnamed product",
        price: posGetPrice(product),
        quantity: nextQuantity
    });

    posRenderCart();
    posShowMessage("Product added to cart.");
}

function posChangeQuantity(productId, change) {
    const item = posCart.get(productId);
    const product = posProducts.find(entry => entry.id === productId);

    if (!item || !product) return;

    const nextQuantity = item.quantity + change;

    if (nextQuantity <= 0) {
        posCart.delete(productId);
    } else if (nextQuantity <= posGetStock(product)) {
        item.quantity = nextQuantity;
        posCart.set(productId, item);
    } else {
        posShowMessage("Quantity exceeds available stock.", true);
    }

    posRenderCart();
}

function posGetTotals() {
    let itemCount = 0;
    let subtotalCents = 0;

    posCart.forEach(item => {
        itemCount += item.quantity;
        subtotalCents += posCents(item.price) * item.quantity;
    });

    const { discountType, discountValue } = posGetDiscountInput();

    let discountCents = 0;

    if (Number.isFinite(discountValue) && discountValue >= 0) {
        if (discountType === "fixed") {
            discountCents = Math.round(discountValue * 100);
        } else if (discountType === "percentage") {
            const clampedPct = Math.min(discountValue, 100);
            discountCents = Math.round(subtotalCents * clampedPct / 100);
        }
    }

    discountCents = Math.min(discountCents, subtotalCents);

    return {
        itemCount,
        subtotal: subtotalCents / 100,
        discount: discountCents / 100,
        total: (subtotalCents - discountCents) / 100
    };
}

function posRenderCart() {
    const container = pos$("cart-items");
    if (!container) return;

    container.replaceChildren();

    if (posCart.size === 0) {
        const empty = document.createElement("div");
        empty.className = "empty-cart";

        const icon = document.createElement("div");
        icon.className = "empty-cart-icon";
        icon.textContent = "🛒";

        const title = document.createElement("h3");
        title.textContent = "Your cart is empty";

        const description = document.createElement("p");
        description.textContent = "Selected products will appear here.";

        empty.append(icon, title, description);
        container.appendChild(empty);
    } else {
        posCart.forEach(item => {
            const row = document.createElement("div");
            row.className = "cart-item";

            const details = document.createElement("div");
            details.className = "cart-item-details";

            const name = document.createElement("h4");
            name.textContent = item.name;

            const unitPrice = document.createElement("p");
            unitPrice.textContent = `${posMoney(item.price)} each`;

            details.append(name, unitPrice);

            const controls = document.createElement("div");
            controls.className = "cart-item-controls";

            const decrease = document.createElement("button");
            decrease.type = "button";
            decrease.textContent = "−";
            decrease.dataset.action = "decrease";
            decrease.dataset.productId = item.productId;
            decrease.setAttribute("aria-label", `Decrease ${item.name} quantity`);

            const quantity = document.createElement("span");
            quantity.className = "cart-quantity";
            quantity.textContent = String(item.quantity);

            const increase = document.createElement("button");
            increase.type = "button";
            increase.textContent = "+";
            increase.dataset.action = "increase";
            increase.dataset.productId = item.productId;
            increase.setAttribute("aria-label", `Increase ${item.name} quantity`);

            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "remove-cart-item";
            remove.textContent = "Remove";
            remove.dataset.action = "remove";
            remove.dataset.productId = item.productId;

            controls.append(decrease, quantity, increase, remove);

            const lineTotal = document.createElement("strong");
            lineTotal.className = "cart-line-total";
            lineTotal.textContent = posMoney(item.price * item.quantity);

            row.append(details, controls, lineTotal);
            container.appendChild(row);
        });
    }

    const totals = posGetTotals();

    if (pos$("item-count")) {
        pos$("item-count").textContent =
            `${totals.itemCount} ${totals.itemCount === 1 ? "item" : "items"}`;
    }

    if (pos$("cart-subtotal")) {
        pos$("cart-subtotal").textContent = posMoney(totals.subtotal);
    }

    if (pos$("cart-discount")) {
        pos$("cart-discount").textContent = posMoney(totals.discount);
    }

    if (pos$("cart-total")) {
        pos$("cart-total").textContent = posMoney(totals.total);
    }

    const checkoutButton = document.querySelector(".checkout-button");

    if (checkoutButton) {
        checkoutButton.disabled =
            posCart.size === 0 || posLoading || !posCurrentUser;
    }
}

pos$("discount-type")?.addEventListener("change", () => {
    const hint = pos$("discount-hint");
    const input = pos$("discount-value");
    const { discountType, discountValue } = posGetDiscountInput();

    if (input) {
        if (discountType === "percentage") {
            input.max = "100";
            if (Number.isFinite(discountValue) && discountValue > 100) {
                input.value = "100";
            }
        } else {
            input.removeAttribute("max");
        }
    }

    if (hint) {
        hint.textContent = discountType === "percentage"
            ? "Enter discount percentage (0 - 100%)."
            : "Enter discount amount in RM.";
    }

    posRenderCart();
});

pos$("discount-value")?.addEventListener("input", posRenderCart);

pos$("cart-items")?.addEventListener("click", event => {
    const button = event.target.closest("[data-action]");
    if (!button) return;

    const productId = button.dataset.productId;

    if (button.dataset.action === "increase") {
        posChangeQuantity(productId, 1);
    } else if (button.dataset.action === "decrease") {
        posChangeQuantity(productId, -1);
    } else if (button.dataset.action === "remove") {
        posCart.delete(productId);
        posRenderCart();
    }
});

// ==================================================
// BUYER TYPE, REFERENCE & PAYMENT METHOD FILTERING
// ==================================================

function posSyncPaymentMethodOptions(buyerType) {
    const paymentSelect = pos$("payment-method");
    if (!paymentSelect) return;

    const previousValue = paymentSelect.value;
    paymentSelect.replaceChildren();

    const allowedOptions = buyerType === "student"
        ? [
            { value: "payment_nfc", label: "Student NFC Card (Terminal Tap)" },
            { value: "payment_cash", label: "Cash" }
        ]
        : [
            { value: "payment_qr", label: "QR Payment (Terminal QR)" },
            { value: "payment_cash", label: "Cash" }
        ];

    allowedOptions.forEach(opt => {
        const option = document.createElement("option");
        option.value = opt.value;
        option.textContent = opt.label;
        paymentSelect.appendChild(option);
    });

    if (allowedOptions.some(opt => opt.value === previousValue)) {
        paymentSelect.value = previousValue;
    } else {
        paymentSelect.value = allowedOptions[0].value;
    }
}

function posUpdateBuyerFields() {
    const buyerType = pos$("buyer-type")?.value || "student";
    const label = pos$("buyer-reference-label");
    const input = pos$("buyer-reference");
    const hint = pos$("buyer-reference-hint");

    posSyncPaymentMethodOptions(buyerType);

    if (!label || !input || !hint) return;

    if (buyerType === "student") {
        label.textContent = "Student Matric Reference (optional)";
        input.placeholder = "Auto-identified on NFC tap, or enter matric ID";
        input.required = false;
        hint.textContent = "Optional — student will be identified automatically upon NFC tap.";
    } else if (buyerType === "staff") {
        label.textContent = "Staff Reference (optional)";
        input.placeholder = "Enter staff ID if available";
        input.required = false;
        hint.textContent = "You may enter a staff ID, or leave it blank.";
    } else {
        label.textContent = "Visitor Reference (optional)";
        input.placeholder = "Enter visitor reference if available";
        input.required = false;
        hint.textContent = "You may enter a reference, or leave it blank.";
    }
}

pos$("buyer-type")?.addEventListener("change", posUpdateBuyerFields);

// ==================================================
// NEW SALE
// ==================================================

pos$("new-sale-button")?.addEventListener("click", () => {
    if (posLoading) return;

    if (
        posCart.size > 0 &&
        !confirm("Clear the current cart and start a new sale?")
    ) {
        return;
    }

    posCart.clear();

    if (pos$("buyer-type")) pos$("buyer-type").value = "student";
    if (pos$("buyer-reference")) pos$("buyer-reference").value = "";
    if (pos$("discount-type")) pos$("discount-type").value = "fixed";
    if (pos$("discount-value")) pos$("discount-value").value = "0";

    posUpdateBuyerFields();
    posRenderCart();
    posShowMessage("New sale started.");
});

// ==================================================
// TRANSACTIONS AND TODAY'S STATISTICS
// ==================================================

async function posLoadTransactions() {
    try {
        if (!posCurrentUser?.id) {
            posTransactions = [];
            posRenderTransactions();
            return;
        }

        const currentSellerId = String(posCurrentUser.id).trim();

        const { data, error } = await supabase
            .from("pos_transactions")
            .select("*")
            .eq("sellerId", currentSellerId)
            .order("timestamp", { ascending: false })
            .limit(10);

        if (error) throw error;

        posTransactions = data || [];

        if (!posPendingTransaction) {
            const { data: pendingData, error: pendingError } =
                await supabase
                    .from("pos_transactions")
                    .select("*")
                    .eq("sellerId", currentSellerId)
                    .eq("status", "pending")
                    .eq("paymentStatus", "Pending")
                    .order("timestamp", { ascending: false })
                    .limit(1)
                    .maybeSingle();

            if (pendingError) throw pendingError;

            if (pendingData) {
                posPendingTransaction = {
                    id: pendingData.id,
                    transactionId: pendingData.transactionId,
                    total: Number(pendingData.amount),
                    buyerType: pendingData.buyerType,
                    buyerReference: pendingData.buyerReference,
                    paymentMethod: pendingData.paymentMethod,
                    status: pendingData.status,
                    paymentStatus: pendingData.paymentStatus
                };

                if (posIsTerminalPayment(posPendingTransaction.paymentMethod)) {
                    posSubscribeTransactionStatus(posPendingTransaction.id);
                }
            }
        }

        posRenderPaymentConfirmation();
        posRenderTransactions();
    } catch (error) {
        console.error("Recent Sales error:", error);

        posTransactions = [];
        posRenderTransactions();

        posShowMessage(
            error.message || "Failed to load Recent Sales.",
            true
        );
    }
}

function posRenderTransactions() {
    const body = document.querySelector(".recent-sales tbody");

    if (body) {
        body.replaceChildren();

        const recentTransactions = posTransactions.slice(0, 10);

        if (recentTransactions.length === 0) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 6;
            cell.className = "empty-table";
            cell.textContent = "No sales to display yet.";

            row.appendChild(cell);
            body.appendChild(row);
        } else {
            recentTransactions.forEach(transaction => {
                const row = document.createElement("tr");

                const status = String(
                    transaction.status || "Recorded"
                );

                const itemNames = Array.isArray(transaction.items)
                    ? transaction.items
                        .map(item => item.productName || item.name || "Item")
                        .join(", ")
                    : (transaction.item || "—");

                const quantity = transaction.quantity ??
                    (Array.isArray(transaction.items)
                        ? transaction.items.reduce(
                            (sum, item) => sum + Number(item.quantity || 0),
                            0
                        )
                        : 0);

                row.append(
                    posCreateCell(posFormatDate(transaction)),
                    posCreateCell(
                        transaction.transactionId || transaction.id || "—"
                    ),
                    posCreateCell(itemNames),
                    posCreateCell(quantity),
                    posCreateCell(posMoney(transaction.amount)),
                    posCreateCell(
                        status,
                        ["success", "completed"].includes(
                            status.toLowerCase()
                        ) ? "status-success" : "status-other"
                    )
                );

                body.appendChild(row);
            });
        }
    }

    posUpdateTransactionStats();
}

function posUpdateTransactionStats() {
    const todayKey = getMalaysiaDateKey(new Date());

    const todaysSales = posTransactions.filter(transaction => {
        const rawDate = transaction?.timestamp || transaction?.createdAt;
        const txDateKey = getMalaysiaDateKey(rawDate);

        return (
            txDateKey === todayKey &&
            String(transaction.status).toLowerCase() === "completed" &&
            String(transaction.paymentStatus).toLowerCase() === "paid"
        );
    });

    const revenueCents = todaysSales.reduce(
        (sum, transaction) => sum + posCents(transaction.amount),
        0
    );

    const transactionCount = todaysSales.length;

    const itemsSold = todaysSales.reduce((sum, transaction) => {
        if (Array.isArray(transaction.items)) {
            return sum + transaction.items.reduce(
                (itemSum, item) =>
                    itemSum + Number(item.quantity || 0),
                0
            );
        }

        return sum + Number(transaction.quantity || 0);
    }, 0);

    posSetStat("stat-revenue", posMoney(revenueCents / 100));
    posSetStat("stat-transactions", String(transactionCount));
    posSetStat("stat-items-sold", String(itemsSold));
}

// ==================================================
// REALTIME LISTENER (NFC TAP & STATUS UPDATE)
// ==================================================

function posSubscribeTransactionStatus(transactionId) {
    if (posTxSubscription) {
        supabase.removeChannel(posTxSubscription);
        posTxSubscription = null;
    }

    if (!transactionId) return;

    posTxSubscription = supabase
        .channel(`pos-tx-${transactionId}`)
        .on(
            "postgres_changes",
            {
                event: "UPDATE",
                schema: "public",
                table: "pos_transactions",
                filter: `id=eq.${transactionId}`
            },
            async (payload) => {
                const updated = payload.new;

                if (
                    posPendingTransaction &&
                    posPendingTransaction.id === updated.id &&
                    updated.paymentMethod === "payment_nfc" &&
                    updated.buyerReference &&
                    !posPendingTransaction.buyerReference &&
                    String(updated.status).toLowerCase() === "pending"
                ) {
                    posPendingTransaction.buyerReference = updated.buyerReference;
                    posRenderPaymentConfirmation();
                    posShowMessage(
                        "Student NFC card verified at terminal! Click 'Confirm Payment' to complete."
                    );
                    return;
                }

                if (
                    String(updated.status).toLowerCase() === "completed" ||
                    String(updated.paymentStatus).toLowerCase() === "paid"
                ) {
                    if (posTxSubscription) {
                        supabase.removeChannel(posTxSubscription);
                        posTxSubscription = null;
                    }

                    posPendingTransaction = null;
                    posRenderPaymentConfirmation();
                    posRenderCart();
                    posShowMessage("Payment confirmed! Sale completed.");
                    await Promise.all([posLoadProducts(), posLoadTransactions()]);
                }
            }
        )
        .subscribe();
}

// ==================================================
// CHECKOUT
// ==================================================

async function posCheckout() {
    if (posLoading) return;

    if (posPendingTransaction) {
        posShowMessage("Please complete the pending payment first.", true);
        return;
    }

    if (!posCurrentUser) {
        posShowMessage("Please sign in before processing a sale.", true);
        return;
    }

    if (posCart.size === 0) {
        posShowMessage("Your cart is empty.", true);
        return;
    }

    const buyerType = pos$("buyer-type")?.value || "student";
    const buyerReference = String(pos$("buyer-reference")?.value || "").trim();
    const paymentMethod = pos$("payment-method")?.value || "";

    if (!["student", "staff", "visitor"].includes(buyerType)) {
        posShowMessage("Please select a valid buyer type.", true);
        return;
    }

    if (
        buyerType === "student" &&
        !["payment_nfc", "payment_cash"].includes(paymentMethod)
    ) {
        posShowMessage("Students can only pay via Student NFC Card or Cash.", true);
        return;
    }

    if (
        ["staff", "visitor"].includes(buyerType) &&
        !["payment_qr", "payment_cash"].includes(paymentMethod)
    ) {
        posShowMessage("Staff and visitors can only pay via QR Payment or Cash.", true);
        return;
    }

    const { discountType, discountValue } = posGetDiscountInput();

    if (!["fixed", "percentage"].includes(discountType)) {
        posShowMessage("Invalid discount type.", true);
        return;
    }

    if (!Number.isFinite(discountValue) || discountValue < 0) {
        posShowMessage("Invalid discount value.", true);
        return;
    }

    if (discountType === "percentage" && discountValue > 100) {
        posShowMessage("Percentage discount cannot exceed 100%.", true);
        return;
    }

    const totals = posGetTotals();

    if (
        discountType === "fixed" &&
        Math.round(discountValue * 100) > Math.round(totals.subtotal * 100)
    ) {
        posShowMessage("Fixed discount cannot exceed subtotal.", true);
        return;
    }

    const cartItems = Array.from(posCart.values()).map(item => ({
        productId: item.productId,
        quantity: item.quantity
    }));

    const checkoutButton = pos$("checkout-button");
    posLoading = true;

    if (checkoutButton) {
        checkoutButton.disabled = true;
        checkoutButton.textContent = "Saving Sale...";
    }

    const transactionId = posMakeTransactionId();

    try {
        const { data, error } = await supabase.rpc("pos_checkout", {
            p_items: cartItems,
            p_buyer_type: buyerType,
            p_buyer_reference: buyerReference || null,
            p_payment_method: paymentMethod,
            p_transaction_id: transactionId,
            p_discount_type: discountType,
            p_discount_value: discountValue
        });

        if (error) throw error;

        if (!data?.id || !data?.transactionId) {
            throw new Error("Checkout response is missing transaction details.");
        }

        posPendingTransaction = {
            id: data.id,
            transactionId: data.transactionId,
            total: Number(data.total),
            buyerType,
            buyerReference: buyerReference || null,
            paymentMethod,
            status: data.status,
            paymentStatus: data.paymentStatus
        };

        posCart.clear();

        if (posIsTerminalPayment(paymentMethod)) {
            posSubscribeTransactionStatus(posPendingTransaction.id);

            try {
                await posSendPaymentRequest(posPendingTransaction);
                if (paymentMethod === "payment_nfc") {
                    posShowMessage(
                        "Request sent to terminal. Ask student to tap NFC card & confirm amount, then click Confirm Payment."
                    );
                } else if (paymentMethod === "payment_qr") {
                    posShowMessage(
                        "QR request sent to terminal. Enter amount on terminal to display QR, then click Confirm Payment."
                    );
                } else {
                    posShowMessage(
                        "Cash amount displayed on terminal. Click Confirm Payment once cash is received."
                    );
                }
            } catch (requestError) {
                console.error("Terminal request failed:", requestError);
                posShowMessage(
                    paymentMethod === "payment_cash"
                        ? "Cash sale saved (terminal offline). Confirm payment once cash is received."
                        : (requestError.message || "Sale saved, but terminal request failed. Click Retry."),
                    paymentMethod !== "payment_cash"
                );
            }
        } else {
            posShowMessage("Cash sale saved. Please confirm payment received.");
        }

        await posLoadTransactions();

    } catch (error) {
        console.error("Checkout error:", error);
        posShowMessage(error.message || "Failed to save sale.", true);
    } finally {
        posLoading = false;
        if (checkoutButton) {
            checkoutButton.textContent = "Save Sale";
        }
        posRenderPaymentConfirmation();
        posRenderCart();
    }
}

// ==================================================
// MANUAL CONFIRM PAYMENT (UNTUK SEMUA 3 KAEDAH)
// ==================================================

async function posConfirmPayment() {
    if (posLoading || !posPendingTransaction) return;

    posLoading = true;
    posRenderPaymentConfirmation();

    try {
        if (posPendingTransaction.paymentMethod === "payment_nfc") {
            const { data: latestTx, error: fetchErr } = await supabase
                .from("pos_transactions")
                .select("buyerReference, status, paymentStatus")
                .eq("id", posPendingTransaction.id)
                .maybeSingle();

            if (fetchErr || !latestTx) {
                throw new Error("Unable to verify transaction status.");
            }

            if (latestTx.buyerReference) {
                posPendingTransaction.buyerReference = latestTx.buyerReference;
            }

            if (!posPendingTransaction.buyerReference) {
                throw new Error(
                    "Pelajar belum tap kad NFC dan sahkan jumlah pada terminal ESP32."
                );
            }
        }

        const { data, error } = await supabase.rpc("pos_confirm_payment", {
            p_transaction_id: posPendingTransaction.id
        });

        if (error) {
            throw new Error(error.message || "Unable to confirm payment.");
        }

        if (posTxSubscription) {
            supabase.removeChannel(posTxSubscription);
            posTxSubscription = null;
        }

        posPendingTransaction = null;
        posShowMessage("Payment confirmed!");
        await Promise.all([posLoadProducts(), posLoadTransactions()]);

    } catch (error) {
        console.error("Confirm payment error:", error);
        posShowMessage(error.message || "Unable to confirm payment.", true);
    } finally {
        posLoading = false;
        posRenderPaymentConfirmation();
        posRenderCart();
    }
}

// ==================================================
// EVENT LISTENERS
// ==================================================

pos$("checkout-button")?.addEventListener("click", posCheckout);
pos$("confirm-payment-button")?.addEventListener("click", posConfirmPayment);

pos$("retry-terminal-request-button")?.addEventListener("click", async () => {
    if (!posPendingTransaction || posLoading) return;

    posLoading = true;
    posRenderPaymentConfirmation();

    try {
        await posSendPaymentRequest(posPendingTransaction);
        const method = posPendingTransaction.paymentMethod;
        posShowMessage(
            method === "payment_nfc"
                ? "Payment request resent to terminal. Waiting for student NFC card."
                : method === "payment_qr"
                    ? "QR payment request resent to terminal."
                    : "Cash payment display resent to terminal."
        );
    } catch (error) {
        posShowMessage(error.message || "Failed to resend terminal request.", true);
    } finally {
        posLoading = false;
        posRenderPaymentConfirmation();
    }
});

// ==================================================
// CANCEL PENDING PAYMENT
// ==================================================

async function posCancelPayment() {
    if (posLoading || !posPendingTransaction) return;

    if (!confirm("Cancel this pending transaction? Stock will be restored.")) {
        return;
    }

    posLoading = true;
    posRenderPaymentConfirmation();

    try {
        const { error } = await supabase.rpc(
            "pos_cancel_pending_transaction",
            {
                p_transaction_id: posPendingTransaction.id
            }
        );

        if (error) throw error;

        if (posTxSubscription) {
            supabase.removeChannel(posTxSubscription);
            posTxSubscription = null;
        }

        posPendingTransaction = null;
        posShowMessage("Transaction cancelled and stock restored.");

        await Promise.all([posLoadProducts(), posLoadTransactions()]);

    } catch (error) {
        console.error("Cancel payment error:", error);
        posShowMessage(
            error.message || "Failed to cancel transaction.",
            true
        );
    } finally {
        posLoading = false;
        posRenderPaymentConfirmation();
        posRenderCart();
    }
}

pos$("cancel-payment-button")?.addEventListener("click", posCancelPayment);

// ==================================================
// INITIALIZATION
// ==================================================

async function posInit() {
    posUpdateBuyerFields();
    posRenderCart();

    const discountHint = pos$("discount-hint");
    if (discountHint) {
        const { discountType } = posGetDiscountInput();
        discountHint.textContent = discountType === "percentage"
            ? "Enter discount percentage (0 - 100%)."
            : "Enter discount amount in RM.";
    }

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: staff } = await supabase
        .from("users")
        .select("*")
        .eq("uid", user.id)
        .maybeSingle();

    posCurrentUser = staff || null;
    posRenderCart();

    await Promise.all([
        posLoadProducts(),
        posLoadTransactions()
    ]);
}

posInit();