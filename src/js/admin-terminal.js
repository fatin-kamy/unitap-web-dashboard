
import { supabase } from "../supabaseClient.js";

console.log("UniTap terminal management loaded");

const $ = (id) => document.getElementById(id);

const terminalBody = $("terminalBody");
const terminalSearch = $("terminalSearch");
const terminalFilter = $("terminalFilter");
const terminalModal = $("terminalModal");
const terminalForm = $("terminalForm");
const addTerminalBtn = $("addTerminalBtn");
const closeTerminalModal = $("closeTerminalModal");
const cancelTerminalBtn = $("cancelTerminalBtn");
const saveTerminalBtn = $("saveTerminalBtn");

let terminals = [];
let loading = false;
let statusRefresh = null;

const ONLINE_THRESHOLD_MS = 2 * 60 * 1000;

// Display current date.
const currentDate = $("currentDate");

if (currentDate) {
    currentDate.textContent = new Intl.DateTimeFormat("en-MY", {
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric"
    }).format(new Date());
}

// Convert Supabase timestamps and date values to Date.
function toDate(value) {
    if (!value) return null;

    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }

    if (typeof value === "object") {
        if (typeof value.toDate === "function") {
            return value.toDate();
        }

        if (typeof value.seconds === "number") {
            return new Date(value.seconds * 1000);
        }
    }

    if (typeof value === "string" || typeof value === "number") {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
    }

    return null;
}

// Use lastSeen first, with last_seen as a legacy fallback.
function getLastSeen(terminal) {
    return toDate(terminal.lastSeen ?? terminal.last_seen);
}

// Determine status from the latest heartbeat.
// Maintenance remains an administrative status.
function getStatus(terminal) {
    if (String(terminal.status || "").toLowerCase() === "maintenance") {
        return "Maintenance";
    }

    const lastSeen = getLastSeen(terminal);

    if (!lastSeen) return "Offline";

    const age = Date.now() - lastSeen.getTime();

    if (age < 0) return "Offline";

    return age <= ONLINE_THRESHOLD_MS ? "Online" : "Offline";
}

function formatLastSeen(terminal) {
    const date = getLastSeen(terminal);

    if (!date) return "Never";

    const seconds = Math.max(
        0,
        Math.floor((Date.now() - date.getTime()) / 1000)
    );

    if (seconds < 60) return "Just now";

    if (seconds < 3600) {
        return `${Math.floor(seconds / 60)} min ago`;
    }

    if (seconds < 86400) {
        return `${Math.floor(seconds / 3600)} hr ago`;
    }

    return date.toLocaleString("en-MY", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function updateStats() {
    const total = terminals.length;
    const online = terminals.filter(
        terminal => getStatus(terminal) === "Online"
    ).length;

    const payments = terminals.filter(
        terminal => String(terminal.purpose).toLowerCase() === "payment"
    ).length;

    const access = terminals.filter(
        terminal => String(terminal.purpose).toLowerCase() === "access"
    ).length;

    if ($("totalTerminals")) {
        $("totalTerminals").textContent = total;
    }

    if ($("onlineTerminals")) {
        $("onlineTerminals").textContent = online;
    }

    if ($("paymentTerminals")) {
        $("paymentTerminals").textContent = payments;
    }

    if ($("accessTerminals")) {
        $("accessTerminals").textContent = access;
    }
}

function showTableMessage(message) {
    if (!terminalBody) return;

    terminalBody.replaceChildren();

    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 7;

    const state = document.createElement("div");
    state.className = "empty-state";

    const heading = document.createElement("h3");
    heading.textContent = message;

    state.appendChild(heading);
    cell.appendChild(state);
    row.appendChild(cell);
    terminalBody.appendChild(row);
}

// Read terminal records from Supabase.
async function loadTerminals() {
    if (loading) return;

    loading = true;

    try {
        const { data, error } = await supabase
            .from("terminals")
            .select("*")
            .order("createdAt", { ascending: false });

        if (error) throw error;

        terminals = (data || []).map(item => ({
            ...item,
            id: item.id,
            terminalId: item.terminalId || item.id,
            location: item.location || "Unassigned",
            device: item.device || "ESP32",
            purpose: String(item.purpose || "payment").toLowerCase(),
            status: String(item.status || "offline").toLowerCase()
        }));

        renderTerminals();

        console.log("Terminals loaded from Supabase:", terminals.length);
    } catch (error) {
        console.error("Could not load terminals:", error);

        showTableMessage(
            "Unable to load terminals. Check your login, RLS policies and connection."
        );
    } finally {
        loading = false;
    }
}

function renderTerminals() {
    if (!terminalBody) return;

    const searchText =
        terminalSearch?.value.trim().toLowerCase() || "";

    const selectedStatus = terminalFilter?.value || "all";

    terminalBody.replaceChildren();

    const filtered = terminals.filter(terminal => {
        const status = getStatus(terminal);

        const searchableValues = [
            terminal.terminalId,
            terminal.id,
            terminal.location,
            terminal.device,
            terminal.device_mac,
            terminal.purpose,
            status
        ];

        const matchesSearch = searchableValues.some(value =>
            String(value || "").toLowerCase().includes(searchText)
        );

        const matchesStatus =
            selectedStatus === "all" ||
            status.toLowerCase() === selectedStatus.toLowerCase();

        return matchesSearch && matchesStatus;
    });

    if (filtered.length === 0) {
        showTableMessage(
            terminals.length
                ? "No terminals match your search."
                : "No terminals registered yet."
        );

        updateStats();
        return;
    }

    filtered.forEach(terminal => {
        const row = document.createElement("tr");
        const status = getStatus(terminal);

        const purposeLabel =
            terminal.purpose === "access"
                ? "Access Terminal"
                : "Payment Terminal";

        const values = [
            terminal.terminalId,
            terminal.location,
            purposeLabel,
            terminal.device,
            status,
            formatLastSeen(terminal)
        ];

        values.forEach((value, index) => {
            const cell = document.createElement("td");

            if (index === 4) {
                const badge = document.createElement("span");

                badge.className =
                    "status-badge " + String(value).toLowerCase();

                badge.textContent = value;
                cell.appendChild(badge);
            } else {
                cell.textContent = value ?? "-";
            }

            row.appendChild(cell);
        });

        const actionCell = document.createElement("td");
        const removeButton = document.createElement("button");

        removeButton.type = "button";
        removeButton.className = "btn-secondary";
        removeButton.textContent = "Remove";
        removeButton.dataset.removeId = terminal.id;

        actionCell.appendChild(removeButton);
        row.appendChild(actionCell);
        terminalBody.appendChild(row);
    });

    updateStats();
}

// Search and status filtering.
terminalSearch?.addEventListener("input", renderTerminals);
terminalFilter?.addEventListener("change", renderTerminals);

// Modal controls.
function openModal() {
    terminalModal?.classList.add("show");
    terminalModal?.setAttribute("aria-hidden", "false");
    $("terminalId")?.focus();
}

function closeModal() {
    terminalModal?.classList.remove("show");
    terminalModal?.setAttribute("aria-hidden", "true");
}

addTerminalBtn?.addEventListener("click", openModal);
closeTerminalModal?.addEventListener("click", closeModal);
cancelTerminalBtn?.addEventListener("click", closeModal);

terminalModal?.addEventListener("click", event => {
    if (event.target === terminalModal) {
        closeModal();
    }
});

document.addEventListener("keydown", event => {
    if (
        event.key === "Escape" &&
        terminalModal?.classList.contains("show")
    ) {
        closeModal();
    }
});

// Register a terminal in Supabase.
terminalForm?.addEventListener("submit", async event => {
    event.preventDefault();

    const id = $("terminalId")?.value.trim();
    const location = $("terminalLocation")?.value.trim();
    const device = $("terminalDevice")?.value;
    const purpose = $("terminalPurpose")?.value;

    if (!id || !location || !device || !purpose) {
        alert("Please complete all terminal fields.");
        return;
    }

    if (!/^[A-Za-z0-9_-]{1,50}$/.test(id)) {
        alert("Terminal ID may only contain letters, numbers, hyphens and underscores.");
        return;
    }

    if (!["payment", "access"].includes(purpose)) {
        alert("Please select a valid terminal purpose.");
        return;
    }

    if (!["ESP32", "ESP32 + NFC"].includes(device)) {
        alert("Please select a valid device type.");
        return;
    }

    if (saveTerminalBtn) {
        saveTerminalBtn.disabled = true;
        saveTerminalBtn.textContent = "Registering...";
    }

    try {
        // The current schema has no default for id.
        // Use the terminal ID as the primary key.
        const { error } = await supabase
            .from("terminals")
            .insert({
                id,
                terminalId: id,
                location,
                device,
                purpose,
                status: "active",
                lastSeen: null
            });

        if (error) {
            if (error.code === "23505") {
                throw new Error(
                    "This Terminal ID already exists. Please use another ID."
                );
            }

            throw error;
        }

        terminalForm.reset();
        closeModal();

        await loadTerminals();

        alert("Terminal registered successfully.");
    } catch (error) {
        console.error("Terminal registration failed:", error);

        alert(
            error.message ||
            "Could not register terminal. Check Supabase RLS policies and connection."
        );
    } finally {
        if (saveTerminalBtn) {
            saveTerminalBtn.disabled = false;
            saveTerminalBtn.textContent = "Register Terminal";
        }
    }
});

// Remove a terminal from Supabase.
terminalBody?.addEventListener("click", async event => {
    const button = event.target.closest("[data-remove-id]");

    if (!button) return;

    const id = button.dataset.removeId;

    const terminal = terminals.find(item => item.id === id);
    const label = terminal?.terminalId || id;

    if (!confirm(`Remove terminal ${label}? This cannot be undone.`)) {
        return;
    }

    button.disabled = true;

    try {
        const { data, error } = await supabase
            .from("terminals")
            .delete()
            .eq("id", id)
            .select("id");

        if (error) throw error;

        if (!data || data.length === 0) {
            throw new Error(
                "No terminal was removed. Check your admin access and DELETE RLS policy."
            );
        }

        await loadTerminals();

        console.log("Terminal removed:", id);
    } catch (error) {
        console.error("Terminal removal failed:", error);

        alert(
            error.message ||
            "Could not remove terminal. Check Supabase RLS policies and connection."
        );

        button.disabled = false;
    }
});

// Refresh data periodically to pick up ESP32 heartbeat updates.
statusRefresh = setInterval(() => {
    loadTerminals();
}, 15000);

window.addEventListener("pagehide", () => {
    if (statusRefresh) {
        clearInterval(statusRefresh);
    }
});

// Initial load.
loadTerminals();
