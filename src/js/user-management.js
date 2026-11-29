import { supabase } from "../supabaseClient.js";

console.log("UniTap User Management loaded");

// Elements
const currentDate = document.getElementById("currentDate");
const userTableBody = document.getElementById("userTableBody");
const userRoleFilter = document.getElementById("userRoleFilter");
const userSearch = document.getElementById("userSearch");
const userStatusFilter = document.getElementById("userStatusFilter");
const userModal = document.getElementById("userModal");
const userForm = document.getElementById("userForm");
const addUserBtn = document.getElementById("addUserBtn");

const users = [];
let activeNfcRegSession = null; // { userId, sessionId }

// Display current date
if (currentDate) {
    currentDate.textContent = new Date().toLocaleDateString("en-MY", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    });
}

// Convert Supabase row to a consistent format
function mapUser(data) {
    return {
        ...data,
        dbId: data.id,
        id: data.staffId || data.id || data.uid || "-",
        role: String(data.role || "student").toLowerCase(),
        status: String(data.status || "active").toLowerCase()
    };
}

// Load users from Supabase
async function loadUsers() {
    userTableBody.innerHTML =
        '<tr><td colspan="6">Loading users...</td></tr>';

    try {
        const { data, error } = await supabase
            .from("users")
            .select("id, uid, email, name, role, status, staffId, nfcUid")
            .order("name");

        if (error) throw error;

        users.length = 0;
        users.push(...(data || []).map(mapUser));

        renderUsers();
    } catch (error) {
        console.error("Error loading users:", error);

        userTableBody.innerHTML =
            '<tr><td colspan="6">Failed to load users. Check Supabase access and RLS policies.</td></tr>';
    }
}

// Update statistics
function updateStats() {
    document.getElementById("totalUsers").textContent =
        users.length;

    document.getElementById("activeUsers").textContent =
        users.filter(user => user.status === "active").length;

    document.getElementById("inactiveUsers").textContent =
        users.filter(user => user.status === "inactive").length;

    document.getElementById("studentUsers").textContent =
        users.filter(user => user.role === "student").length;

    document.getElementById("staffUsers").textContent =
        users.filter(user => user.role === "staff").length;

    document.getElementById("adminUsers").textContent =
        users.filter(user => user.role === "admin").length;
}

// Cancel active NFC registration session
async function cancelNfcRegistration(user, cancelBtn, registerBtn) {
    if (cancelBtn) {
        cancelBtn.disabled = true;
        cancelBtn.textContent = "Cancelling...";
    }
    if (registerBtn) {
        registerBtn.disabled = true;
    }

    try {
        const sessionId =
            activeNfcRegSession?.userId === user.dbId
                ? activeNfcRegSession.sessionId
                : null;

        const { data, error } = await supabase.functions.invoke(
            "nfc-registration",
            {
                body: {
                    action: "cancel",
                    userId: user.dbId,
                    sessionId,
                    deviceId: "access-terminal-01"
                }
            }
        );

        if (error) {
            let message = error.message;

            if (
                error.context &&
                typeof error.context.json === "function"
            ) {
                try {
                    const response = await error.context.json();
                    message = response.error || message;
                } catch {
                    // Kekalkan mesej ralat asal
                }
            }

            throw new Error(message);
        }

        if (!data?.success) {
            throw new Error(
                data?.error || "Could not cancel NFC registration."
            );
        }

        if (activeNfcRegSession?.userId === user.dbId) {
            activeNfcRegSession = null;
        }

        alert(data.message || `NFC registration session cancelled for ${user.name}.`);
        await loadUsers();
    } catch (error) {
        console.error("Cancel NFC registration error:", error);
        alert("Failed to cancel NFC registration: " + error.message);
    } finally {
        if (cancelBtn) {
            cancelBtn.disabled = false;
            cancelBtn.textContent = "Cancel Reg";
        }
        if (registerBtn) {
            registerBtn.disabled = false;
        }
    }
}

// RENDER USERS
function renderUsers() {
    const searchText = userSearch.value.trim().toLowerCase();
    const selectedStatus = userStatusFilter.value.toLowerCase();
    const selectedRole = userRoleFilter.value.toLowerCase();

    const filteredUsers = users.filter(user => {
        const values = [
            user.id,
            user.name,
            user.email,
            user.role
        ];

        const matchesSearch = values.some(value =>
            String(value || "").toLowerCase().includes(searchText)
        );

        const matchesStatus =
            selectedStatus === "all" ||
            user.status === selectedStatus;

        const matchesRole =
            selectedRole === "all" ||
            user.role === selectedRole;

        return matchesSearch && matchesStatus && matchesRole;
    });

    userTableBody.replaceChildren();

    if (filteredUsers.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 6;
        cell.textContent = "No users found.";

        row.appendChild(cell);
        userTableBody.appendChild(row);

        updateStats();
        return;
    }

    filteredUsers.forEach(user => {
        const row = document.createElement("tr");

        // =====================================
        // USER INFORMATION
        // =====================================

        const userCell = document.createElement("td");
        userCell.className = "user-info-cell";

        const userInfo = document.createElement("div");
        userInfo.className = "user-info";

        const userName = document.createElement("strong");
        userName.textContent = user.name || "Unnamed User";

        const userId = document.createElement("span");
        userId.className = "user-id";
        userId.textContent = user.id || "-";

        const userEmail = document.createElement("span");
        userEmail.className = "user-email";
        userEmail.textContent = user.email || "-";

        userInfo.append(userName, userId, userEmail);
        userCell.appendChild(userInfo);
        row.appendChild(userCell);

        // =====================================
        // ROLE
        // =====================================

        const roleCell = document.createElement("td");
        const roleBadge = document.createElement("span");

        roleBadge.className = `role-badge ${user.role}`;
        roleBadge.textContent =
            user.role.charAt(0).toUpperCase() + user.role.slice(1);

        roleCell.appendChild(roleBadge);
        row.appendChild(roleCell);

        // =====================================
        // ACCOUNT STATUS
        // =====================================

        const statusCell = document.createElement("td");
        const statusBadge = document.createElement("span");

        statusBadge.className = `status-badge ${user.status}`;
        statusBadge.textContent =
            user.status.charAt(0).toUpperCase() +
            user.status.slice(1);

        statusCell.appendChild(statusBadge);
        row.appendChild(statusCell);

        // =====================================
        // NFC CARD
        // =====================================

        const nfcCell = document.createElement("td");

        if (user.role === "student") {

            if (user.nfcUid && user.nfcUid.trim() !== "") {

                const badge = document.createElement("span");
                badge.className = "nfc-status-badge nfc-registered";
                badge.textContent = "Registered";

                const unregisterBtn = document.createElement("button");
                unregisterBtn.type = "button";
                unregisterBtn.className = "btn-nfc-unregister";
                unregisterBtn.textContent = "Unregister";

                unregisterBtn.addEventListener("click", async () => {
                    const confirmed = confirm(
                        `Unregister NFC card for ${user.name}?\n\nCard UID: ${user.nfcUid}`
                    );

                    if (!confirmed) return;

                    unregisterBtn.disabled = true;
                    unregisterBtn.textContent = "Unregistering...";

                    try {
                        const { data, error } = await supabase
                            .from("users")
                            .update({ nfcUid: null })
                            .eq("id", user.dbId)
                            .eq("nfcUid", user.nfcUid)
                            .select("id")
                            .maybeSingle();

                        if (error) throw error;

                        if (!data) {
                            throw new Error(
                                "NFC card was not unregistered. Please check the record or permissions."
                            );
                        }

                        alert("NFC card successfully unregistered.");
                        await loadUsers();

                    } catch (error) {
                        console.error("Unregister NFC error:", error);
                        alert("Failed to unregister NFC card: " + error.message);

                        unregisterBtn.disabled = false;
                        unregisterBtn.textContent = "Unregister";
                    }
                });

                nfcCell.append(badge, document.createElement("br"), unregisterBtn);

            } else {

                const badge = document.createElement("span");
                badge.className = "nfc-status-badge nfc-not-registered";
                badge.textContent = "Not Registered";

                const registerBtn = document.createElement("button");
                registerBtn.type = "button";
                registerBtn.className = "btn-nfc-register";
                registerBtn.textContent = "Register NFC";

                const cancelRegBtn = document.createElement("button");
                cancelRegBtn.type = "button";
                cancelRegBtn.className = "btn-secondary";
                cancelRegBtn.textContent = "Cancel Reg";
                cancelRegBtn.style.marginLeft = "6px";

                registerBtn.addEventListener("click", async () => {
                    registerBtn.disabled = true;
                    registerBtn.textContent = "Starting...";

                    try {
                        const { data, error } = await supabase.functions.invoke(
                            "nfc-registration",
                            {
                                body: {
                                    action: "start",
                                    userId: user.dbId,
                                    deviceId: "access-terminal-01"
                                }
                            }
                        );

                        if (error) {
                            let message = error.message;

                            if (
                                error.context &&
                                typeof error.context.json === "function"
                            ) {
                                try {
                                    const response = await error.context.json();
                                    message = response.error || message;
                                } catch {
                                    // Keep original error message
                                }
                            }

                            throw new Error(message);
                        }

                        if (!data?.success) {
                            throw new Error(
                                data?.error || "Could not start NFC registration."
                            );
                        }

                        activeNfcRegSession = {
                            userId: user.dbId,
                            sessionId: data.session?.id || data.sessionId || null
                        };

                        alert(
                            `Registration session created for ${user.name}.\n\n` +
                            "Next, the Access Terminal must detect this session before you tap the NFC card."
                        );

                        console.log("NFC registration session:", data);

                    } catch (error) {
                        console.error("NFC registration error:", error);
                        alert("Failed to start NFC registration: " + error.message);

                    } finally {
                        registerBtn.disabled = false;
                        registerBtn.textContent = "Register NFC";
                    }
                });

                cancelRegBtn.addEventListener("click", () =>
                    cancelNfcRegistration(user, cancelRegBtn, registerBtn)
                );

                nfcCell.append(badge, document.createElement("br"), registerBtn, cancelRegBtn);
            }

        } else {
            nfcCell.textContent = "Not Applicable";
        }

        row.appendChild(nfcCell);

        // =====================================
        // ACCESS CONTROL
        // =====================================

        const accessCell = document.createElement("td");

        const accessButton = document.createElement("button");
        accessButton.type = "button";
        accessButton.className = "btn-secondary";
        accessButton.textContent = "Manage Access";
        accessButton.dataset.manageAccess = String(user.dbId);

        accessCell.appendChild(accessButton);
        row.appendChild(accessCell);

        // =====================================
        // ACCOUNT ACTIONS
        // =====================================

        const actionCell = document.createElement("td");
        actionCell.style.display = "flex";
        actionCell.style.gap = "8px";

        const actionButton = document.createElement("button");
        actionButton.type = "button";
        actionButton.className = "btn-secondary";
        actionButton.textContent =
            user.status === "active" ? "Deactivate" : "Activate";
        actionButton.dataset.toggleUser = user.dbId;

        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.className = "btn-danger";
        deleteButton.textContent = "Delete";
        deleteButton.dataset.deleteUser = user.dbId;

        const editIdButton = document.createElement("button");
        editIdButton.type = "button";
        editIdButton.className = "btn-secondary";
        editIdButton.textContent = "Edit ID";
        editIdButton.dataset.editUserId = user.dbId;

        if (user.role === "admin") {
            actionButton.disabled = true;
            actionButton.title = "Admin status cannot be changed here";

            deleteButton.disabled = true;
            deleteButton.title = "Admin accounts cannot be deleted here";
        }

        actionCell.append(actionButton, editIdButton, deleteButton);
        row.appendChild(actionCell);

        userTableBody.appendChild(row);
    });

    updateStats();
}

// =========================================
// SEARCH & FILTER
// =========================================

userSearch.addEventListener("input", renderUsers);
userStatusFilter.addEventListener("change", renderUsers);
userRoleFilter.addEventListener("change", renderUsers);

// =========================================
// ADD USER MODAL & FORM
// =========================================

const userRole = document.getElementById("userRole");
const studentFields = document.getElementById("studentFields");
const sellerFields = document.getElementById("sellerFields");
const matrixIdInput = document.getElementById("userMatrixId");
const nfcUidInput = document.getElementById("userNfcUid");
const staffIdInput = document.getElementById("userStaffId");

function updateRoleFields() {
    const role = userRole.value;

    studentFields.hidden = role !== "student";
    sellerFields.hidden = role !== "staff";

    matrixIdInput.required = role === "student";
    staffIdInput.required = role === "staff";

    nfcUidInput.required = false;
}

userRole.addEventListener("change", updateRoleFields);

addUserBtn.addEventListener("click", () => {
    userForm.reset();
    updateRoleFields();
    userModal.classList.add("show");
    document.getElementById("userName").focus();
});

// Set initial field visibility
updateRoleFields();

// Close modal
userModal.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
        userModal.classList.remove("show");
    });
});

userModal.addEventListener("click", event => {
    if (event.target === userModal) {
        userModal.classList.remove("show");
    }
});

// Add user using Supabase Edge Function
userForm.addEventListener("submit", async event => {
    event.preventDefault();

    const name = document.getElementById("userName").value.trim();
    const email = document.getElementById("userEmail").value.trim().toLowerCase();
    const password = document.getElementById("userPassword").value;
    const role = userRole.value.toLowerCase();
    const matrixId = matrixIdInput.value.trim();
    const nfcUid = nfcUidInput.value.trim().replace(/\s+/g, "").toUpperCase();
    const staffId = staffIdInput.value.trim();

    const message = document.getElementById("userFormMessage");
    const submitButton = document.getElementById("saveUserBtn");

    message.textContent = "";

    if (!name || !email || !password) {
        message.textContent = "Please complete all required fields.";
        return;
    }

    if (password.length < 8) {
        message.textContent = "Password must contain at least 8 characters.";
        return;
    }

    if (!["student", "staff", "admin"].includes(role)) {
        message.textContent = "Invalid user role.";
        return;
    }

    if (role === "student" && !matrixId) {
        message.textContent = "Please enter the student's Matrix ID.";
        return;
    }

    if (role === "staff" && !staffId) {
        message.textContent = "Please enter the Seller / Staff ID.";
        return;
    }

    const duplicateEmail = users.some(user =>
        String(user.email || "").toLowerCase() === email
    );

    if (duplicateEmail) {
        message.textContent = "This email already exists.";
        return;
    }

    if (role === "staff") {
        const duplicateStaffId = users.some(user =>
            String(user.staffId || "").toLowerCase() === staffId.toLowerCase()
        );

        if (duplicateStaffId) {
            message.textContent = "This Staff ID already exists.";
            return;
        }
    }

    submitButton.disabled = true;
    submitButton.textContent = "Creating...";

    try {
        const { data, error } = await supabase.functions.invoke(
            "swift-responder",
            {
                body: {
                    name,
                    email,
                    password,
                    role,
                    status: document.getElementById("userStatus").value,
                    matrixId: role === "student" ? matrixId : undefined,
                    nfcUid: role === "student" && nfcUid ? nfcUid : undefined,
                    staffId: role === "staff" ? staffId : undefined
                }
            }
        );

        if (error) {
            let errorMessage = error.message;

            if (error.context && typeof error.context.json === "function") {
                try {
                    const response = await error.context.json();
                    errorMessage = response.error || errorMessage;
                } catch {
                    // Keep original error message.
                }
            }

            throw new Error(errorMessage);
        }

        if (!data?.success) {
            throw new Error(data?.error || "Unable to create user.");
        }

        userForm.reset();
        updateRoleFields();
        userModal.classList.remove("show");

        await loadUsers();

        alert(
            nfcUid && role === "student"
                ? "Student created. Please verify that the NFC card was registered successfully."
                : "User account created successfully."
        );
    } catch (error) {
        console.error("Error creating user:", error);
        message.textContent = error.message || "Failed to create user.";
    } finally {
        submitButton.disabled = false;
        submitButton.textContent = "Add User";
    }
});

// =========================================
// ACTIVATE / DEACTIVATE USER
// =========================================

userTableBody.addEventListener("click", async event => {
    const button = event.target.closest("[data-toggle-user]");

    if (!button || button.disabled) return;

    const user = users.find(
        item => String(item.dbId) === button.dataset.toggleUser
    );

    if (!user || user.role === "admin") return;

    const newStatus =
        user.status === "active" ? "inactive" : "active";

    button.disabled = true;

    try {
        const { error } = await supabase
            .from("users")
            .update({ status: newStatus })
            .eq("id", user.dbId);

        if (error) throw error;

        user.status = newStatus;
        renderUsers();
    } catch (error) {
        console.error("Error updating status:", error);

        alert(
            "Failed to update status. Check your Supabase UPDATE policy."
        );

        button.disabled = false;
    }
});

// =========================================
// DELETE USER
// =========================================

userTableBody.addEventListener("click", async event => {
    const button = event.target.closest("[data-delete-user]");
    if (!button || button.disabled) return;

    const user = users.find(
        item => String(item.dbId) === button.dataset.deleteUser
    );

    if (!user || user.role === "admin") return;

    const confirmed = confirm(
        `Are you sure you want to permanently delete ${user.name} (${user.email})?\n\nThis action cannot be undone.`
    );

    if (!confirmed) return;

    button.disabled = true;
    button.textContent = "Deleting...";

    try {
        const { data, error } = await supabase.functions.invoke("delete-user", {
            body: {
                userId: user.dbId
            }
        });

        if (error) {
            let errorMessage = error.message;

            if (error.context && typeof error.context.json === "function") {
                try {
                    const response = await error.context.json();
                    errorMessage = response.error || errorMessage;
                } catch {
                    // Keep original error message.
                }
            }

            throw new Error(errorMessage);
        }

        if (!data?.success) {
            throw new Error(data?.error || "Failed to delete user.");
        }

        const index = users.findIndex(item => item.dbId === user.dbId);
        if (index !== -1) users.splice(index, 1);

        renderUsers();
        alert("User permanently deleted.");
    } catch (error) {
        console.error("Error deleting user:", error);
        alert("Failed to delete user: " + error.message);
        button.disabled = false;
        button.textContent = "Delete";
    }
});

userTableBody.addEventListener("click", async event => {
    const button = event.target.closest("[data-edit-user-id]");
    if (!button || button.disabled) return;

    const user = users.find(item => String(item.dbId) === button.dataset.editUserId);
    if (!user) return;

    const oldId = user.dbId;
    const input = prompt(
        `Edit User ID for ${user.name || user.email}\nCurrent ID: ${oldId}\n\nNote: auth_id / uid will not be changed.`,
        oldId
    );

    if (input === null) return;

    const newId = input.trim();
    if (!newId) {
        alert("User ID cannot be empty.");
        return;
    }

    if (newId === oldId) return;

    const duplicateId = users.some(
        item => item.dbId !== oldId && String(item.dbId).toLowerCase() === newId.toLowerCase()
    );
    if (duplicateId) {
        alert(`ID "${newId}" is already in use by another user.`);
        return;
    }

    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = "Saving...";

    try {
        const { error } = await supabase
            .from("users")
            .update({ id: newId })
            .eq("id", oldId);

        if (error) throw error;

        await loadUsers();
        alert(`User ID updated from "${oldId}" to "${newId}".`);
    } catch (error) {
        console.error("Error updating User ID:", error);
        alert(
            "Failed to update User ID: " +
            (error.message || "Check ON UPDATE CASCADE constraints and RLS UPDATE policy.")
        );
    } finally {
        button.disabled = false;
        button.textContent = originalText;
    }
});

/* =========================================
   ACCESS CONTROL MANAGEMENT
   ========================================= */

const accessModal = document.getElementById("accessControlModal");
const accessUserId = document.getElementById("accessUserId");
const accessUserName = document.getElementById("accessUserName");

const fingerprintTerminal = document.getElementById("fingerprintTerminal");
const fingerprintIdInput = document.getElementById("fingerprintId");
const fingerprintMappingStatus =
    document.getElementById("fingerprintMappingStatus");
const saveFingerprintMapping =
    document.getElementById("saveFingerprintMapping");

const permissionTerminal = document.getElementById("permissionTerminal");
const accessPermission = document.getElementById("accessPermission");
const permissionStatus = document.getElementById("permissionStatus");
const saveAccessPermission =
    document.getElementById("saveAccessPermission");

// Fingerprint enrollment approval
const enrollmentExpiry =
    document.getElementById("enrollmentExpiry");

const enrollmentApprovalStatus =
    document.getElementById("enrollmentApprovalStatus");

const approveFingerprintEnrollment =
    document.getElementById("approveFingerprintEnrollment");

const cancelFingerprintEnrollmentBtn = document.createElement("button");
cancelFingerprintEnrollmentBtn.type = "button";
cancelFingerprintEnrollmentBtn.className = "btn-secondary";
cancelFingerprintEnrollmentBtn.textContent = "Cancel Enrollment";
cancelFingerprintEnrollmentBtn.style.marginLeft = "8px";
approveFingerprintEnrollment?.insertAdjacentElement("afterend", cancelFingerprintEnrollmentBtn);

const unregisterFingerprintBtn = document.createElement("button");
unregisterFingerprintBtn.type = "button";
unregisterFingerprintBtn.className = "btn-danger";
unregisterFingerprintBtn.textContent = "Unregister Fingerprint";
unregisterFingerprintBtn.style.marginTop = "8px";
fingerprintMappingStatus?.insertAdjacentElement("afterend", unregisterFingerprintBtn);

let accessTerminals = [];

// Load registered access terminals from Supabase.
async function loadAccessTerminals() {
    const { data, error } = await supabase
        .from("terminals")
        .select("id, purpose, status")
        .eq("purpose", "access")
        .eq("status", "active")
        .order("id");

    if (error) {
        console.error("Failed to load access terminals:", error);
        throw error;
    }

    accessTerminals = data || [];

    [fingerprintTerminal, permissionTerminal].forEach(select => {
        select.replaceChildren();

        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = accessTerminals.length
            ? "Select an access terminal"
            : "No active access terminals found";
        select.appendChild(placeholder);

        accessTerminals.forEach(terminal => {
            const option = document.createElement("option");
            option.value = String(terminal.id);
            option.textContent = String(terminal.id);
            select.appendChild(option);
        });

        select.disabled = accessTerminals.length === 0;
    });
}

// Verify that a selected terminal came from our access-terminal list.
function isValidAccessTerminal(terminalId) {
    return accessTerminals.some(
        terminal => String(terminal.id) === String(terminalId)
    );
}

// Load the existing mapping for this user and terminal.
async function loadFingerprintMapping() {
    const userId = accessUserId.value;
    const terminalId = fingerprintTerminal.value;

    fingerprintIdInput.value = "";
    fingerprintMappingStatus.textContent = "";

    if (!userId || !terminalId) {
        fingerprintMappingStatus.textContent =
            "Select an access terminal to view its mapping.";
        return;
    }

    try {
        const { data, error } = await supabase
            .from("terminal_fingerprint_mappings")
            .select("fingerprint_id, status")
            .eq("user_id", userId)
            .eq("terminal_id", terminalId)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            fingerprintMappingStatus.textContent =
                "No fingerprint mapping exists for this terminal.";
            return;
        }

        fingerprintIdInput.value = data.fingerprint_id ?? "";

        fingerprintMappingStatus.textContent =
            `Mapping status: ${data.status}. ` +
            (String(data.status).toLowerCase() === "active"
                ? "This status alone does not prove sensor enrollment."
                : "This mapping is not marked active.");
    } catch (error) {
        console.error("Failed to load fingerprint mapping:", error);
        fingerprintMappingStatus.textContent =
            "Could not load the mapping. Check your Supabase policies.";
    }
}

// Load the saved permission for this user and terminal.
async function loadAccessPermission() {
    const userId = accessUserId.value;
    const terminalId = permissionTerminal.value;

    permissionStatus.textContent = "";

    if (!userId || !terminalId) return;

    try {
        const { data, error } = await supabase
            .from("terminal_access_permissions")
            .select("is_allowed")
            .eq("user_id", userId)
            .eq("terminal_id", terminalId)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) throw error;

        accessPermission.value =
            data?.is_allowed === true ? "allowed" : "denied";

        permissionStatus.textContent = data
            ? "Existing permission loaded."
            : "No permission record exists. Access is denied by default.";
    } catch (error) {
        console.error("Failed to load access permission:", error);
        permissionStatus.textContent =
            "Could not load permission. Check your Supabase policies.";
    }
}

// Approve one-time fingerprint enrollment
approveFingerprintEnrollment.addEventListener("click", async () => {
    const userId = accessUserId.value;
    const terminalId = fingerprintTerminal.value;
    const validityMinutes = Number(enrollmentExpiry.value);

    if (!userId || !isValidAccessTerminal(terminalId)) {
        enrollmentApprovalStatus.textContent =
            "Please select a valid access terminal.";
        return;
    }

    approveFingerprintEnrollment.disabled = true;
    enrollmentApprovalStatus.textContent = "Submitting approval...";

    try {
        const { data, error } = await supabase.functions.invoke(
            "terminal-fingerprint-enroll-approve",
            {
                body: {
                    userId,
                    terminalId,
                    validityMinutes
                }
            }
        );

        if (error) throw error;

        if (!data?.success) {
            throw new Error(
                data?.error || "Unable to approve enrollment."
            );
        }

        enrollmentApprovalStatus.textContent =
            "Fingerprint enrollment approved. " +
            `Valid for ${validityMinutes} minutes.`;

    } catch (error) {
        console.error("Enrollment approval error:", error);

        let serverMessage = error.message;

        if (error.context && typeof error.context.json === "function") {
            try {
                const response = await error.context.json();
                serverMessage =
                    response.error ||
                    response.message ||
                    serverMessage;
            } catch (parseError) {
                console.error("Could not read server response:", parseError);
            }
        }

        enrollmentApprovalStatus.textContent =
            serverMessage || "Failed to approve enrollment.";
    } finally {
        approveFingerprintEnrollment.disabled = false;
    }
});

// Cancel pending fingerprint enrollment approval
cancelFingerprintEnrollmentBtn.addEventListener("click", async () => {
    const userId = accessUserId.value;
    const terminalId = fingerprintTerminal.value;

    if (!userId || !isValidAccessTerminal(terminalId)) {
        enrollmentApprovalStatus.textContent =
            "Please select a valid access terminal.";
        return;
    }

    const confirmed = confirm(
        "Cancel pending fingerprint enrollment approval for this user?"
    );
    if (!confirmed) return;

    cancelFingerprintEnrollmentBtn.disabled = true;
    enrollmentApprovalStatus.textContent = "Cancelling enrollment...";

    try {
        const { data: fnData, error: fnError } = await supabase.functions.invoke(
            "terminal-fingerprint-enroll-cancel",
            { body: { userId, terminalId } }
        );

        if (fnError || fnData?.success === false) {
            const { error: dbError } = await supabase
                .from("terminal_fingerprint_enrollment_requests")
                .update({ status: "cancelled" })
                .eq("user_id", userId)
                .eq("terminal_id", terminalId)
                .eq("status", "approved");

            if (dbError) throw (fnError || dbError);
        }

        enrollmentApprovalStatus.textContent =
            fnData?.message || "Fingerprint enrollment cancelled.";
    } catch (error) {
        console.error("Cancel fingerprint enrollment error:", error);
        enrollmentApprovalStatus.textContent =
            error.message || "Failed to cancel fingerprint enrollment.";
    } finally {
        cancelFingerprintEnrollmentBtn.disabled = false;
    }
});

// Unregister / deactivate fingerprint mapping
unregisterFingerprintBtn.addEventListener("click", async () => {
    const userId = accessUserId.value;
    const terminalId = fingerprintTerminal.value;

    if (!userId || !isValidAccessTerminal(terminalId)) {
        fingerprintMappingStatus.textContent =
            "Please select a valid access terminal.";
        return;
    }

    const confirmed = confirm(
        `Unregister fingerprint mapping for this user on ${terminalId}?\n\nNote: Delete template on AS608 sensor if needed.`
    );
    if (!confirmed) return;

    unregisterFingerprintBtn.disabled = true;
    fingerprintMappingStatus.textContent = "Unregistering fingerprint...";

    try {
        const { data, error } = await supabase
            .from("terminal_fingerprint_mappings")
            .update({ status: "inactive", fingerprint_id: null })
            .eq("user_id", userId)
            .eq("terminal_id", terminalId)
            .select("id");

        if (error) throw error;

        if (!data || data.length === 0) {
            fingerprintMappingStatus.textContent =
                "No fingerprint mapping found to unregister.";
        } else {
            fingerprintIdInput.value = "";
            fingerprintMappingStatus.textContent =
                "Fingerprint mapping unregistered.";
        }
    } catch (error) {
        console.error("Unregister fingerprint error:", error);
        fingerprintMappingStatus.textContent =
            error.message || "Failed to unregister fingerprint.";
    } finally {
        unregisterFingerprintBtn.disabled = false;
    }
});

// Open the modal from the user table.
userTableBody.addEventListener("click", async event => {
    const button = event.target.closest("[data-manage-access]");
    if (!button) return;

    const user = users.find(
        item => String(item.dbId) === button.dataset.manageAccess
    );

    if (!user) return;

    accessUserId.value = String(user.dbId);
    accessUserName.value =
        `${user.name || "Unnamed user"} (${user.id})`;

    fingerprintIdInput.value = "";
    fingerprintMappingStatus.textContent = "Loading mapping...";
    permissionStatus.textContent = "Loading permission...";

    accessModal.classList.add("show");

    try {
        await loadAccessTerminals();

        await Promise.all([
            loadFingerprintMapping(),
            loadAccessPermission()
        ]);
    } catch (error) {
        console.error("Access-control initialization failed:", error);
        fingerprintMappingStatus.textContent =
            "Unable to load access terminals. Try again after checking Supabase.";
    }
});

// Refresh the displayed records when the terminal changes.
fingerprintTerminal.addEventListener("change", loadFingerprintMapping);
permissionTerminal.addEventListener("change", loadAccessPermission);

// Close modal.
accessModal.querySelectorAll("[data-access-close]").forEach(button => {
    button.addEventListener("click", () => {
        accessModal.classList.remove("show");
    });
});

accessModal.addEventListener("click", event => {
    if (event.target === accessModal) {
        accessModal.classList.remove("show");
    }
});

loadUsers();