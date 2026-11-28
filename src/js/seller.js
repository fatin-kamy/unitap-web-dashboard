
import { initializeApp, getApps }
    from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";

import {
    getFirestore,
    collection,
    doc,
    getDocs,
    addDoc,
    updateDoc,
    deleteDoc,
    query,
    where,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import {
    getAuth,
    onAuthStateChanged,
    signOut
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

// ==================================================
// FIREBASE
// ==================================================

const firebaseConfig = {
    apiKey: "AIzaSyDCzxn7X5ijV7RJ2tgVb1bAl7NVxWL3adM",
    authDomain: "webdashboard-b6664.firebaseapp.com",
    projectId: "webdashboard-b6664",
    storageBucket: "webdashboard-b6664.firebasestorage.app",
    messagingSenderId: "830941619960",
    appId: "1:830941619960:web:8d165f1c2fb0ed23657d0d"
};

const app = getApps().length
    ? getApps()[0]
    : initializeApp(firebaseConfig);

const db = getFirestore(app);
const auth = getAuth(app);

const productsRef = collection(db, "products");
const categoriesRef = collection(db, "categories");

const $ = id => document.getElementById(id);

let products = [];
let categories = [];
let currentUser = null;
let editingCategoryId = null;

const money = value =>
    "RM " + Number(value || 0).toLocaleString("en-MY", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });

function on(id, eventName, handler) {
    const element = $(id);
    if (element) {
        element.addEventListener(eventName, handler);
    }
}

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
}

function showMessage(message, isError = false) {
    const element = $("inventoryMessage");

    if (element) {
        element.textContent = message;
        element.style.color = isError ? "#b42318" : "";
    }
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

function requireLogin() {
    if (!currentUser) {
        alert(
            "Please sign in with Firebase Authentication before making changes."
        );
        return false;
    }

    return true;
}

// ==================================================
// CATEGORIES
// ==================================================

function categoryName(category) {
    return category.categoryName ||
        category.name ||
        category.category ||
        category.id ||
        "Unnamed category";
}

function getCategoryName(categoryId) {
    const category = categories.find(item => item.id === categoryId);

    return category
        ? categoryName(category)
        : (categoryId || "Uncategorised");
}

async function loadCategories() {
    const snapshot = await getDocs(categoriesRef);

    categories = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
    })).filter(item => item.isActive !== false);

    const select = $("productCategory");

    if (select) {
        const previousValue = select.value;
        select.replaceChildren();

        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = categories.length
            ? "Select a category"
            : "No categories available";

        select.appendChild(placeholder);

        categories.forEach(category => {
            const option = document.createElement("option");
            option.value = category.id;
            option.textContent = categoryName(category);
            select.appendChild(option);
        });

        if (categories.some(item => item.id === previousValue)) {
            select.value = previousValue;
        }

        select.disabled = categories.length === 0;
    }

    const addButton = $("addProductBtn");

    if (addButton) {
        addButton.disabled = !currentUser || categories.length === 0;
    }
}

async function renderCategories() {
    const list = $("categoryList");
    if (!list) return;

    list.textContent = "Loading categories...";

    try {
        await loadCategories();
        list.replaceChildren();

        if (!categories.length) {
            list.textContent = "No categories yet. Add one above.";
            return;
        }

        categories.forEach(category => {
            const row = document.createElement("div");
            row.className = "category-row";

            const name = document.createElement("span");
            name.textContent = categoryName(category);

            const actions = document.createElement("div");
            actions.className = "action-buttons";

            const editButton = document.createElement("button");
            editButton.type = "button";
            editButton.className = "edit-category-btn";
            editButton.textContent = "Edit";
            editButton.disabled = !currentUser;

            editButton.addEventListener("click", () => {
                editingCategoryId = category.id;

                if ($("categoryName")) {
                    $("categoryName").value = categoryName(category);
                    $("categoryName").focus();
                }

                setText("saveCategoryBtn", "Save Changes");

                if ($("cancelEditCategoryBtn")) {
                    $("cancelEditCategoryBtn").hidden = false;
                }

                setText("categoryMessage", "");
            });

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.className = "delete-category-btn";
            deleteButton.textContent = "Delete";
            deleteButton.disabled = !currentUser;

            deleteButton.addEventListener("click", () => {
                removeCategory(category.id, categoryName(category));
            });

            actions.append(editButton, deleteButton);
            row.append(name, actions);
            list.appendChild(row);
        });
    } catch (error) {
        console.error("Could not load categories:", error);
        list.textContent =
            "Could not load categories. Check Firestore rules and Console.";
    }
}

function resetCategoryForm() {
    editingCategoryId = null;

    if ($("categoryForm")) $("categoryForm").reset();

    setText("saveCategoryBtn", "Add Category");

    if ($("cancelEditCategoryBtn")) {
        $("cancelEditCategoryBtn").hidden = true;
    }

    setText("categoryMessage", "");
}

function openCategoryModal() {
    if ($("categoryModal")) {
        $("categoryModal").classList.add("show");
        resetCategoryForm();
        renderCategories();
    }
}

function closeCategoryModal() {
    if ($("categoryModal")) {
        $("categoryModal").classList.remove("show");
    }

    resetCategoryForm();
}

on("manageCategoriesBtn", "click", () => {
    if (!requireLogin()) return;
    openCategoryModal();
});

on("closeCategoryModal", "click", closeCategoryModal);
on("cancelEditCategoryBtn", "click", resetCategoryForm);

on("categoryModal", "click", event => {
    if (event.target === $("categoryModal")) {
        closeCategoryModal();
    }
});

on("categoryForm", "submit", async event => {
    event.preventDefault();

    if (!requireLogin()) return;

    const input = $("categoryName");
    if (!input) return;

    const name = input.value.trim();

    if (!name) {
        setText("categoryMessage", "Enter a category name.");
        return;
    }

    const button = $("saveCategoryBtn");
    if (button) button.disabled = true;

    setText("categoryMessage", "Saving category...");

    try {
        const snapshot = await getDocs(categoriesRef);

        const duplicate = snapshot.docs.some(item => {
            if (item.id === editingCategoryId) return false;

            const data = item.data();
            const existingName =
                data.categoryName || data.name || data.category || "";

            return data.isActive !== false &&
                existingName.trim().toLowerCase() === name.toLowerCase();
        });

        if (duplicate) {
            setText("categoryMessage", "This category already exists.");
            return;
        }

        if (editingCategoryId) {
            await updateDoc(doc(db, "categories", editingCategoryId), {
                categoryName: name,
                updatedAt: serverTimestamp()
            });
        } else {
            await addDoc(categoriesRef, {
                categoryName: name,
                isActive: true,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });
        }

        resetCategoryForm();
        await renderCategories();
        setText("categoryMessage", "Category saved successfully.");
    } catch (error) {
        console.error("Error saving category:", error);
        setText(
            "categoryMessage",
            "Could not save category. Check Firebase Authentication and Firestore rules."
        );
    } finally {
        if (button) button.disabled = false;
    }
});

async function removeCategory(id, name) {
    if (!requireLogin()) return;

    try {
        const snapshot = await getDocs(
            query(productsRef, where("categoryId", "==", id))
        );

        if (!snapshot.empty) {
            alert(
                `Cannot delete "${name}" because ${snapshot.size} product(s) use it. Reassign those products first.`
            );
            return;
        }

        if (!confirm(`Delete category "${name}"?`)) return;

        await deleteDoc(doc(db, "categories", id));

        await renderCategories();
        setText("categoryMessage", "Category deleted.");
    } catch (error) {
        console.error("Error deleting category:", error);
        alert("Could not delete category. Check Firestore rules.");
    }
}

// ==================================================
// PRODUCTS — LOAD EXISTING FIRESTORE DATA
// ==================================================

async function loadProducts() {
    const body = $("inventoryBody");

    if (body) {
        body.innerHTML = `
            <tr><td colspan="6" class="empty-state">
                Loading products...
            </td></tr>`;
    }

    try {
        const snapshot = await getDocs(productsRef);

        products = snapshot.docs.map(item => ({
            id: item.id,
            ...item.data()
        }));

        renderInventory();

        showMessage(
            `Loaded ${products.length} product(s) from Firestore.`
        );
    } catch (error) {
        console.error("Error loading products:", error);

        if (body) {
            body.innerHTML = `
                <tr><td colspan="6" class="empty-state">
                    Could not load products. Check Firestore permissions.
                </td></tr>`;
        }

        showMessage(
            "Could not read products from Firestore. Check Console and Security Rules.",
            true
        );
    }
}

function isLowStock(product) {
    return Number(product.stockQuantity || 0) <=
        Number(product.minStockLevel ?? 10);
}

function renderInventory(searchTerm) {
    const body = $("inventoryBody");
    if (!body) return;

    if (searchTerm === undefined) {
        searchTerm = $("productSearch")?.value || "";
    }

    const term = String(searchTerm).trim().toLowerCase();

    // Show existing records unless explicitly marked inactive.
    const activeProducts = products.filter(
        product => product.isActive !== false
    );

    const filtered = activeProducts.filter(product => {
        const name = String(product.productName || "").toLowerCase();
        const category = String(
            getCategoryName(product.categoryId)
        ).toLowerCase();

        return name.includes(term) || category.includes(term);
    });

    body.replaceChildren();

    if (!filtered.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 6;
        cell.className = "empty-state";
        cell.textContent = products.length
            ? "No matching active products found."
            : "No products were returned by Firestore.";

        row.appendChild(cell);
        body.appendChild(row);
    }

    filtered.forEach(product => {
        const row = document.createElement("tr");
        const lowStock = isLowStock(product);

        row.innerHTML = `
            <td>
                <div class="product-cell">
                    <div class="product-avatar">${
                        escapeHTML(
                            (product.productName || "?")
                                .charAt(0).toUpperCase()
                        )
                    }</div>
                    <strong>${escapeHTML(product.productName || "Unnamed product")}</strong>
                </div>
            </td>
            <td>${escapeHTML(getCategoryName(product.categoryId))}</td>
            <td>${money(product.sellingPrice)}</td>
            <td>${Number(product.stockQuantity || 0)}</td>
            <td>
                <span class="status-pill ${
                    lowStock ? "status-low" : "status-active"
                }">${lowStock ? "Low Stock" : "In Stock"}</span>
            </td>
            <td>
                <div class="action-buttons">
                    <button type="button" class="action-btn edit-btn"
                        data-edit="${escapeHTML(product.id)}"
                        ${!currentUser ? "disabled" : ""}>Edit</button>
                    <button type="button" class="action-btn delete-btn"
                        data-deactivate="${escapeHTML(product.id)}"
                        ${!currentUser ? "disabled" : ""}>Deactivate</button>
                </div>
            </td>`;

        body.appendChild(row);
    });

    setText("totalProducts", activeProducts.length);
    setText(
        "lowStockCount",
        activeProducts.filter(isLowStock).length
    );
    setText("inventoryCount", filtered.length);

    const addButton = $("addProductBtn");
    if (addButton) {
        addButton.disabled = !currentUser || categories.length === 0;
    }
}

function openModal(product = null) {
    if (!requireLogin()) return;

    if (!$("productModal") || !$("productForm")) return;

    $("productForm").reset();

    if ($("productId")) $("productId").value = product?.id || "";

    setText(
        "modalTitle",
        product ? "Edit Product" : "Add Product"
    );

    if ($("productCost")) {
        $("productCost").value = product?.costPrice ?? 0;
    }

    if ($("productMinStock")) {
        $("productMinStock").value = product?.minStockLevel ?? 10;
    }

    if (product) {
        if ($("productName")) {
            $("productName").value = product.productName || "";
        }

        if ($("productCategory")) {
            $("productCategory").value = product.categoryId || "";
        }

        if ($("productPrice")) {
            $("productPrice").value = product.sellingPrice ?? 0;
        }

        if ($("productStock")) {
            $("productStock").value = product.stockQuantity ?? 0;
        }
    }

    setText("formMessage", "");
    $("productModal").classList.add("show");
}

function closeModal() {
    if ($("productModal")) {
        $("productModal").classList.remove("show");
    }
}

on("addProductBtn", "click", async () => {
    if (!requireLogin()) return;

    try {
        await loadCategories();

        if (!categories.length) {
            alert("Add a category before adding a product.");
            openCategoryModal();
            return;
        }

        openModal();
    } catch (error) {
        console.error("Error preparing product form:", error);
        alert("Unable to load categories. Check the browser Console.");
    }
});

on("closeModalBtn", "click", closeModal);
on("cancelModalBtn", "click", closeModal);

on("productModal", "click", event => {
    if (event.target === $("productModal")) closeModal();
});

on("productForm", "submit", async event => {
    event.preventDefault();

    if (!requireLogin()) return;

    const id = $("productId")?.value || "";
    const productName = $("productName")?.value.trim() || "";
    const categoryId = $("productCategory")?.value || "";
    const costPrice = Number($("productCost")?.value);
    const sellingPrice = Number($("productPrice")?.value);
    const stockQuantity = Number($("productStock")?.value);
    const minStockLevel = Number($("productMinStock")?.value);

    const numbers = [
        costPrice,
        sellingPrice,
        stockQuantity,
        minStockLevel
    ];

    if (
        !productName ||
        !categoryId ||
        !categories.some(category => category.id === categoryId) ||
        !numbers.every(Number.isFinite) ||
        numbers.some(number => number < 0) ||
        !Number.isInteger(stockQuantity) ||
        !Number.isInteger(minStockLevel)
    ) {
        setText(
            "formMessage",
            "Enter valid product details and select a category."
        );
        return;
    }

    const button = $("saveProductBtn");
    if (button) button.disabled = true;

    try {
        const previous = products.find(product => product.id === id);

        const data = {
            productName,
            categoryId,
            costPrice,
            sellingPrice,
            stockQuantity,
            minStockLevel,
            isActive: true,
            status: stockQuantity === 0 ? "out_of_stock" : "available",
            sellerId: previous?.sellerId || currentUser.uid,
            updatedAt: serverTimestamp()
        };

        if (id) {
            await updateDoc(doc(db, "products", id), data);
        } else {
            await addDoc(productsRef, {
                ...data,
                createdAt: serverTimestamp()
            });
        }

        await loadProducts();
        closeModal();
        showMessage("Product saved successfully.");
    } catch (error) {
        console.error("Error saving product:", error);
        setText(
            "formMessage",
            "Could not save product. Check Firebase Authentication and Firestore rules."
        );
    } finally {
        if (button) button.disabled = false;
    }
});

async function deactivateProduct(id) {
    if (!requireLogin()) return;

    const product = products.find(item => item.id === id);
    if (!product) return;

    if (!confirm(`Deactivate "${product.productName}"?`)) return;

    try {
        await updateDoc(doc(db, "products", id), {
            isActive: false,
            status: "inactive",
            updatedAt: serverTimestamp()
        });

        await loadProducts();
        showMessage("Product deactivated.");
    } catch (error) {
        console.error("Error deactivating product:", error);
        showMessage("Could not deactivate product.", true);
    }
}

on("productSearch", "input", event => {
    renderInventory(event.target.value);
});

on("inventoryBody", "click", event => {
    const editButton = event.target.closest("[data-edit]");
    const deactivateButton = event.target.closest("[data-deactivate]");

    if (editButton) {
        const product = products.find(
            item => item.id === editButton.dataset.edit
        );

        if (product) openModal(product);
    }

    if (deactivateButton) {
        deactivateProduct(deactivateButton.dataset.deactivate);
    }
});

// ==================================================
// DEMO SALES CHART AND PDF EXPORT
// ==================================================

const demoSales = {
    "7": {
        labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        values: [420, 560, 390, 720, 610, 840, 740],
        total: 4280.50,
        transactions: 186
    },
    "30": {
        labels: ["Week 1", "Week 2", "Week 3", "Week 4"],
        values: [3200, 4100, 3650, 4280.50],
        total: 15230.50,
        transactions: 642
    },
    "12": {
        labels: [
            "Jan", "Feb", "Mar", "Apr", "May", "Jun",
            "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
        ],
        values: [
            8200, 9100, 8700, 10200, 9800, 11400,
            10900, 12100, 11600, 13200, 12800, 14200
        ],
        total: 132100,
        transactions: 5680
    }
};

let currentPeriod = $("salesPeriod")?.value || "7";
let salesChart = null;

setText(
    "currentDate",
    new Date().toLocaleDateString("en-MY", {
        day: "numeric",
        month: "short",
        year: "numeric"
    })
);

function updateSalesSummary() {
    const data = demoSales[currentPeriod];
    if (!data) return;

    setText("totalSales", money(data.total));
    setText(
        "totalTransactions",
        data.transactions.toLocaleString("en-MY")
    );
    setText("chartSalesTotal", money(data.total));
}

function renderChart() {
    const canvas = $("salesChart");

    if (!canvas || typeof Chart === "undefined") return;

    const data = demoSales[currentPeriod];
    if (!data) return;

    const context = canvas.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, 320);

    gradient.addColorStop(0, "rgba(217, 54, 120, 0.22)");
    gradient.addColorStop(0.55, "rgba(168, 85, 232, 0.10)");
    gradient.addColorStop(1, "rgba(255, 154, 68, 0.015)");

    if (salesChart) salesChart.destroy();

    salesChart = new Chart(context, {
        type: "line",
        data: {
            labels: data.labels,
            datasets: [{
                label: "Sales (RM)",
                data: data.values,
                borderColor: "#a855e8",
                backgroundColor: gradient,
                pointBackgroundColor: "#d93678",
                pointBorderColor: "#ffffff",
                pointBorderWidth: 3,
                pointRadius: 4,
                borderWidth: 3,
                fill: true,
                tension: 0.4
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
                x: { grid: { display: false } },
                y: {
                    beginAtZero: true,
                    ticks: {
                        callback: value => "RM " + value
                    }
                }
            }
        }
    });

    updateSalesSummary();
}

on("salesPeriod", "change", event => {
    currentPeriod = event.target.value;
    renderChart();
});

on("exportPdfBtn", "click", async () => {
    if (typeof html2pdf === "undefined" || !salesChart) {
        alert("PDF export is unavailable. Check your internet connection.");
        return;
    }

    const button = $("exportPdfBtn");
    if (button) button.disabled = true;

    try {
        const data = demoSales[currentPeriod];

        setText(
            "pdfPeriod",
            "Period: " + ($("salesPeriod")?.selectedOptions[0]?.textContent || "")
        );

        setText(
            "pdfGeneratedDate",
            "Generated: " + new Date().toLocaleString("en-MY")
        );

        setText("pdfSales", money(data.total));
        setText(
            "pdfTransactions",
            data.transactions.toLocaleString("en-MY")
        );

        if ($("pdfChartImage")) {
            $("pdfChartImage").src = salesChart.toBase64Image();
        }

        const report = $("pdfReport");
        if (!report) throw new Error("PDF report element is missing.");

        report.style.display = "block";

        await html2pdf().set({
            margin: [12, 12, 12, 12],
            filename: "UniTap_Sales_Graph.pdf",
            image: { type: "jpeg", quality: 0.98 },
            html2canvas: {
                scale: 2,
                backgroundColor: "#ffffff",
                useCORS: true
            },
            jsPDF: {
                unit: "mm",
                format: "a4",
                orientation: "landscape"
            },
            pagebreak: { mode: ["avoid-all"] }
        }).from(report).save();

        report.style.display = "none";
    } catch (error) {
        console.error("PDF export error:", error);

        if ($("pdfReport")) {
            $("pdfReport").style.display = "none";
        }

        alert("Unable to export PDF. Check the browser Console.");
    } finally {
        if (button) button.disabled = false;
    }
});

// Demo navigation
document.querySelectorAll("[data-demo]").forEach(link => {
    link.addEventListener("click", event => {
        event.preventDefault();
        alert(link.dataset.demo + " page is not connected yet.");
    });
});

// ==================================================
// AUTHENTICATION AND INITIALIZATION
// ==================================================

on("logoutLink", "click", async event => {
    event.preventDefault();

    try {
        await signOut(auth);
        window.location.href = "../index.html";
    } catch (error) {
        console.error("Logout error:", error);
        alert("Unable to log out. Please try again.");
    }
});

async function initializeDashboard() {
    // Try loading existing records independently of login state.
    // Firestore Security Rules must permit these reads.
    try {
        await loadCategories();
    } catch (error) {
        console.error("Initial category load failed:", error);
    }

    await loadProducts();
}

onAuthStateChanged(auth, async user => {
    currentUser = user;

    const manageButton = $("manageCategoriesBtn");
    if (manageButton) {
        manageButton.disabled = !currentUser;
    }

    // Refresh inventory buttons to reflect the current login state.
    renderInventory();

    // Crucial: still attempt to read existing products when signed out.
    // If rules require authentication, loadProducts will show an error.
    await initializeDashboard();
});

renderChart();