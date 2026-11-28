// utils/dateUtils.js

export function getMalaysiaTimestamp() {
    const klTime = new Date().toLocaleString("sv-SE", {
        timeZone: "Asia/Kuala_Lumpur"
    });
    return `${klTime.replace(" ", "T")}+08:00`;
}

export function parseMalaysiaDate(dateInput) {
    if (!dateInput) return null;
    if (dateInput instanceof Date) return dateInput;
    if (typeof dateInput === "number") return new Date(dateInput);

    if (typeof dateInput === "string") {
        let normalized = dateInput.trim().replace(" ", "T");

        const hasTimezone = /(Z|[+-]\d{2}:?\d{2})$/i.test(normalized);
        if (!hasTimezone) {
            normalized += "+08:00";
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