
const admin = require("firebase-admin");

// Gunakan credentials Admin SDK dalam persekitaran
// yang dipercayai sahaja.
admin.initializeApp({
  credential: admin.credential.applicationDefault(),
});

const db = admin.firestore();

const OLD_UID = "MASUKKAN_UID_LAMA";
const NEW_UID = "MASUKKAN_UID_BARU";

// true = semak sahaja, tak ubah data
// false = jalankan migrasi sebenar
const DRY_RUN = true;

async function migrateCollection(collectionName) {
  const snapshot = await db
    .collection(collectionName)
    .where("sellerId", "==", OLD_UID)
    .get();

  console.log(
    `${collectionName}: ${snapshot.size} dokumen ditemui`
  );

  if (DRY_RUN) {
    snapshot.docs.forEach((doc) => {
      console.log("Preview:", doc.ref.path);
    });
    return;
  }

  // Firestore batch terhad kepada 500 operasi.
  for (let i = 0; i < snapshot.docs.length; i += 400) {
    const batch = db.batch();
    const docs = snapshot.docs.slice(i, i + 400);

    docs.forEach((doc) => {
      batch.update(doc.ref, { sellerId: NEW_UID });
    });

    await batch.commit();
    console.log(`Dikemas kini: ${docs.length}`);
  }
}

async function main() {
  if (!OLD_UID || !NEW_UID || OLD_UID === NEW_UID ||
      OLD_UID.includes("MASUKKAN_")) {
    throw new Error("Sila tetapkan UID lama dan UID baru dengan betul.");
  }

  await migrateCollection("products");
  await migrateCollection("transactions");

  console.log(
    DRY_RUN ? "SEMAKAN SELESAI — TIADA DATA DIUBAH"
            : "MIGRASI SELESAI"
  );
}

main().catch(console.error);
