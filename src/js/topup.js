import { supabase } from "../supabaseClient.js";
import { formatMalaysiaDateTime } from "./utils/dateUtils.js";

// ==================================================
// STATE
// ==================================================

let currentuser = null;
let selectedstudent = null;
let pendingtopuptx = null;
let selectedtopupmethod = "topup_cash"; // "topup_cash" | "topup_qr"
let activeterminalid = "payment-terminal-01";
let isloading = false;
let messagetimer = null;
let realtimechannel = null;

const getel = (id) => document.getElementById(id);

// ==================================================
// HELPERS
// ==================================================

function formatmoney(value) {
    const amount = Number(value ?? 0);
    return "RM " + (Number.isFinite(amount) ? amount : 0)
        .toLocaleString("en-MY", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
}

function tocents(value) {
    return Math.round((Number(value) || 0) * 100);
}

function fromcents(cents) {
    return (Number(cents) || 0) / 100;
}

function makereferenceid() {
    const randompart = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `TOP-${Date.now()}-${randompart}`;
}

function showmessage(message, iserror = false) {
    let element = getel("topup-message");

    if (!element) {
        element = document.createElement("div");
        element.id = "topup-message";
        element.className = "message";
        element.setAttribute("role", "status");
        element.setAttribute("aria-live", "polite");
        document.querySelector(".main-content")?.prepend(element);
    }

    element.hidden = false;
    element.textContent = message;
    element.classList.toggle("message-error", iserror);
    element.classList.toggle("message-success", !iserror);

    if (messagetimer) clearTimeout(messagetimer);

    messagetimer = setTimeout(() => {
        element.hidden = true;
    }, 6000);
}

function createcell(value, classname = "") {
    const cell = document.createElement("td");
    cell.textContent = String(value ?? "—");
    if (classname) cell.className = classname;
    return cell;
}

function updatedate() {
    const dateelement = getel("currentDate");
    if (dateelement) {
        dateelement.textContent = new Intl.DateTimeFormat("en-MY", {
            day: "numeric",
            month: "long",
            year: "numeric"
        }).format(new Date());
    }
}

// ==================================================
// UI & TOTALS
// ==================================================

function updatetotals() {
    const amountinput = getel("topupAmount");
    const confirmbutton = getel("confirmTopupBtn");
    const sendqrbutton = getel("sendTopupQrBtn");
    const cancelbutton = getel("cancelTopupBtn");
    const amount = Number(amountinput?.value || 0);

    const currentbalance = selectedstudent
        ? fromcents(selectedstudent.balance_sen)
        : 0;
    const projectedbalance = selectedstudent
        ? currentbalance + amount
        : 0;

    if (getel("topupTotal")) {
        getel("topupTotal").textContent = formatmoney(amount);
    }

    if (getel("projectedBalance")) {
        getel("projectedBalance").textContent = formatmoney(projectedbalance);
    }

    const isvalidamount =
        Number.isFinite(amount) &&
        amount >= 1 &&
        amount <= 500 &&
        Math.round(amount * 100) === Number((amount * 100).toFixed(4));

    const canproceed = Boolean(
        selectedstudent &&
        currentuser &&
        isvalidamount &&
        !isloading
    );

    if (confirmbutton) {
        confirmbutton.disabled = !canproceed;
        if (!isloading) {
            if (pendingtopuptx?.id) {
                confirmbutton.textContent = pendingtopuptx.transaction_type === "topup_qr"
                    ? "Confirm QR Top-Up"
                    : "Confirm Cash Top-Up";
            } else {
                confirmbutton.textContent = selectedtopupmethod === "topup_qr"
                    ? "Confirm QR Top-Up"
                    : "Confirm Cash Top-Up";
            }
        }
    }

    if (sendqrbutton) {
        sendqrbutton.disabled = !(canproceed && !pendingtopuptx);
    }

    if (cancelbutton) {
        cancelbutton.hidden = !pendingtopuptx?.id;
        cancelbutton.disabled = isloading;
    }
}

function setterminalstatus(connected, terminalid = "payment-terminal-01") {
    const status = getel("terminalStatus");
    const message = getel("terminalMessage");
    const nameel = getel("terminalName");

    if (nameel) {
        nameel.textContent = `UniTap NFC Terminal (${terminalid})`;
    }

    if (connected) {
        if (status) {
            status.textContent = "Terminal Connected";
            status.classList.add("connected");
        }
        if (message) {
            message.textContent = `Terminal ${terminalid} is online. Waiting for terminal top-up request or manual lookup.`;
        }
    } else {
        if (status) {
            status.textContent = "Terminal Offline";
            status.classList.remove("connected");
        }
        if (message) {
            message.textContent = "Terminal offline. Manual Student ID / NFC UID lookup is still available.";
        }
    }
}

function showpaymentstatus(title, message, amount = 0) {
    if (getel("paymentStatus")) getel("paymentStatus").textContent = title;
    if (getel("paymentMessage")) getel("paymentMessage").textContent = message;
    if (getel("paymentAmount")) getel("paymentAmount").textContent = formatmoney(amount);
}

function settopupmethod(method) {
    selectedtopupmethod = method === "topup_qr" ? "topup_qr" : "topup_cash";

    document.querySelectorAll("[data-topup-method]").forEach(btn => {
        const isactive = btn.dataset.topupMethod === selectedtopupmethod;
        btn.classList.toggle("active", isactive);
        btn.setAttribute("aria-pressed", String(isactive));
    });

    if (selectedstudent && !pendingtopuptx && getel("studentMessage")) {
        getel("studentMessage").textContent = selectedtopupmethod === "topup_qr"
            ? "QR Top-Up selected. Send QR to terminal or verify QR scan, then confirm."
            : "Cash Top-Up selected. Collect physical cash from student, then confirm.";
    }

    updatetotals();
}

function setstudent(student, lockedamountrm = null) {
    if (!student || !student.id || !student.name) return;

    selectedstudent = student;

    if (getel("studentName")) {
        getel("studentName").textContent = student.name;
    }
    if (getel("studentMatric")) {
        getel("studentMatric").textContent = `Student ID: ${student.id}`;
    }
    if (getel("studentCardUid")) {
        getel("studentCardUid").textContent = `Card UID: ${student.nfcUid || "Not Linked"}`;
    }
    if (getel("studentAvatarInitial")) {
        getel("studentAvatarInitial").textContent = student.name.charAt(0).toUpperCase();
    }
    if (getel("studentBalance")) {
        getel("studentBalance").textContent = formatmoney(fromcents(student.balance_sen));
    }
    if (getel("studentStatus")) {
        getel("studentStatus").textContent = lockedamountrm ? "Pending Request" : "Student Detected";
    }
    if (getel("studentMessage")) {
        getel("studentMessage").textContent = lockedamountrm
            ? "Top-up request active on terminal. Verify payment received and confirm."
            : "Student verified. Enter RM amount and choose Cash or QR Top-Up.";
    }
    if (getel("resetStudentBtn")) {
        getel("resetStudentBtn").hidden = false;
    }

    const amountinput = getel("topupAmount");
    if (amountinput) {
        if (lockedamountrm !== null) {
            amountinput.value = Number(lockedamountrm).toFixed(2);
            amountinput.disabled = true;
        } else {
            amountinput.disabled = false;
        }
    }

    document.querySelectorAll("[data-amount]").forEach(button => {
        button.disabled = lockedamountrm !== null;
    });

    if (getel("topupMessage")) {
        getel("topupMessage").textContent = lockedamountrm
            ? "Amount locked from terminal request. Click Confirm to credit wallet."
            : "Select a quick amount or type the exact RM amount.";
    }

    updatetotals();
}

function resetstudent() {
    selectedstudent = null;
    pendingtopuptx = null;

    if (getel("studentName")) getel("studentName").textContent = "No Student Detected";
    if (getel("studentMatric")) getel("studentMatric").textContent = "Student ID: —";
    if (getel("studentCardUid")) getel("studentCardUid").textContent = "Card UID: —";
    if (getel("studentAvatarInitial")) getel("studentAvatarInitial").textContent = "◎";
    if (getel("studentBalance")) getel("studentBalance").textContent = formatmoney(0);
    if (getel("studentStatus")) getel("studentStatus").textContent = "Waiting for Card";
    if (getel("studentMessage")) {
        getel("studentMessage").textContent =
            "Ask the student to tap their card on the terminal, or search by Student ID.";
    }
    if (getel("resetStudentBtn")) {
        getel("resetStudentBtn").hidden = true;
    }
    if (getel("studentSearchInput")) {
        getel("studentSearchInput").value = "";
    }

    const amountinput = getel("topupAmount");
    if (amountinput) {
        amountinput.value = "";
        amountinput.disabled = true;
    }

    document.querySelectorAll("[data-amount]").forEach(button => {
        button.disabled = true;
    });

    if (getel("topupMessage")) {
        getel("topupMessage").textContent = "Student details are required before proceeding.";
    }

    updatetotals();
}

// ==================================================
// AUTH, TERMINAL & STUDENT LOOKUP
// ==================================================

async function loadoperator() {
    const { data: { user }, error: autherror } = await supabase.auth.getUser();

    if (autherror || !user) {
        window.location.href = "../index.html";
        return false;
    }

    let { data: staff, error: stafferror } = await supabase
        .from("users")
        .select("id, name, role, status")
        .eq("auth_id", user.id)
        .in("role", ["staff", "admin"])
        .eq("status", "active")
        .maybeSingle();

    if (!staff && !stafferror) {
        const fallback = await supabase
            .from("users")
            .select("id, name, role, status")
            .eq("uid", user.id)
            .in("role", ["staff", "admin"])
            .eq("status", "active")
            .maybeSingle();
        staff = fallback.data;
        stafferror = fallback.error;
    }

    if (stafferror || !staff) {
        showmessage("Active staff or admin account required.", true);
        return false;
    }

    currentuser = staff;

    if (getel("sidebarSellerName")) getel("sidebarSellerName").textContent = staff.name || "Seller Account";
    if (getel("sidebarSellerId")) getel("sidebarSellerId").textContent = `${staff.id} • ${staff.role.toUpperCase()}`;
    if (getel("sidebarAvatar")) getel("sidebarAvatar").textContent = (staff.name || "S").charAt(0).toUpperCase();
    if (getel("topbarAvatar")) getel("topbarAvatar").textContent = (staff.name || "S").charAt(0).toUpperCase();


    const savedAvatar = sessionStorage.getItem("unitapSellerAvatar");
    const savedName = sessionStorage.getItem("unitapSellerName");

    if (savedAvatar) {
        document.querySelectorAll(".seller-avatar, .sidebar .profile-avatar, #sidebarAvatar, #topbarAvatar")
            .forEach(el => { el.textContent = savedAvatar; });
    }
    if (savedName) {
        document.querySelectorAll(".sidebar .profile-info strong, #sidebarSellerName")
            .forEach(el => { el.textContent = savedName; });
    }
    
    return true;

}

async function checkterminal() {
    try {
        const { data, error } = await supabase
            .from("terminals")
            .select("terminalId, lastSeen")
            .eq("purpose", "payment")
            .eq("status", "active");

        if (error) throw error;

        const now = Date.now();
        const onlineterminals = (data || []).filter(terminal => {
            if (!terminal.lastSeen) return false;
            const age = now - new Date(terminal.lastSeen).getTime();
            return age >= 0 && age <= 120000;
        });

        if (onlineterminals.length > 0) {
            activeterminalid = onlineterminals[0].terminalId;
            setterminalstatus(true, activeterminalid);
        } else {
            activeterminalid = data?.[0]?.terminalId || "payment-terminal-01";
            setterminalstatus(false, activeterminalid);
        }
    } catch (error) {
        console.error("Terminal check failed:", error);
        setterminalstatus(false, activeterminalid);
    }
}

async function findstudent(rawquery, lockedamountrm = null) {
    const query = String(rawquery || "").trim();
    if (!query) return false;

    if (getel("studentStatus")) getel("studentStatus").textContent = "Searching...";
    if (getel("studentMessage")) getel("studentMessage").textContent = `Searching for "${query}"...`;

    try {
        const cleanupper = query.toUpperCase().replace(/[^0-9A-F]/g, "");

        let { data: students, error } = await supabase
            .from("users")
            .select("id, name, role, status, nfcUid")
            .eq("role", "student")
            .eq("status", "active")
            .or(`id.ilike.${query},nfcUid.ilike.${cleanupper || query}`)
            .limit(1);

        if (error) throw error;

        if (!students || students.length === 0) {
            const nameres = await supabase
                .from("users")
                .select("id, name, role, status, nfcUid")
                .eq("role", "student")
                .eq("status", "active")
                .ilike("name", `%${query}%`)
                .limit(1);

            if (nameres.error) throw nameres.error;
            students = nameres.data;
        }

        if (!students || students.length === 0) {
            if (getel("studentStatus")) getel("studentStatus").textContent = "Not Found";
            if (getel("studentMessage")) {
                getel("studentMessage").textContent = `No active student found for "${query}".`;
            }
            showmessage(`No active student found for "${query}".`, true);
            return false;
        }

        const student = students[0];

        const { data: wallet, error: walleterror } = await supabase
            .from("wallets")
            .select("balance_sen")
            .eq("user_id", student.id)
            .maybeSingle();

        if (walleterror) throw walleterror;

        if (!wallet) {
            if (getel("studentStatus")) getel("studentStatus").textContent = "No Wallet";
            if (getel("studentMessage")) {
                getel("studentMessage").textContent = `Wallet record missing for ${student.name} (${student.id}).`;
            }
            showmessage(`Wallet record not found for ${student.id}.`, true);
            return false;
        }

        setstudent(
            {
                ...student,
                balance_sen: wallet.balance_sen
            },
            lockedamountrm
        );
        return true;
    } catch (error) {
        console.error("Student lookup error:", error);
        if (getel("studentStatus")) getel("studentStatus").textContent = "Error";
        showmessage(error.message || "Failed to look up student.", true);
        return false;
    }
}

// ==================================================
// TERMINAL PENDING TOP-UP REQUESTS (wallet_transactions)
// ==================================================

async function applypendingtopup(tx) {
    if (!tx || tx.payment_status !== "pending") return;

    pendingtopuptx = tx;
    settopupmethod(tx.transaction_type || "topup_cash");

    const amountrm = fromcents(tx.amount_sen);
    const ok = await findstudent(tx.user_id, amountrm);

    if (ok) {
        const isqr = tx.transaction_type === "topup_qr";
        showpaymentstatus(
            isqr ? "QR Top-Up Pending on Terminal" : "Terminal Cash Top-Up Pending",
            isqr
                ? `Top-Up QR displayed on ESP32. Verify payment received and click Confirm QR Top-Up (Ref: ${tx.reference_id || tx.id}).`
                : `Student tapped card on terminal. Verify cash received and click Confirm Cash Top-Up (Ref: ${tx.reference_id || tx.id}).`,
            amountrm
        );
        showmessage(`Active ${isqr ? "QR" : "Cash"} top-up request (${formatmoney(amountrm)}) on terminal!`);
    }
}

async function checkpendingtopup() {
    try {
        const { data, error } = await supabase
            .from("wallet_transactions")
            .select("*")
            .eq("payment_status", "pending")
            .in("transaction_type", ["topup_cash", "topup_qr"])
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (!error && data) {
            await applypendingtopup(data);
        }
    } catch (error) {
        console.error("Pending topup check error:", error);
    }
}

function subscribependingtopups() {
    if (realtimechannel) {
        supabase.removeChannel(realtimechannel);
    }

    realtimechannel = supabase
        .channel("topup-pending-watch")
        .on(
            "postgres_changes",
            {
                event: "INSERT",
                schema: "public",
                table: "wallet_transactions"
            },
            async (payload) => {
                const newtx = payload.new;
                if (
                    newtx &&
                    newtx.payment_status === "pending" &&
                    ["topup_cash", "topup_qr"].includes(newtx.transaction_type)
                ) {
                    await applypendingtopup(newtx);
                }
            }
        )
        .on(
            "postgres_changes",
            {
                event: "UPDATE",
                schema: "public",
                table: "wallet_transactions"
            },
            (payload) => {
                const updatedtx = payload.new;
                if (
                    updatedtx &&
                    pendingtopuptx?.id === updatedtx.id &&
                    updatedtx.payment_status === "cancelled"
                ) {
                    showpaymentstatus(
                        "Top-Up Cancelled",
                        "Transaction was cancelled on the ESP32 terminal.",
                        0
                    );
                    showmessage("Top-up cancelled on terminal.", true);
                    resetstudent();
                }
            }
        )
        .subscribe();
}

// ==================================================
// SEND QR TOP-UP TO ESP32 TERMINAL
// ==================================================

async function sendtopupqrtoterminal() {
    if (isloading) return;

    const amount = Number(getel("topupAmount")?.value || 0);

    if (!selectedstudent) {
        showmessage("Please detect or search a student first.", true);
        return;
    }

    if (!currentuser?.id) {
        showmessage("Staff session invalid. Please log in again.", true);
        return;
    }

    if (!Number.isFinite(amount) || amount < 1 || amount > 500) {
        showmessage("Please enter an amount between RM 1.00 and RM 500.00.", true);
        return;
    }

    const amountsen = tocents(amount);
    const refid = makereferenceid();

    isloading = true;
    updatetotals();

    try {
        await supabase
            .from("wallet_transactions")
            .update({ payment_status: "cancelled" })
            .eq("terminal_id", activeterminalid)
            .eq("payment_status", "pending");

        await supabase
            .from("pos_terminal_requests")
            .update({ status: "cancelled" })
            .eq("terminal_id", activeterminalid)
            .in("status", ["pending", "accepted"]);

        const cleanuid = selectedstudent.nfcUid
            ? selectedstudent.nfcUid.toUpperCase().replace(/[^0-9A-F]/g, "")
            : null;

        const { data, error } = await supabase
            .from("wallet_transactions")
            .insert({
                user_id: selectedstudent.id,
                nfc_uid: cleanuid,
                transaction_type: "topup_qr",
                amount_sen: amountsen,
                balance_before_sen: selectedstudent.balance_sen,
                balance_after_sen: selectedstudent.balance_sen,
                payment_status: "pending",
                reference_id: refid,
                operator_id: currentuser.id,
                terminal_id: activeterminalid
            })
            .select("*")
            .single();

        if (error) throw error;

        const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const { error: reqError } = await supabase
            .from("pos_terminal_requests")
            .insert({
                terminal_id: activeterminalid,
                transaction_id: `TOPUP-${data.id}`,
                amount_sen: amountsen,
                status: "pending",
                expires_at: expiresAt
            });

        if (reqError) throw reqError;

        settopupmethod("topup_qr");
        await applypendingtopup(data);
    } catch (error) {
        console.error("Send QR topup error:", error);
        showmessage(error.message || "Failed to display Top-Up QR on terminal.", true);
    } finally {
        isloading = false;
        updatetotals();
    }
}

// ==================================================
// CANCEL PENDING TOP-UP (WEB -> ESP32)
// ==================================================

async function cancelpendingtopup() {
    if (!pendingtopuptx?.id || isloading) {
        resetstudent();
        return;
    }

    isloading = true;
    updatetotals();

    try {
        const { error } = await supabase.rpc("cancel_pending_topup", {
            p_transaction_id: pendingtopuptx.id,
            p_operator_id: currentuser?.id || null
        });

        if (error) throw error;

        showpaymentstatus(
            "Top-Up Cancelled",
            "Pending top-up request has been cancelled.",
            0
        );
        showmessage("Top-up request cancelled.", true);
        resetstudent();
    } catch (error) {
        console.error("Cancel top-up error:", error);
        showmessage(error.message || "Failed to cancel top-up.", true);
    } finally {
        isloading = false;
        updatetotals();
    }
}

// ==================================================
// RECENT TOP-UPS (wallet_transactions)
// ==================================================

async function loadrecenttransactions() {
    const tbody = getel("recentTopupTableBody");
    if (!tbody) return;

    try {
        const { data: txs, error } = await supabase
            .from("wallet_transactions")
            .select("id, user_id, transaction_type, amount_sen, balance_after_sen, reference_id, created_at")
            .eq("payment_status", "completed")
            .in("transaction_type", ["topup_cash", "topup_qr"])
            .order("created_at", { ascending: false })
            .limit(10);

        if (error) throw error;

        tbody.replaceChildren();

        if (!txs || txs.length === 0) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = 6;
            cell.className = "empty";
            cell.textContent = "No top-up transactions yet.";
            row.appendChild(cell);
            tbody.appendChild(row);
            return;
        }

        const userids = [...new Set(txs.map(tx => tx.user_id).filter(Boolean))];
        let namemap = {};

        if (userids.length > 0) {
            const { data: usersdata } = await supabase
                .from("users")
                .select("id, name")
                .in("id", userids);

            namemap = Object.fromEntries((usersdata || []).map(u => [u.id, u.name]));
        }

        txs.forEach(tx => {
            const methodtag = tx.transaction_type === "topup_qr" ? " [QR]" : " [CASH]";
            const row = document.createElement("tr");
            row.append(
                createcell((tx.reference_id || tx.id) + methodtag),
                createcell(namemap[tx.user_id] || "Student"),
                createcell(tx.user_id),
                createcell(formatmoney(fromcents(tx.amount_sen))),
                createcell(formatmoney(fromcents(tx.balance_after_sen))),
                createcell(formatMalaysiaDateTime(tx.created_at))
            );
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error("Recent top-ups error:", error);
    }
}

// ==================================================
// CONFIRM TOP-UP (Terminal Pending ATAU Manual Counter)
// ==================================================

async function confirmcashreload() {
    if (isloading) return;

    const amountinput = getel("topupAmount");
    const confirmbutton = getel("confirmTopupBtn");
    const amount = Number(amountinput?.value || 0);

    if (!selectedstudent) {
        showmessage("Please detect or search a student first.", true);
        return;
    }

    if (!currentuser?.id) {
        showmessage("Staff session invalid. Please log in again.", true);
        return;
    }

    if (!Number.isFinite(amount) || amount < 1 || amount > 500) {
        showmessage("Please enter an amount between RM 1.00 and RM 500.00.", true);
        return;
    }

    const amountsen = tocents(amount);
    const cleanuid = selectedstudent.nfcUid
        ? selectedstudent.nfcUid.toUpperCase().replace(/[^0-9A-F]/g, "")
        : null;

    isloading = true;
    updatetotals();
    if (confirmbutton) confirmbutton.textContent = "Processing Top-Up...";

    showpaymentstatus(
        "Processing Top-Up...",
        `Crediting ${formatmoney(amount)} to ${selectedstudent.name} (${selectedstudent.id})...`,
        amount
    );

    try {
        let newbalancesen = 0;
        let refid = "";

        if (pendingtopuptx?.id) {
            const { data, error } = await supabase.rpc("confirm_pending_topup", {
                p_transaction_id: pendingtopuptx.id,
                p_operator_id: currentuser.id
            });

            if (error) throw error;

            newbalancesen = data?.balance_after_sen ?? (selectedstudent.balance_sen + amountsen);
            refid = pendingtopuptx.reference_id || pendingtopuptx.id;
            pendingtopuptx = null;
        } else {
            refid = makereferenceid();
            const { data, error } = await supabase.rpc("process_wallet_transaction", {
                p_user_id: selectedstudent.id,
                p_transaction_type: selectedtopupmethod,
                p_amount_sen: amountsen,
                p_reference_id: refid,
                p_operator_id: currentuser.id,
                p_terminal_id: activeterminalid
            });

            if (error) throw error;

            if (cleanuid) {
                await supabase
                    .from("wallet_transactions")
                    .update({ nfc_uid: cleanuid })
                    .eq("reference_id", refid);

                await supabase
                    .from("wallets")
                    .update({ nfc_uid: cleanuid })
                    .eq("user_id", selectedstudent.id);
            }

            newbalancesen = data?.balance_after_sen ?? (selectedstudent.balance_sen + amountsen);
        }

        const studentname = selectedstudent.name;

        showpaymentstatus(
            "Top-Up Completed",
            `Added ${formatmoney(amount)} to ${studentname}. New Balance: ${formatmoney(fromcents(newbalancesen))} (Ref: ${refid})`,
            amount
        );

        showmessage(`Top-up successful! New balance: ${formatmoney(fromcents(newbalancesen))}`);
        resetstudent();
        await loadrecenttransactions();
    } catch (error) {
        console.error("Top-up error:", error);
        showpaymentstatus(
            "Top-Up Failed",
            error.message || "Unable to complete top-up transaction.",
            amount
        );
        showmessage(error.message || "Top-up failed.", true);
    } finally {
        isloading = false;
        updatetotals();
    }
}

// ==================================================
// EVENT LISTENERS & INIT
// ==================================================

document.querySelectorAll("[data-amount]").forEach(button => {
    button.addEventListener("click", () => {
        if (!selectedstudent || pendingtopuptx || isloading) return;
        const amountinput = getel("topupAmount");
        if (amountinput) {
            amountinput.value = button.dataset.amount;
            updatetotals();
        }
    });
});

document.querySelectorAll("[data-topup-method]").forEach(button => {
    button.addEventListener("click", () => {
        if (pendingtopuptx || isloading) return;
        settopupmethod(button.dataset.topupMethod);
    });
});

getel("topupAmount")?.addEventListener("input", updatetotals);
getel("sendTopupQrBtn")?.addEventListener("click", sendtopupqrtoterminal);
getel("confirmTopupBtn")?.addEventListener("click", confirmcashreload);
getel("cancelTopupBtn")?.addEventListener("click", cancelpendingtopup);
getel("resetStudentBtn")?.addEventListener("click", cancelpendingtopup);

getel("studentSearchBtn")?.addEventListener("click", () => {
    findstudent(getel("studentSearchInput")?.value);
});

getel("studentSearchInput")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        findstudent(getel("studentSearchInput")?.value);
    }
});

async function inittopup() {
    updatedate();
    resetstudent();
    settopupmethod("topup_cash");
    showpaymentstatus(
        "Ready for Top-Up",
        "Verify the cash or QR payment received from the student, then click Confirm Top-Up."
    );

    const isauthorized = await loadoperator();
    if (!isauthorized) return;

    subscribependingtopups();

    await Promise.all([
        checkterminal(),
        checkpendingtopup(),
        loadrecenttransactions()
    ]);
}

inittopup();

