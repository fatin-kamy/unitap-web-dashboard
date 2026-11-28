
import { supabase } from "../supabaseClient.js";
import { 
  getMalaysiaTimestamp, 
  formatMalaysiaDateTime, 
  getMalaysiaHeaderDate 
} from "./utils/dateUtils.js";

// ================= CONFIG =================

const DEFAULT_MIN_STOCK = 3;
const DEFAULT_VISIBLE_PRODUCTS = 10;

let currentSellerId = null;
let currentSellerUid = null;
let products = [];
let categories = [];
let editingCategoryId = null;
let showAllProducts = false;

const $ = (id) => document.getElementById(id);

// ================= AUTH =================

async function initializeInventory() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error || !user) {
            window.location.href = "../index.html";
            return;
        }

        // Supabase Auth user ID
        currentSellerUid = user.id;

const { data: profile, error: profileError } = await supabase
    .from("users")
    .select("id, uid")
    .eq("uid", user.id)
    .single();

if (profileError || !profile) {
    throw new Error(
        "Unable to find your user profile: " +
        (profileError?.message || "Profile not found")
    );
}

currentSellerId = profile.id;

        const dateElement = $("currentDate");

        if (dateElement) {
            dateElement.textContent = new Date().toLocaleDateString(
                "en-MY",
                {
                    weekday: "long",
                    year: "numeric",
                    month: "long",
                    day: "numeric"
                }
            );
        }

        console.log("Inventory signed in:", currentSellerId);

        await Promise.all([
            loadProducts(),
            loadCategories()
        ]);
    } catch (error) {
        console.error("INVENTORY INITIALIZATION ERROR:", error);

        showMessage(
            "inventoryMessage",
            "Unable to initialize inventory: " + error.message
        );
    }
}

// ================= PRODUCTS =================

async function loadProducts() {
    const tbody = $("inventoryBody");

    if (tbody) {
        tbody.innerHTML =
            '<tr><td colspan="7">Loading products...</td></tr>';
    }

    const { data, error } = await supabase
        .from("products")
        .select("*")
        .order("productName", { ascending: true });

    if (error) {
        console.error("LOAD PRODUCTS ERROR:", error);

        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7">Unable to load products.</td>
                </tr>
            `;
        }

        showMessage(
            "inventoryMessage",
            "Failed to load products: " + error.message
        );

        return;
    }

    // Shared inventory: all authorized staff read the same products.
    products = data || [];

    console.log("Products loaded:", products);

    applyProductFilters();
    updateProductStats();
}

// ================= PRODUCT FILTER =================

function applyProductFilters() {
    const search = (
        $("productSearch")?.value || ""
    ).trim().toLowerCase();

    const filter = $("productFilter")?.value || "all";

    const filtered = products.filter((product) => {
        const name = String(
            product.productName || ""
        ).toLowerCase();

        const barcode = String(
            product.barcode || ""
        ).trim().toLowerCase();

        const category = categories.find(
            (item) => item.id === product.categoryId
        );

        const categoryName = String(
            category?.categoryName || "Others"
        ).toLowerCase();

        const matchesSearch =
            name.includes(search) ||
            barcode.includes(search) ||
            categoryName.includes(search);

        const stock = Number(
            product.stockQuantity ?? 0
        );

        const minStock = Number(
            product.minStockLevel ?? DEFAULT_MIN_STOCK
        );

        let matchesFilter = true;

        switch (filter) {
            case "withBarcode":
                matchesFilter = barcode !== "";
                break;

            case "withoutBarcode":
                matchesFilter = barcode === "";
                break;

            case "lowStock":
                matchesFilter =
                    product.isActive !== false &&
                    stock > 0 &&
                    stock <= minStock;
                break;

            case "outOfStock":
                matchesFilter =
                    product.isActive !== false &&
                    stock === 0;
                break;
        }

        return matchesSearch && matchesFilter;
    });

    const hasSearchOrFilter =
        search !== "" || filter !== "all";

    const visibleProducts =
        hasSearchOrFilter || showAllProducts
            ? filtered
            : filtered.slice(0, DEFAULT_VISIBLE_PRODUCTS);

    renderProducts(visibleProducts);

    const countElement = $("inventoryCount");

    if (countElement) {
        countElement.textContent = filtered.length;
    }

    const viewAllBtn = $("viewAllBtn");

    if (viewAllBtn) {
        const shouldShowButton =
            !hasSearchOrFilter &&
            filtered.length > DEFAULT_VISIBLE_PRODUCTS;

        viewAllBtn.hidden = !shouldShowButton;

        viewAllBtn.textContent = showAllProducts
            ? "Show Less"
            : `View All (${filtered.length})`;

        viewAllBtn.setAttribute(
            "aria-expanded",
            String(showAllProducts && shouldShowButton)
        );
    }
}

// ================= RENDER PRODUCTS =================

function renderProducts(list) {
    const tbody = $("inventoryBody");

    if (!tbody) return;

    tbody.replaceChildren();

    if (!list.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 7;
        cell.className = "empty-state";

        const search = (
            $("productSearch")?.value || ""
        ).trim();

        const filter = $("productFilter")?.value || "all";

        if (products.length === 0) {
            cell.textContent =
                "No products found. Click Add Product to create one.";
        } else if (search || filter !== "all") {
            cell.textContent =
                "No products match your search or filter.";
        } else {
            cell.textContent = "No products found.";
        }

        row.appendChild(cell);
        tbody.appendChild(row);
        return;
    }

    list.forEach((product) => {
        const row = document.createElement("tr");

        const stock = Number(
            product.stockQuantity ?? 0
        );

        const price = Number(
            product.sellingPrice ?? 0
        );

        const minStock = Number(
            product.minStockLevel ?? DEFAULT_MIN_STOCK
        );

        const category = categories.find(
            (item) => item.id === product.categoryId
        );

        const categoryName =
            category?.categoryName || "Others";

        const values = [
            product.productName || "Unnamed",
            product.barcode || "",
            categoryName,
            `RM${price.toFixed(2)}`,
            String(stock)
        ];

        values.forEach((value, index) => {
            const cell = document.createElement("td");

            if (index === 1) {
                cell.textContent = value || "No barcode";

                if (!value) {
                    cell.classList.add("text-muted");
                }
            } else {
                cell.textContent = value;
            }

            if (index === 4 && stock <= minStock) {
                cell.classList.add("low-stock");
            }

            row.appendChild(cell);
        });

        // STATUS
        const statusCell = document.createElement("td");
        const statusLabel = document.createElement("span");

        const lowStock = stock <= minStock;
        const inactive = product.isActive === false;

        if (inactive) {
            statusLabel.className =
                "status-pill status-inactive";
            statusLabel.textContent = "Inactive";
        } else if (stock === 0) {
            statusLabel.className =
                "status-pill status-low";
            statusLabel.textContent = "Out of Stock";
        } else if (lowStock) {
            statusLabel.className =
                "status-pill status-low";
            statusLabel.textContent = "Low Stock";
        } else {
            statusLabel.className =
                "status-pill status-active";

            statusLabel.textContent = capitalize(
                product.status || "available"
            );
        }

        statusCell.appendChild(statusLabel);
        row.appendChild(statusCell);

        // ACTIONS
        const actionsCell = document.createElement("td");
        const wrapper = document.createElement("div");

        wrapper.className = "action-buttons";

        const editButton = document.createElement("button");

        editButton.type = "button";
        editButton.className = "action-btn edit-btn";
        editButton.textContent = "Edit";

        editButton.addEventListener("click", () => {
            openEditProduct(product.id);
        });

        const deleteButton = document.createElement("button");

        deleteButton.type = "button";
        deleteButton.className = "action-btn delete-btn";
        deleteButton.textContent = "Delete";

        deleteButton.addEventListener("click", () => {
            deleteProduct(product.id);
        });

        wrapper.append(editButton, deleteButton);
        actionsCell.appendChild(wrapper);
        row.appendChild(actionsCell);

        tbody.appendChild(row);
    });
}

// ================= PRODUCT STATS =================

function updateProductStats() {
    if ($("totalProducts")) {
        $("totalProducts").textContent = products.length;
    }

    const lowStockCount = products.filter((product) => {
        const stock = Number(
            product.stockQuantity ?? 0
        );

        const minStock = Number(
            product.minStockLevel ?? DEFAULT_MIN_STOCK
        );

        return (
            product.isActive !== false &&
            stock <= minStock
        );
    }).length;

    if ($("lowStockCount")) {
        $("lowStockCount").textContent = lowStockCount;
    }
}

// ================= ADD PRODUCT MODAL =================

function openAddProduct() {
    $("productForm")?.reset();

    if ($("productId")) {
        $("productId").value = "";
    }

    if ($("modalTitle")) {
        $("modalTitle").textContent = "Add Product";
    }

    if ($("productCost")) {
        $("productCost").value = 0;
    }

    if ($("productPrice")) {
        $("productPrice").value = 0;
    }

    if ($("productStock")) {
        $("productStock").value = 0;
    }

    if ($("productMinStock")) {
        $("productMinStock").value = DEFAULT_MIN_STOCK;
    }

    if ($("productBarcode")) {
        $("productBarcode").value = "";
    }

    fillCategoryDropdown("");

    showMessage("formMessage", "");

    $("productModal")?.classList.add("show");
}

// ================= EDIT PRODUCT MODAL =================

function openEditProduct(productId) {
    const product = products.find(
        (item) => item.id === productId
    );

    if (!product) {
        alert("Product not found. Please refresh the page.");
        return;
    }

    $("productForm")?.reset();

    if ($("modalTitle")) {
        $("modalTitle").textContent = "Edit Product";
    }

    $("productId").value = product.id;
    $("productName").value = product.productName || "";

    if ($("productBarcode")) {
        $("productBarcode").value = product.barcode || "";
    }

    $("productCost").value = product.costPrice ?? 0;
    $("productPrice").value = product.sellingPrice ?? 0;
    $("productStock").value = product.stockQuantity ?? 0;

    $("productMinStock").value =
        product.minStockLevel ?? DEFAULT_MIN_STOCK;

    fillCategoryDropdown(product.categoryId || "");

    showMessage("formMessage", "");

    $("productModal")?.classList.add("show");
}

// ================= CLOSE PRODUCT MODAL =================

function closeProductModal() {
    $("productModal")?.classList.remove("show");
}

// ================= SAVE PRODUCT =================

$("productForm")?.addEventListener(
    "submit",
    async (event) => {
        event.preventDefault();

        if (!currentSellerId) {
            showMessage(
                "formMessage",
                "Please log in again."
            );
            return;
        }

        const productId = $("productId").value;
        const productName = $("productName").value.trim();
        const categoryId = $("productCategory").value;

        const barcode = (
            $("productBarcode")?.value || ""
        ).trim();

        const costPrice = Number($("productCost").value);
        const sellingPrice = Number($("productPrice").value);
        const stockQuantity = Number($("productStock").value);

        const minStockLevel = Number(
            $("productMinStock").value
        );

        const selectedCategory = categories.find(
            (category) => category.id === categoryId
        );

        if (!productName || !selectedCategory) {
            showMessage(
                "formMessage",
                "Enter a product name and select a valid category."
            );
            return;
        }

        if (
            ![
                costPrice,
                sellingPrice,
                stockQuantity,
                minStockLevel
            ].every(Number.isFinite) ||
            costPrice < 0 ||
            sellingPrice < 0 ||
            stockQuantity < 0 ||
            minStockLevel < 0 ||
            !Number.isInteger(stockQuantity) ||
            !Number.isInteger(minStockLevel)
        ) {
            showMessage(
                "formMessage",
                "Check your price and stock values."
            );
            return;
        }

        // Duplicate barcode check against shared inventory.
        if (barcode) {
            const duplicateBarcode = products.some(
                (product) =>
                    String(product.barcode || "").trim() === barcode &&
                    product.id !== productId
            );

            if (duplicateBarcode) {
                showMessage(
                    "formMessage",
                    "This barcode is already assigned to another product."
                );
                return;
            }
        }

        const saveButton = $("saveProductBtn");

        if (saveButton) {
            saveButton.disabled = true;
            saveButton.textContent = "Saving...";
        }

        try {
            const now = new Date().toISOString();

            const productData = {
                productName,
                barcode,
                categoryId,
                costPrice,
                sellingPrice,
                stockQuantity,
                minStockLevel,
                isActive: true,
                status: stockQuantity === 0
                    ? "out_of_stock"
                    : "available",
                updatedAt: now
            };

            if (productId) {
                const { data, error } = await supabase
                    .from("products")
                    .update(productData)
                    .eq("id", productId)
                    .select("id");

                if (error) throw error;

                if (!data?.length) {
                    throw new Error(
                        "Update denied or product not found. Check Supabase permissions."
                    );
                }
            } else {
                const { error } = await supabase
                    .from("products")
                    .insert({
                        id: crypto.randomUUID(),
                        ...productData,
                        sellerId: currentSellerId,
                        createdAt: now
                    });

                if (error) throw error;
            }

            closeProductModal();

            await loadProducts();

            showMessage(
                "inventoryMessage",
                "Product saved successfully."
            );
        }  catch (error) {
    console.error("SAVE PRODUCT ERROR DETAILS:", {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
        status: error.status
    });

    alert(
        `${error.message}\nCode: ${error.code || "N/A"}\nDetails: ${error.details || "N/A"}`
    );
} finally {
            if (saveButton) {
                saveButton.disabled = false;
                saveButton.textContent = "Save Product";
            }
        }
    }
);

// ================= DELETE PRODUCT =================

async function deleteProduct(productId) {
    const product = products.find(
        (item) => item.id === productId
    );

    if (!product) {
        alert("Product not found.");
        return;
    }

    const confirmed = confirm(
        `Delete "${product.productName || "this product"}"?`
    );

    if (!confirmed) return;

    try {
        const { data, error } = await supabase
            .from("products")
            .delete()
            .eq("id", productId)
            .select("id");

        if (error) throw error;

        if (!data?.length) {
            throw new Error(
                "Delete denied or product not found. Check Supabase permissions."
            );
        }

        await loadProducts();

        showMessage(
            "inventoryMessage",
            "Product deleted successfully."
        );
    } catch (error) {
        console.error("DELETE PRODUCT ERROR:", error);

        alert("Failed to delete product: " + error.message);
    }
}

// ================= CATEGORIES =================

async function loadCategories() {
    const { data, error } = await supabase
        .from("categories")
        .select("*")
        .eq("isActive", true)
        .order("categoryName", { ascending: true });

    if (error) {
        console.error("LOAD CATEGORIES ERROR:", error);

        const list = $("categoryList");

        if (list) {
            list.textContent =
                "Unable to load categories: " + error.message;
        }

        const select = $("productCategory");

        if (select) {
            select.replaceChildren(
                new Option("Failed to load categories", "")
            );
        }

        showMessage(
            "categoryMessage",
            "Failed to load categories: " + error.message
        );

        return;
    }

    categories = data || [];

    renderCategories();

    fillCategoryDropdown(
        $("productCategory")?.value || ""
    );

    applyProductFilters();
}

// ================= CATEGORY DROPDOWN =================

function fillCategoryDropdown(selectedValue = "") {
    const select = $("productCategory");

    if (!select) return;

    select.replaceChildren(
        new Option("Select category", "")
    );

    categories.forEach((category) => {
        const name = String(
            category.categoryName || ""
        ).trim();

        if (!name) return;

        select.add(new Option(name, category.id));
    });

    select.value = selectedValue;
}

// ================= RENDER CATEGORIES =================

function renderCategories() {
    const list = $("categoryList");

    if (!list) return;

    list.replaceChildren();

    if (!categories.length) {
        list.textContent =
            "No categories yet. Add your first category above.";
        return;
    }

    categories.forEach((category) => {
        const row = document.createElement("div");
        row.className = "category-row";

        const name = document.createElement("span");
        name.className = "category-name";
        name.textContent =
            category.categoryName || "Unnamed category";

        const actions = document.createElement("div");
        actions.className = "category-actions";

        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "action-btn edit-btn";
        edit.textContent = "Edit";

        edit.addEventListener("click", () => {
            editingCategoryId = category.id;

            $("categoryName").value =
                category.categoryName || "";

            $("saveCategoryBtn").textContent =
                "Update Category";

            $("cancelEditCategoryBtn").hidden = false;

            showMessage("categoryMessage", "");
        });

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "action-btn delete-btn";
        remove.textContent = "Delete";

        remove.addEventListener("click", () => {
            deleteCategory(category.id);
        });

        actions.append(edit, remove);
        row.append(name, actions);
        list.appendChild(row);
    });
}

// ================= SAVE CATEGORY =================

$("categoryForm")?.addEventListener(
    "submit",
    async (event) => {
        event.preventDefault();

        if (!currentSellerId) {
            showMessage(
                "categoryMessage",
                "Please log in again."
            );
            return;
        }

        const name = $("categoryName").value.trim();

        if (!name) {
            showMessage(
                "categoryMessage",
                "Enter a category name."
            );
            return;
        }

        const duplicate = categories.some((category) =>
            category.categoryName?.toLowerCase() ===
                name.toLowerCase() &&
            category.id !== editingCategoryId
        );

        if (duplicate) {
            showMessage(
                "categoryMessage",
                "This category already exists."
            );
            return;
        }

        const button = $("saveCategoryBtn");
        const categoryBeingEdited = editingCategoryId;

        if (button) {
            button.disabled = true;
            button.textContent = categoryBeingEdited
                ? "Updating..."
                : "Saving...";
        }

        try {
            const now = new Date().toISOString();

            if (categoryBeingEdited) {
                const { data, error } = await supabase
                    .from("categories")
                    .update({
                        categoryName: name,
                        updatedAt: now
                    })
                    .eq("id", categoryBeingEdited)
                    .select("id");

                if (error) throw error;

                if (!data?.length) {
                    throw new Error(
                        "Category update denied or category not found."
                    );
                }
            } else {
                const { error } = await supabase
                    .from("categories")
                    .insert({
                        id: crypto.randomUUID(),
                        categoryName: name,
                        isActive: true,
                        createdAt: now,
                        updatedAt: now
                    });

                if (error) throw error;
            }

            resetCategoryForm();

            await loadCategories();

            showMessage(
                "categoryMessage",
                "Category saved successfully."
            );
        } catch (error) {
            console.error("SAVE CATEGORY ERROR:", error);

            showMessage(
                "categoryMessage",
                "Failed to save category: " + error.message
            );
        } finally {
            if (button) {
                button.disabled = false;
                button.textContent = editingCategoryId
                    ? "Update Category"
                    : "Add Category";
            }
        }
    }
);

// ================= DELETE CATEGORY =================

async function deleteCategory(categoryId) {
    const category = categories.find(
        (item) => item.id === categoryId
    );

    if (!category) {
        alert("Category not found or inactive.");
        return;
    }

    try {
        const { data: usedProducts, error: checkError } =
            await supabase
                .from("products")
                .select("id")
                .eq("categoryId", categoryId)
                .limit(1);

        if (checkError) throw checkError;

        if (usedProducts?.length) {
            alert(
                "This category is used by a product. " +
                "Change the product's category first."
            );
            return;
        }

        const confirmed = confirm(
            `Delete category "${category.categoryName}"?`
        );

        if (!confirmed) return;

        const { data, error } = await supabase
            .from("categories")
            .delete()
            .eq("id", categoryId)
            .select("id");

        if (error) throw error;

        if (!data?.length) {
            throw new Error(
                "Category deletion denied or category not found."
            );
        }

        await loadCategories();

        showMessage(
            "categoryMessage",
            "Category deleted successfully."
        );
    } catch (error) {
        console.error("DELETE CATEGORY ERROR:", error);

        alert("Failed to delete category: " + error.message);
    }
}

// ================= RESET CATEGORY FORM =================

function resetCategoryForm() {
    editingCategoryId = null;

    $("categoryForm")?.reset();

    if ($("saveCategoryBtn")) {
        $("saveCategoryBtn").textContent = "Add Category";
    }

    if ($("cancelEditCategoryBtn")) {
        $("cancelEditCategoryBtn").hidden = true;
    }
}

// ================= OPEN CATEGORY MODAL =================

function openCategoryModal() {
    showMessage("categoryMessage", "");

    resetCategoryForm();

    $("categoryModal")?.classList.add("show");
}

// ================= EVENTS =================

// Add product
$("addProductBtn")?.addEventListener(
    "click",
    openAddProduct
);

// Close product modal
$("closeModalBtn")?.addEventListener(
    "click",
    closeProductModal
);

$("cancelModalBtn")?.addEventListener(
    "click",
    closeProductModal
);

// Search products
$("productSearch")?.addEventListener("input", () => {
    showAllProducts = false;
    applyProductFilters();
});

// Filter products
$("productFilter")?.addEventListener("change", () => {
    showAllProducts = false;
    applyProductFilters();
});

// View All / Show Less
$("viewAllBtn")?.addEventListener("click", () => {
    showAllProducts = !showAllProducts;
    applyProductFilters();
});

// Manage categories
$("manageCategoriesBtn")?.addEventListener(
    "click",
    openCategoryModal
);

// Close category modal
$("closeCategoryModal")?.addEventListener(
    "click",
    () => {
        $("categoryModal")?.classList.remove("show");
        resetCategoryForm();
    }
);

$("cancelEditCategoryBtn")?.addEventListener(
    "click",
    resetCategoryForm
);

// Close modal when clicking outside its card.
["productModal", "categoryModal"].forEach((id) => {
    $(id)?.addEventListener("click", (event) => {
        if (event.target === $(id)) {
            $(id).classList.remove("show");

            if (id === "categoryModal") {
                resetCategoryForm();
            }
        }
    });
});

// ================= HELPERS =================

function showMessage(id, message) {
    const element = $(id);

    if (element) {
        element.textContent = message;
    }
}

function capitalize(value) {
    if (!value) return "";

    return value.charAt(0).toUpperCase() +
        value.slice(1);
}

// ================= START =================

initializeInventory();