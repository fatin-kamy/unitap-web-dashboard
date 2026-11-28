const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { setGlobalOptions } = require("firebase-functions");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const bcrypt = require("bcryptjs");


// ========================================
// Firebase Admin
// ========================================

initializeApp();

const db = getFirestore();
const auth = getAuth();


// ========================================
// Global Options
// ========================================

setGlobalOptions({
    maxInstances: 10,
    region: "asia-southeast1"
});


// ========================================
// Verify PIN
// ========================================

exports.verifyPin = onCall(
    async (request) => {

        const data = request.data || {};

        const role = data.role;
        const pin = data.pin;


        // ====================================
        // Validate Role
        // ====================================

        if (
            role !== "admin" &&
            role !== "staff"
        ) {

            throw new HttpsError(
                "invalid-argument",
                "Invalid role."
            );

        }


        // ====================================
        // Validate PIN
        // ====================================

        if (
            typeof pin !== "string" ||
            !/^\d{6}$/.test(pin)
        ) {

            throw new HttpsError(
                "invalid-argument",
                "PIN must contain 6 digits."
            );

        }


        // ====================================
        // Find Active User
        // ====================================

        const snapshot = await db
            .collection("users")
            .where("role", "==", role)
            .where("status", "==", "active")
            .get();


        if (snapshot.empty) {

            throw new HttpsError(
                "not-found",
                "Account not found."
            );

        }


        // ====================================
        // Check PIN
        // ====================================

        for (const document of snapshot.docs) {

            const user = document.data();


            if (!user.pinHash) {
                continue;
            }


            const validPin =
                await bcrypt.compare(
                    pin,
                    user.pinHash
                );


            if (!validPin) {
                continue;
            }


            // ====================================
            // Create Firebase Custom Token
            // ====================================

            const customToken =
                await auth.createCustomToken(
                    document.id,
                    {
                        role: user.role
                    }
                );


            return {
                success: true,
                token: customToken,
                role: user.role

            };

        }


        // ====================================
        // Invalid PIN
        // ====================================

        throw new HttpsError(
            "unauthenticated",
            "Invalid PIN."
        );

    }
);