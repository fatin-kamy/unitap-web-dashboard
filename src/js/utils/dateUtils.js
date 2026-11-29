// utils/dateUtils.js

export function getMalaysiaTimestamp() {
    const klTime = new Date().toLocaleString("sv-SE", {
        timeZone: "Asia/Kuala_Lumpur"
    });
    return `${klTime.replace(" ", "T")}+08:00`;
}

export function parseMalaysiaDate(dateInput) {
    if (dateInput === null || dateInput === undefined || dateInput === "") {
        return null;
    }

    if (dateInput instanceof Date) {
        return Number.isNaN(dateInput.getTime()) ? null : dateInput;
    }

    if (typeof dateInput === "number") {
        const ms = dateInput < 1e12 ? dateInput * 1000 : dateInput;
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof dateInput === "string") {
        const trimmed = dateInput.trim();
        if (!trimmed) return null;

        if (/^\d+$/.test(trimmed)) {
            const num = Number(trimmed);
            const ms = num < 1e12 ? num * 1000 : num;
            const d = new Date(ms);
            return Number.isNaN(d.getTime()) ? null : d;
        }

        let normalized = trimmed.replace(" ", "T");

        // Jika ada offset +/-HH:MM atau +/-HHMM atau Z, terus parse
        const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
        if (!hasExplicitTz && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(normalized)) {
            // Kebanyakan timestamp DB Supabase tanpa offset disimpan sebagai UTC
            normalized += "Z";
        }

        const parsed = new Date(normalized);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    return null;
}

export function formatMalaysiaDate(dateInput) {
    const date = parseMalaysiaDate(dateInput);
    if (!date) return "—";

    return date.toLocaleDateString("en-MY", {
        timeZone: "Asia/Kuala_Lumpur",
        day: "2-digit",
        month: "short",
        year: "numeric"
    });
}

export function formatMalaysiaTime(dateInput) {
    const date = parseMalaysiaDate(dateInput);
    if (!date) return "—";

    return date.toLocaleTimeString("en-MY", {
        timeZone: "Asia/Kuala_Lumpur",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
    });
}

export function formatMalaysiaDateTime(dateInput) {
    const date = parseMalaysiaDate(dateInput);
    if (!date) return "—";

    return date.toLocaleString("en-MY", {
        timeZone: "Asia/Kuala_Lumpur",
        dateStyle: "short",
        timeStyle: "short"
    });
}

export function getMalaysiaDateKey(dateInput) {
    const date = parseMalaysiaDate(dateInput);
    if (!date) return "";

    return date.toLocaleDateString("sv-SE", {
        timeZone: "Asia/Kuala_Lumpur"
    });
}

export function getMalaysiaHeaderDate() {
    return new Date().toLocaleDateString("ms-MY", {
        timeZone: "Asia/Kuala_Lumpur",
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric"
    });
}