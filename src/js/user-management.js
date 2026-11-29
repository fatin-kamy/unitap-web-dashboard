import { supabase } from "../supabaseClient.js";

console.log("UniTap User Management loaded");

// Elements
const currentDate = document.getElementById("currentDate");
const userTableBody = document.getElementById("userTableBody");
const staffFingerprintLogBody = document.getElementById("staffFingerprintLogBody");
const refreshStaffLogsBtn = document.getElementById("refreshStaffLogsBtn");
const userRoleFilter = document.getElementById("userRoleFilter");
const userSearch = document.getElementById("userSearch");
const userStatusFilter = document.getElementById("userStatusFilter");
const userModal = document.getElementById("userModal");
const userForm = document.getElementById("userForm");
const addUserBtn = document.getElementById("addUserBtn");

// Staff fingerprint enrollment elements
const enrollStaffFpForm = document.getElementById("enrollStaffFpForm");
const staffUserSelect = document.getElementById("staffUserSelect");
const fpTerminalIdInput = document.getElementById("fpTerminalId");
const fpSlotIdInput = document.getElementById("fpSlotId");
const findFreeSlotBtn = document.getElementById("findFreeSlotBtn");
const saveStaffFpBtn = document.getElementById("saveStaffFpBtn");
const slotHintText = document.getElementById("slotHintText");
const enrollStaffFpStatus = document.getElementById("enrollStaffFpStatus");

const userRoleSelect = document.getElementById("userRole");
const studentFields = document.getElementById("studentFields");
const sellerFields = document.getElementById("sellerFields");
const matrixIdInput = document.getElementById("userMatrixId");
const nfcUidInput = document.getElementById("userNfcUid");
const staffIdInput = document.getElementById("userStaffId");

const users = [];
const fingerprintMappingsByUser = new Map();
const staffFingerprintSlotMap = new Map(); // `${terminal_id}:${fingerprint_id}` -> mapping
let activeNfcRegSession = null;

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

function getUserMappings(userId) {
    return fingerprintMappingsByUser.get(String(userId).toLowerCase()) || [];
}

// Populate staff dropdown from loaded users
function populateStaffEnrollDropdown() {
    if (!staffUserSelect) return;

    const previousValue = staffUserSelect.value;
    const staffList = users.filter(u => u.role === "staff");

    if (staffList.length === 0) {
        staffUserSelect.innerHTML = `<option value="">No staff accounts found</option>`;
        return;
    }

    staffUserSelect.innerHTML =
        `<option value="">-- Select Staff --</option>` +
        staffList
            .map(u => `<option value="${u.dbId}">${u.name || u.email} (${u.email})</option>`)
            .join("");

    if (previousValue && staffList.some(u => String(u.dbId) === String(previousValue))) {
        staffUserSelect.value = previousValue;
    }
}

// Suggest lowest unused slot number on the selected terminal
async function findFreeStaffSlot() {
    const terminalId = (fpTerminalIdInput?.value || "").trim();
    if (!terminalId || !fpSlotIdInput) return;

    if (findFreeSlotBtn) {
        findFreeSlotBtn.disabled = true;
    }

    try {
        const { data, error } = await supabase
            .from("terminal_fingerprint_mappings")
            .select("fingerprint_id")
            .eq("terminal_id", terminalId);

        if (error) throw error;

        const usedSlots = new Set((data || []).map(row => Number(row.fingerprint_id)));
        let candidate = 1;
        while (usedSlots.has(candidate)) {
            candidate += 1;
        }

        fpSlotIdInput.value = candidate;
        if (slotHintText) {
            slotHintText.textContent = `Suggested free slot on ${terminalId}: #${candidate}. Make sure it matches the fingerprint template stored on the ESP32 sensor.`;
        }
    } catch (error) {
        console.error("Find free slot error:", error);
        if (slotHintText) {
            slotHintText.textContent = `Unable to check slots: ${error.message}`;
        }
    } finally {
        if (findFreeSlotBtn) {
            findFreeSlotBtn.disabled = false;
        }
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
        const fpSummary = getUserMappings(user.dbId)
            .map(m => `FP #${m.fingerprint_id} (${m.terminal_id})`)
            .join(" ");

        const values = [
            user.id,
            user.nfcUid,
            user.name,
            user.email,
            user.role,
            fpSummary
        ];

        const matchesSearch = values.some(value =>
            String(value || "").toLowerCase().includes(searchText)
        );

        const matchesStatus =
            selectedStatus === "all" || user.status === selectedStatus;

        const matchesRole =
            selectedRole === "all" || user.role === selectedRole;

        return matchesSearch && matchesStatus && matchesRole;
    });

    userTableBody.replaceChildren();

    if (filteredUsers.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 5;
        cell.textContent = "No users found.";

        row.appendChild(cell);
        userTableBody.appendChild(row);

        updateStats();
        return;
    }

    filteredUsers.forEach(user => {
        const row = document.createElement("tr");
        const userMappings = getUserMappings(user.dbId);

        // 1. USER INFORMATION (MATRIC/ID + NFC UID)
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

        // 2. ROLE
        const roleCell = document.createElement("td");
        const roleBadge = document.createElement("span");

        roleBadge.className = `role-badge ${user.role}`;
        roleBadge.textContent =
            user.role.charAt(0).toUpperCase() + user.role.slice(1);

        roleCell.appendChild(roleBadge);
        row.appendChild(roleCell);

        // 3. ACCOUNT STATUS
        const statusCell = document.createElement("td");
        const statusBadge = document.createElement("span");

        statusBadge.className = `status-badge ${user.status}`;
        statusBadge.textContent =
            user.status.charAt(0).toUpperCase() + user.status.slice(1);

        statusCell.appendChild(statusBadge);
        row.appendChild(statusCell);

        // 4. STUDENT NFC UID + AUTO-ENROLLED FINGERPRINT ID
        const nfcCell = document.createElement("td");

        if (user.role === "student") {
            const fpText = userMappings.length
                ? userMappings.map(m => `FP #${m.fingerprint_id} (${m.terminal_id})`).join(", ")
                : "No FP Mapped";

            const nfcUidLine = document.createElement("div");
            nfcUidLine.className = "user-id";
            nfcUidLine.textContent = `NFC UID: ${user.nfcUid || "-"}`;

            if (user.nfcUid && user.nfcUid.trim() !== "") {
                const badge = document.createElement("span");
                badge.className = "nfc-status-badge nfc-registered";
                badge.textContent = `Registered · ${fpText}`;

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

                nfcCell.append(nfcUidLine, badge, document.createElement("br"), unregisterBtn);
            } else {
                const badge = document.createElement("span");
                badge.className = "nfc-status-badge nfc-not-registered";
                badge.textContent = `Not Registered · ${fpText}`;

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

                nfcCell.append(nfcUidLine, badge, document.createElement("br"), registerBtn, cancelRegBtn);
            }
        } else {
            nfcCell.textContent = "Not Applicable (Student Auto-Enroll)";
        }

        row.appendChild(nfcCell);

        // 5. ACCOUNT ACTIONS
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

        if (user.role === "admin") {
            actionButton.disabled = true;
            actionButton.title = "Admin status cannot be changed here";
            deleteButton.disabled = true;
            deleteButton.title = "Admin accounts cannot be deleted here";
        }

        actionCell.append(actionButton, deleteButton);
        row.appendChild(actionCell);

        userTableBody.appendChild(row);
    });

    updateStats();
}

function findMatchingUserByUid(rawUid) {
    const normalized = String(rawUid || "").trim().toLowerCase();
    if (!normalized) return null;

    return (
        users.find(u => {
            const candidates = [u.dbId, u.uid, u.staffId]
                .filter(Boolean)
                .map(v => String(v).trim().toLowerCase());
            return candidates.includes(normalized);
        }) || null
    );
}

// Detect staff fingerprint logs from access_logs (supports FP:<slot> and staff UUID/ID)
function isStaffFingerprintLog(log) {
    const rawUid = String(log?.uid || "").trim();
    const terminalId = String(log?.terminal_id || "").trim();

    if (/^FP:\d+$/i.test(rawUid)) {
        const slotNum = Number(rawUid.split(":")[1]);
        const mapping =
            staffFingerprintSlotMap.get(`${terminalId}:${slotNum}`) ||
            Array.from(staffFingerprintSlotMap.values()).find(
                m => Number(m.fingerprint_id) === slotNum
            );

        if (mapping) {
            const mappedRole = String(mapping.mapping_role || "").toLowerCase();
            if (mappedRole === "admin" || mappedRole === "seller") return false;
            return mappedRole === "staff";
        }
        return true;
    }

    const matchedUser = findMatchingUserByUid(rawUid);
    if (!matchedUser) return false;

    const role = String(matchedUser.role || "").toLowerCase();
    if (role === "admin" || role === "seller") return false;
    return role === "staff";
}

function renderStaffFingerprintLogs(logs) {
    if (!staffFingerprintLogBody) return;

    staffFingerprintLogBody.replaceChildren();

    if (!logs || logs.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 4;
        cell.textContent = "No staff fingerprint access logs detected yet.";
        row.appendChild(cell);
        staffFingerprintLogBody.appendChild(row);
        return;
    }

    const userById = new Map();
    users.forEach(u => {
        [u.dbId, u.uid, u.staffId].forEach(key => {
            if (key) userById.set(String(key).trim().toLowerCase(), u);
        });
    });

    logs.forEach(log => {
        const row = document.createElement("tr");
        const rawUid = String(log.uid || "-").trim();
        const fpMatch = rawUid.match(/^FP:(\d+)$/i);

        let slotNum = fpMatch ? Number(fpMatch[1]) : null;
        let mapping =
            slotNum != null
                ? staffFingerprintSlotMap.get(`${String(log.terminal_id || "").trim()}:${slotNum}`) ||
                  Array.from(staffFingerprintSlotMap.values()).find(
                      m => Number(m.fingerprint_id) === slotNum
                  ) ||
                  null
                : null;

        let mappedUser = mapping?.user_id
            ? userById.get(String(mapping.user_id).trim().toLowerCase()) || null
            : findMatchingUserByUid(rawUid);

        if (slotNum == null && mappedUser) {
            const userMappings = getUserMappings(mappedUser.dbId);
            const activeStaffMap =
                userMappings.find(
                    m =>
                        String(m.mapping_role || "").toLowerCase() === "staff" &&
                        (!log.terminal_id || m.terminal_id === log.terminal_id)
                ) || userMappings[0];

            if (activeStaffMap?.fingerprint_id != null) {
                slotNum = Number(activeStaffMap.fingerprint_id);
            }
        }

        // 1. Staff / UID
        const staffCell = document.createElement("td");
        const info = document.createElement("div");
        info.className = "user-info";

        const title = document.createElement("strong");
        title.textContent = mappedUser?.name || rawUid;

        const sub = document.createElement("span");
        sub.className = "user-email";
        sub.textContent = mappedUser
            ? `${mappedUser.staffId || rawUid} · Role: ${mappedUser.role}`
            : rawUid;

        info.append(title, sub);
        staffCell.appendChild(info);
        row.appendChild(staffCell);

        // 2. FP Slot / Terminal
        const slotCell = document.createElement("td");
        slotCell.textContent =
            slotNum != null
                ? `FP #${slotNum} · ${log.terminal_id || "-"}`
                : `${rawUid} · ${log.terminal_id || "-"}`;
        row.appendChild(slotCell);

        // 3. Result
        const resultCell = document.createElement("td");
        const badge = document.createElement("span");
        const res = String(log.result || "Unknown");
        badge.className = `status-badge ${res.toLowerCase()}`;
        badge.textContent = res;
        resultCell.appendChild(badge);
        row.appendChild(resultCell);

        // 4. Timestamp
        const timeCell = document.createElement("td");
        timeCell.textContent = log.timestamp
            ? new Date(log.timestamp).toLocaleString("en-MY", {
                  timeZone: "Asia/Kuala_Lumpur"
              })
            : "-";
        row.appendChild(timeCell);

        staffFingerprintLogBody.appendChild(row);
    });
}

async function loadStaffFingerprintLogs() {
    if (!staffFingerprintLogBody) return;

    try {
        const { data: logsData, error: logsError } = await supabase
            .from("access_logs")
            .select("id, uid, timestamp, result, terminal_id")
            .order("timestamp", { ascending: false })
            .limit(50);

        if (logsError) throw logsError;

        const filtered = (logsData || []).filter(isStaffFingerprintLog);
        renderStaffFingerprintLogs(filtered);
    } catch (error) {
        console.error("Failed to load staff fingerprint logs:", error);
        staffFingerprintLogBody.innerHTML =
            '<tr><td colspan="4">Unable to load access_logs. Check table permissions.</td></tr>';
    }
}

// Load users + active fingerprint mappings from Supabase
async function loadUsers() {
    if (!userTableBody) return;

    userTableBody.innerHTML =
        '<tr><td colspan="5">Loading users...</td></tr>';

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
                .select("user_id, terminal_id, fingerprint_id, mapping_role, status")
                .eq("status", "active")
        ]);

        if (usersError) throw usersError;
        if (mappingsError) throw mappingsError;

        fingerprintMappingsByUser.clear();
        staffFingerprintSlotMap.clear();

        (mappingsData || []).forEach(mapping => {
            if (!mapping.user_id || mapping.fingerprint_id == null) return;
            const uidKey = String(mapping.user_id).trim().toLowerCase();
            const list = fingerprintMappingsByUser.get(uidKey) || [];
            list.push(mapping);
            fingerprintMappingsByUser.set(uidKey, list);

            if (String(mapping.mapping_role || "").toLowerCase() === "staff") {
                staffFingerprintSlotMap.set(
                    `${String(mapping.terminal_id || "").trim()}:${Number(mapping.fingerprint_id)}`,
                    mapping
                );
            }
        });

        users.length = 0;
        users.push(...(usersData || []).map(mapUser));

        populateStaffEnrollDropdown();
        renderUsers();
        await loadStaffFingerprintLogs();
    } catch (error) {
        console.error("Error loading users:", error);
        userTableBody.innerHTML =
            '<tr><td colspan="5">Failed to load users. Check Supabase access and RLS policies.</td></tr>';
    }
}

// =========================================
// STAFF FINGERPRINT ENROLLMENT
// =========================================

findFreeSlotBtn?.addEventListener("click", findFreeStaffSlot);

enrollStaffFpForm?.addEventListener("submit", async event => {
    event.preventDefault();

    const userId = staffUserSelect?.value || "";
    const terminalId = (fpTerminalIdInput?.value || "").trim();
    const fingerprintId = Number(fpSlotIdInput?.value);

    if (!userId || !terminalId || !Number.isInteger(fingerprintId) || fingerprintId < 1) {
        if (enrollStaffFpStatus) {
            enrollStaffFpStatus.textContent = "Please select a staff account, terminal ID, and valid slot number.";
        }
        return;
    }

    if (saveStaffFpBtn) {
        saveStaffFpBtn.disabled = true;
        saveStaffFpBtn.textContent = "Activating...";
    }
    if (enrollStaffFpStatus) {
        enrollStaffFpStatus.textContent = "Saving staff fingerprint mapping...";
    }

    try {
        const { error } = await supabase
            .from("terminal_fingerprint_mappings")
            .upsert(
                {
                    user_id: userId,
                    terminal_id: terminalId,
                    fingerprint_id: fingerprintId,
                    mapping_role: "staff",
                    status: "active"
                },
                { onConflict: "terminal_id,fingerprint_id" }
            );

        if (error) throw error;

        if (enrollStaffFpStatus) {
            enrollStaffFpStatus.textContent = `Active: FP:${fingerprintId} on ${terminalId} is now mapped to the selected staff user.`;
        }

        await loadUsers();
    } catch (error) {
        console.error("Staff fingerprint enrollment error:", error);
        if (enrollStaffFpStatus) {
            enrollStaffFpStatus.textContent = `Failed to activate mapping: ${error.message}`;
        }
    } finally {
        if (saveStaffFpBtn) {
            saveStaffFpBtn.disabled = false;
            saveStaffFpBtn.textContent = "Activate Mapping";
        }
    }
});

// =========================================
// SEARCH, FILTER & LOG REFRESH
// =========================================

userSearch?.addEventListener("input", renderUsers);
userStatusFilter?.addEventListener("change", renderUsers);
userRoleFilter?.addEventListener("change", renderUsers);
refreshStaffLogsBtn?.addEventListener("click", loadStaffFingerprintLogs);

// =========================================
// ADD USER MODAL & FORM
// =========================================

function updateRoleFields() {
    if (!userRoleSelect) return;
    const role = userRoleSelect.value;

    if (studentFields) studentFields.hidden = role !== "student";
    if (sellerFields) sellerFields.hidden = role !== "staff";

    if (matrixIdInput) matrixIdInput.required = role === "student";
    if (staffIdInput) staffIdInput.required = role === "staff";
    if (nfcUidInput) nfcUidInput.required = false;
}

userRoleSelect?.addEventListener("change", updateRoleFields);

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
    const role = (userRoleSelect?.value || "").toLowerCase();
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
// ACTIVATE / DEACTIVATE & DELETE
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
    }
});

// Initial load
loadUsers();