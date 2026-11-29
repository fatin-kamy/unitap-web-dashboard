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
const fingerprintMappingsByUser = new Map();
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
        id: data.staffId || data.uid || data.id || "-",
        role: String(data.role || "student").toLowerCase(),
        status: String(data.status || "active").toLowerCase()
    };
}

// Load users + active fingerprint mappings from Supabase
async function loadUsers() {
    if (!userTableBody) return;

    userTableBody.innerHTML =
        '<tr><td colspan="6">Loading users...</td></tr>';

    try {
        const [
            { data: usersData, error: usersError },
            { data: mappingsData, error: mappingsError }
        ] = await Promise.all([
            supabase
                .from("users")
                .select("id, uid, email, name, role, status, staffId, nfcUid")
                .order("name"),
            supabase
                .from("terminal_fingerprint_mappings")
                .select("user_id, terminal_id, fingerprint_id, status")
                .eq("status", "active")
        ]);

        if (usersError) throw usersError;
        if (mappingsError) throw mappingsError;

        fingerprintMappingsByUser.clear();
        (mappingsData || []).forEach(mapping => {
            if (mapping.user_id && mapping.fingerprint_id != null) {
                fingerprintMappingsByUser.set(String(mapping.user_id), mapping);
            }
        });

        users.length = 0;
        users.push(...(usersData || []).map(mapUser));

        renderUsers();
    } catch (error) {
        console.error("Error loading users:", error);

        userTableBody.innerHTML =
            '<tr><td colspan="6">Failed to load users. Check Supabase access and RLS policies.</td></tr>';
    }
}

// Update statistics
function updateStats() {
    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    };

    setText("totalUsers", users.length);
    setText("activeUsers", users.filter(user => user.status === "active").length);
    setText("inactiveUsers", users.filter(user => user.status === "inactive").length);
    setText("studentUsers", users.filter(user => user.role === "student").length);
    setText("staffUsers", users.filter(user => user.role === "staff").length);
    setText("adminUsers", users.filter(user => user.role === "admin").length);
}

// Extract Edge Function error message cleanly
async function extractFunctionError(error, fallbackMessage) {
    let message = error?.message || fallbackMessage;

    if (error?.context && typeof error.context.json === "function") {
        try {
            const response = await error.context.json();
            message = response.error || response.message || message;
        } catch {
            // Keep original error message
        }
    }

    return message;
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
            throw new Error(
                await extractFunctionError(error, "Could not cancel NFC registration.")
            );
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
    if (!userTableBody) return;

    const searchText = (userSearch?.value || "").trim().toLowerCase();
    const selectedStatus = (userStatusFilter?.value || "all").toLowerCase();
    const selectedRole = (userRoleFilter?.value || "all").toLowerCase();

    const filteredUsers = users.filter(user => {
        const values = [
            user.id,
            user.nfcUid,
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
        // USER INFORMATION (MATRIC/ID + NFC UID)
        // =====================================

        const userCell = document.createElement("td");
        userCell.className = "user-info-cell";

        const userInfo = document.createElement("div");
        userInfo.className = "user-info";

        const userName = document.createElement("strong");
        userName.textContent = user.name || "Unnamed User";

        const userId = document.createElement("span");
        userId.className = "user-id";
        userId.textContent = user.nfcUid
            ? `${user.id || "-"} · NFC: ${user.nfcUid}`
            : (user.id || "-");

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
        // NFC CARD + ENROLLED FINGERPRINT ID
        // =====================================

        const nfcCell = document.createElement("td");

        if (user.role === "student") {
            const fpMapping = fingerprintMappingsByUser.get(String(user.dbId));

            if (user.nfcUid && user.nfcUid.trim() !== "") {
                const badge = document.createElement("span");
                badge.className = "nfc-status-badge nfc-registered";
                badge.textContent = fpMapping
                    ? `Registered · FP #${fpMapping.fingerprint_id}`
                    : "Registered";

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
                badge.textContent = fpMapping
                    ? `Not Registered · FP #${fpMapping.fingerprint_id}`
                    : "Not Registered";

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
                            throw new Error(
                                await extractFunctionError(error, "Could not start NFC registration.")
                            );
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
            const fpMapping = fingerprintMappingsByUser.get(String(user.dbId));
            nfcCell.textContent = fpMapping
                ? `Not Applicable · FP #${fpMapping.fingerprint_id}`
                : "Not Applicable";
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

userSearch?.addEventListener("input", renderUsers);
userStatusFilter?.addEventListener("change", renderUsers);
userRoleFilter?.addEventListener("change", renderUsers);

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
    if (!userRole) return;
    const role = userRole.value;

    if (studentFields) studentFields.hidden = role !== "student";
    if (sellerFields) sellerFields.hidden = role !== "staff";

    if (matrixIdInput) matrixIdInput.required = role === "student";
    if (staffIdInput) staffIdInput.required = role === "staff";
    if (nfcUidInput) nfcUidInput.required = false;
}

userRole?.addEventListener("change", updateRoleFields);

addUserBtn?.addEventListener("click", () => {
    userForm?.reset();
    updateRoleFields();
    userModal?.classList.add("show");
    document.getElementById("userName")?.focus();
});

updateRoleFields();

userModal?.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
        userModal.classList.remove("show");
    });
});

userModal?.addEventListener("click", event => {
    if (event.target === userModal) {
        userModal.classList.remove("show");
    }
});

userForm?.addEventListener("submit", async event => {
    event.preventDefault();

    const name = document.getElementById("userName")?.value.trim() || "";
    const email = (document.getElementById("userEmail")?.value || "").trim().toLowerCase();
    const password = document.getElementById("userPassword")?.value || "";
    const role = (userRole?.value || "").toLowerCase();
    const matrixId = matrixIdInput?.value.trim() || "";
    const nfcUid = (nfcUidInput?.value || "").trim().replace(/\s+/g, "").toUpperCase();
    const staffId = staffIdInput?.value.trim() || "";

    const message = document.getElementById("userFormMessage");
    const submitButton = document.getElementById("saveUserBtn");

    if (message) message.textContent = "";

    if (!name || !email || !password) {
        if (message) message.textContent = "Please complete all required fields.";
        return;
    }

    if (password.length < 8) {
        if (message) message.textContent = "Password must contain at least 8 characters.";
        return;
    }

    if (!["student", "staff", "admin"].includes(role)) {
        if (message) message.textContent = "Invalid user role.";
        return;
    }

    if (role === "student" && !matrixId) {
        if (message) message.textContent = "Please enter the student's Matrix ID.";
        return;
    }

    if (role === "staff" && !staffId) {
        if (message) message.textContent = "Please enter the Seller / Staff ID.";
        return;
    }

    if (users.some(user => String(user.email || "").toLowerCase() === email)) {
        if (message) message.textContent = "This email already exists.";
        return;
    }

    if (
        role === "staff" &&
        users.some(user => String(user.staffId || "").toLowerCase() === staffId.toLowerCase())
    ) {
        if (message) message.textContent = "This Staff ID already exists.";
        return;
    }

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Creating...";
    }

    try {
        const { data, error } = await supabase.functions.invoke(
            "swift-responder",
            {
                body: {
                    name,
                    email,
                    password,
                    role,
                    status: document.getElementById("userStatus")?.value || "active",
                    matrixId: role === "student" ? matrixId : undefined,
                    nfcUid: role === "student" && nfcUid ? nfcUid : undefined,
                    staffId: role === "staff" ? staffId : undefined
                }
            }
        );

        if (error) {
            throw new Error(
                await extractFunctionError(error, "Unable to create user.")
            );
        }

        if (!data?.success) {
            throw new Error(data?.error || "Unable to create user.");
        }

        userForm.reset();
        updateRoleFields();
        userModal?.classList.remove("show");

        await loadUsers();

        alert(
            nfcUid && role === "student"
                ? "Student created. Please verify that the NFC card was registered successfully."
                : "User account created successfully."
        );
    } catch (error) {
        console.error("Error creating user:", error);
        if (message) message.textContent = error.message || "Failed to create user.";
    } finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = "Add User";
        }
    }
});

// =========================================
// ACTIVATE / DEACTIVATE, DELETE & EDIT ID
// =========================================

userTableBody?.addEventListener("click", async event => {
    const toggleBtn = event.target.closest("[data-toggle-user]");
    if (toggleBtn && !toggleBtn.disabled) {
        const user = users.find(item => String(item.dbId) === toggleBtn.dataset.toggleUser);
        if (!user || user.role === "admin") return;

        const newStatus = user.status === "active" ? "inactive" : "active";
        toggleBtn.disabled = true;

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
            alert("Failed to update status. Check your Supabase UPDATE policy.");
            toggleBtn.disabled = false;
        }
        return;
    }

    const deleteBtn = event.target.closest("[data-delete-user]");
    if (deleteBtn && !deleteBtn.disabled) {
        const user = users.find(item => String(item.dbId) === deleteBtn.dataset.deleteUser);
        if (!user || user.role === "admin") return;

        const confirmed = confirm(
            `Are you sure you want to permanently delete ${user.name} (${user.email})?\n\nThis action cannot be undone.`
        );
        if (!confirmed) return;

        deleteBtn.disabled = true;
        deleteBtn.textContent = "Deleting...";

        try {
            const { data, error } = await supabase.functions.invoke("delete-user", {
                body: { userId: user.dbId }
            });

            if (error) {
                throw new Error(await extractFunctionError(error, "Failed to delete user."));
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
            deleteBtn.disabled = false;
            deleteBtn.textContent = "Delete";
        }
        return;
    }

    const editBtn = event.target.closest("[data-edit-user-id]");
    if (editBtn && !editBtn.disabled) {
        const user = users.find(item => String(item.dbId) === editBtn.dataset.editUserId);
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

        editBtn.disabled = true;
        const originalText = editBtn.textContent;
        editBtn.textContent = "Saving...";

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
            editBtn.disabled = false;
            editBtn.textContent = originalText;
        }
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

const enrollmentApprovalStatus =
    document.getElementById("enrollmentApprovalStatus");

const unregisterFingerprintBtn = document.createElement("button");
unregisterFingerprintBtn.type = "button";
unregisterFingerprintBtn.className = "btn-danger";
unregisterFingerprintBtn.textContent = "Unregister Fingerprint";
unregisterFingerprintBtn.style.marginTop = "8px";
fingerprintMappingStatus?.insertAdjacentElement("afterend", unregisterFingerprintBtn);

let accessTerminals = [];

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
        if (!select) return;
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

function isValidAccessTerminal(terminalId) {
    return accessTerminals.some(
        terminal => String(terminal.id) === String(terminalId)
    );
}

async function loadFingerprintMapping() {
    const userId = accessUserId?.value;
    const terminalId = fingerprintTerminal?.value;

    if (fingerprintIdInput) fingerprintIdInput.value = "";
    if (fingerprintMappingStatus) fingerprintMappingStatus.textContent = "";

    if (!userId || !terminalId) {
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent =
                "Select an access terminal to view its mapping.";
        }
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
            if (fingerprintMappingStatus) {
                fingerprintMappingStatus.textContent =
                    "No fingerprint mapping exists yet. Students auto-enroll when tapping a registered NFC card.";
            }
            return;
        }

        if (fingerprintIdInput) {
            fingerprintIdInput.value = data.fingerprint_id ?? "";
        }

        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent =
                `Mapping status: ${data.status}` +
                (data.fingerprint_id ? ` (Sensor ID #${data.fingerprint_id}).` : ".");
        }
    } catch (error) {
        console.error("Failed to load fingerprint mapping:", error);
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent =
                "Could not load the mapping. Check your Supabase policies.";
        }
    }
}

async function loadAccessPermission() {
    const userId = accessUserId?.value;
    const terminalId = permissionTerminal?.value;

    if (permissionStatus) permissionStatus.textContent = "";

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

        if (accessPermission) {
            accessPermission.value =
                data?.is_allowed === true ? "allowed" : "denied";
        }

        if (permissionStatus) {
            permissionStatus.textContent = data
                ? "Existing permission loaded."
                : "No permission record exists. Access is denied by default.";
        }
    } catch (error) {
        console.error("Failed to load access permission:", error);
        if (permissionStatus) {
            permissionStatus.textContent =
                "Could not load permission. Check your Supabase policies.";
        }
    }
}

saveFingerprintMapping?.addEventListener("click", async () => {
    const userId = accessUserId?.value;
    const terminalId = fingerprintTerminal?.value;
    const fpId = Number(fingerprintIdInput?.value);

    if (!userId || !terminalId || !isValidAccessTerminal(terminalId)) {
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent = "Please select a valid access terminal.";
        }
        return;
    }

    if (!Number.isInteger(fpId) || fpId < 1 || fpId > 127) {
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent = "Enter a valid Fingerprint ID (1-127).";
        }
        return;
    }

    saveFingerprintMapping.disabled = true;

    try {
        const { error } = await supabase
            .from("terminal_fingerprint_mappings")
            .upsert(
                {
                    user_id: userId,
                    terminal_id: terminalId,
                    fingerprint_id: fpId,
                    status: "active",
                    updated_at: new Date().toISOString()
                },
                { onConflict: "terminal_id,fingerprint_id" }
            );

        if (error) throw error;

        await loadFingerprintMapping();
        await loadUsers();
    } catch (error) {
        console.error("Failed to save fingerprint mapping:", error);
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent = "Failed to save mapping: " + error.message;
        }
    } finally {
        saveFingerprintMapping.disabled = false;
    }
});

unregisterFingerprintBtn.addEventListener("click", async () => {
    const userId = accessUserId?.value;
    const terminalId = fingerprintTerminal?.value;

    if (!userId || !terminalId) return;
    if (!confirm("Unregister fingerprint mapping for this user on this terminal?")) return;

    unregisterFingerprintBtn.disabled = true;

    try {
        const { error } = await supabase
            .from("terminal_fingerprint_mappings")
            .update({ status: "inactive", updated_at: new Date().toISOString() })
            .eq("user_id", userId)
            .eq("terminal_id", terminalId)
            .eq("status", "active");

        if (error) throw error;

        await loadFingerprintMapping();
        await loadUsers();
    } catch (error) {
        console.error("Failed to unregister fingerprint:", error);
        alert("Failed to unregister fingerprint: " + error.message);
    } finally {
        unregisterFingerprintBtn.disabled = false;
    }
});

saveAccessPermission?.addEventListener("click", async () => {
    const userId = accessUserId?.value;
    const terminalId = permissionTerminal?.value;
    const allowed = accessPermission?.value === "allowed";

    if (!userId || !terminalId || !isValidAccessTerminal(terminalId)) {
        if (permissionStatus) {
            permissionStatus.textContent = "Please select a valid access terminal.";
        }
        return;
    }

    if (saveAccessPermission) saveAccessPermission.disabled = true;

    try {
        const { error } = await supabase
            .from("terminal_access_permissions")
            .upsert(
                {
                    user_id: userId,
                    terminal_id: terminalId,
                    is_allowed: allowed,
                    updated_at: new Date().toISOString()
                },
                { onConflict: "user_id,terminal_id" }
            );

        if (error) throw error;

        if (permissionStatus) {
            permissionStatus.textContent = `Permission saved (${allowed ? "Allowed" : "Denied"}).`;
        }
    } catch (error) {
        console.error("Failed to save access permission:", error);
        if (permissionStatus) {
            permissionStatus.textContent = "Failed to save permission: " + error.message;
        }
    } finally {
        if (saveAccessPermission) saveAccessPermission.disabled = false;
    }
});

fingerprintTerminal?.addEventListener("change", loadFingerprintMapping);
permissionTerminal?.addEventListener("change", loadAccessPermission);

userTableBody?.addEventListener("click", async event => {
    const button = event.target.closest("[data-manage-access]");
    if (!button) return;

    const user = users.find(item => String(item.dbId) === button.dataset.manageAccess);
    if (!user) return;

    if (accessUserId) accessUserId.value = user.dbId;
    if (accessUserName) {
        accessUserName.textContent = `${user.name || "User"} (${user.role})`;
    }
    if (enrollmentApprovalStatus) {
        enrollmentApprovalStatus.textContent =
            user.role === "student"
                ? "Auto-enrollment triggers on NFC tap when no active fingerprint mapping exists."
                : "Staff members authenticate directly via fingerprint sensor.";
    }

    accessModal?.classList.add("show");

    try {
        await loadAccessTerminals();
        await Promise.all([loadFingerprintMapping(), loadAccessPermission()]);
    } catch {
        if (fingerprintMappingStatus) {
            fingerprintMappingStatus.textContent = "Failed to load terminal data.";
        }
    }
});

accessModal?.querySelectorAll("[data-close]").forEach(button => {
    button.addEventListener("click", () => {
        accessModal.classList.remove("show");
    });
});

accessModal?.addEventListener("click", event => {
    if (event.target === accessModal) {
        accessModal.classList.remove("show");
    }
});

// Initial load
loadUsers();