import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from dotenv import load_dotenv
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LinearRegression
from supabase import create_client

folder = Path(__file__).resolve().parent
load_dotenv(folder / ".env")

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SERVICE_KEY")
if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("Supabase credentials missing in ai-model/.env")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
MYT = "Asia/Kuala_Lumpur"


def to_myt(series):
    if series is None:
        return pd.Series(dtype="datetime64[ns, Asia/Kuala_Lumpur]")
    return pd.to_datetime(series, utc=True, errors="coerce").dt.tz_convert(MYT)


def fetch_all_data():
    try:
        tx = (
            supabase.table("pos_transactions")
            .select("*")
            .order("timestamp", desc=False)
            .limit(2000)
            .execute()
            .data
            or []
        )
    except Exception as e:
        print(f"Amaran: gagal membaca pos_transactions ({e}).")
        tx = []

    try:
        prod = (
            supabase.table("products")
            .select("*")
            .eq("isActive", True)
            .execute()
            .data
            or []
        )
    except Exception as e:
        print(f"Amaran: gagal membaca products ({e}).")
        prod = []

    try:
        acc = (
            supabase.table("access_logs")
            .select("*")
            .order("timestamp", desc=False)
            .limit(1000)
            .execute()
            .data
            or []
        )
    except Exception as e:
        print(f"Amaran: gagal membaca access_logs ({e}).")
        acc = []

    try:
        fp_maps = (
            supabase.table("terminal_fingerprint_mappings")
            .select("user_id, terminal_id, fingerprint_id, mapping_role, status")
            .eq("status", "active")
            .execute()
            .data
            or []
        )
    except Exception as e:
        print(f"Amaran: gagal membaca terminal_fingerprint_mappings ({e}).")
        fp_maps = []

    try:
        users_rows = (
            supabase.table("users")
            .select("id, name, role, staffId")
            .execute()
            .data
            or []
        )
    except Exception as e:
        print(f"Amaran: gagal membaca users ({e}).")
        users_rows = []

    return (
        pd.DataFrame(tx),
        pd.DataFrame(prod),
        pd.DataFrame(acc),
        pd.DataFrame(fp_maps),
        pd.DataFrame(users_rows),
    )


def _build_staff_fp_lookup(df_fp_maps, df_users):
    user_map = {}
    if df_users is not None and not df_users.empty:
        for _, u in df_users.iterrows():
            uid_key = str(u.get("id") or "").strip()
            if uid_key:
                user_map[uid_key] = {
                    "name": str(u.get("name") or "").strip(),
                    "role": str(u.get("role") or "").strip().lower(),
                    "staffId": str(u.get("staffId") or "").strip(),
                }

    staff_slot_map = {}
    excluded_slots = set()

    if df_fp_maps is not None and not df_fp_maps.empty:
        for _, m in df_fp_maps.iterrows():
            fp_raw = m.get("fingerprint_id")
            if pd.isna(fp_raw):
                continue
            slot = int(fp_raw)
            term = str(m.get("terminal_id") or "").strip()
            uid_key = str(m.get("user_id") or "").strip()
            user_info = user_map.get(uid_key, {})

            role = str(m.get("mapping_role") or "").strip().lower()
            if not role:
                role = user_info.get("role", "")

            if role in ("admin", "seller"):
                excluded_slots.add((term, slot))
                excluded_slots.add(("", slot))
                continue

            if role == "staff" or user_info.get("role") == "staff":
                label = (
                    user_info.get("name")
                    or user_info.get("staffId")
                    or uid_key
                    or f"FP #{slot}"
                )
                staff_slot_map[(term, slot)] = label
                staff_slot_map.setdefault(("", slot), label)

    return staff_slot_map, excluded_slots


# 1. ANOMALI TRANSAKSI (SIMPAN YANG PELIK SAHAJA)
def run_transaction_anomaly(df_tx):
    if df_tx is None or df_tx.empty or len(df_tx) < 5:
        print("Info: pos_transactions kosong atau kurang daripada 5 baris; anomali transaksi dilangkau.")
        return []

    if "timestamp" not in df_tx.columns:
        print("Info: tiada lajur 'timestamp' pada pos_transactions; anomali transaksi dilangkau.")
        return []

    df = df_tx.copy()
    raw_amount = df["amount"] if "amount" in df.columns else pd.Series(0, index=df.index)
    raw_qty = df["quantity"] if "quantity" in df.columns else pd.Series(1, index=df.index)

    df["amount"] = pd.to_numeric(raw_amount, errors="coerce").fillna(0.0)
    df["quantity"] = pd.to_numeric(raw_qty, errors="coerce").fillna(1.0)
    df["myt_ts"] = to_myt(df["timestamp"])
    df = df.dropna(subset=["myt_ts"]).copy()

    if len(df) < 5:
        print("Info: data transaksi sah kurang daripada 5 baris selepas tapis masa.")
        return []

    df["hour"] = df["myt_ts"].dt.hour
    n_est = min(100, len(df))
    contamination = min(0.08, max(0.01, 1.0 / len(df)))

    model = IsolationForest(n_estimators=n_est, contamination=contamination, random_state=42)
    features = df[["amount", "quantity", "hour"]]
    df["pred"] = model.fit_predict(features)
    df["score"] = model.decision_function(features)

    try:
        joblib.dump(model, folder / "unitap_transaction_model.joblib")
    except Exception as e:
        print(f"Amaran: gagal menyimpan model .joblib ({e}).")

    now_iso = datetime.now(timezone.utc).isoformat()
    records = []

    anomalies = df[df["pred"] == -1]
    for idx, row in anomalies.iterrows():
        tx_ref = str(row.get("transactionId") or row.get("id") or f"TX-{idx}")
        seller = str(row.get("sellerId") or "KOPERASI")
        pay_method = str(row.get("paymentMethod") or "NFC")
        myt_str = row["myt_ts"].strftime("%d %b %Y, %I:%M %p")

        records.append({
            "transaction_id": tx_ref,
            "sellerId": seller,
            "category": "transaction_anomaly",
            "severity": "warning",
            "title": f"Transaksi Luar Biasa: RM {float(row['amount']):.2f}",
            "summary": f"{seller} • {pay_method} pada {myt_str} ({int(float(row['quantity']))} unit)",
            "amount": float(row["amount"]),
            "prediction": -1,
            "anomaly_score": float(row["score"]),
            "anomaly_flag": True,
            "analyzed_at": now_iso,
        })
    return records


# 2. RAMALAN STOK KOPERASI (LINEAR REGRESSION)
def run_inventory_prediction(df_tx, df_prod):
    if df_prod is None or df_prod.empty:
        print("Info: jadual products kosong; ramalan stok dilangkau.")
        return []

    burn_map = {}
    if (
        df_tx is not None
        and not df_tx.empty
        and "item" in df_tx.columns
        and "timestamp" in df_tx.columns
    ):
        tx = df_tx.dropna(subset=["item", "timestamp"]).copy()
        tx["myt_ts"] = to_myt(tx["timestamp"])
        tx = tx.dropna(subset=["myt_ts"]).copy()

        if not tx.empty:
            tx["date"] = tx["myt_ts"].dt.date
            raw_qty = tx["quantity"] if "quantity" in tx.columns else pd.Series(1, index=tx.index)
            tx["qty"] = pd.to_numeric(raw_qty, errors="coerce").fillna(1.0)

            for item, grp in tx.groupby("item"):
                item_key = str(item).strip().lower()
                if not item_key:
                    continue
                daily = grp.groupby("date")["qty"].sum().reset_index().sort_values("date")
                if len(daily) >= 2:
                    x_vals = np.arange(len(daily)).reshape(-1, 1)
                    y_vals = daily["qty"].to_numpy(dtype=float)
                    reg = LinearRegression().fit(x_vals, y_vals)
                    pred_next = float(reg.predict([[len(daily)]])[0])
                    rate = max(pred_next, float(daily["qty"].mean()), 0.0)
                else:
                    rate = max(float(daily["qty"].mean()), 0.0)
                burn_map[item_key] = round(rate, 2)

    now_iso = datetime.now(timezone.utc).isoformat()
    today_myt = pd.Timestamp.now(tz=MYT).strftime("%Y-%m-%d")
    records = []

    for idx, prod in df_prod.iterrows():
        name = str(prod.get("productName") or f"Produk-{idx}")
        stock_val = pd.to_numeric(prod.get("stockQuantity"), errors="coerce")
        min_val = pd.to_numeric(prod.get("minStockLevel"), errors="coerce")
        price_val = pd.to_numeric(prod.get("sellingPrice"), errors="coerce")

        stock = int(0 if pd.isna(stock_val) else stock_val)
        min_stock = int(5 if pd.isna(min_val) else min_val)
        price = float(0.0 if pd.isna(price_val) else price_val)

        rate = burn_map.get(name.strip().lower(), 1.0)
        days_left = round(stock / rate, 1) if rate > 0 else 999.0

        if stock <= 0:
            sev, title = "critical", f"Stok Habis: {name}"
            summary = f"Baki 0 unit (purata jualan {rate}/hari). Perlu restock segera."
        elif stock <= min_stock or days_left <= 2.0:
            sev, title = "warning", f"Stok Rendah: {name} (Baki {stock})"
            summary = f"Dijangka habis dalam {days_left} hari (~{rate} unit/hari)."
        else:
            continue

        prod_id = str(prod.get("id") or idx)
        records.append({
            "transaction_id": f"INV-{prod_id}-{today_myt}",
            "sellerId": str(prod.get("sellerId") or "KOPERASI"),
            "category": "inventory_alert",
            "severity": sev,
            "title": title,
            "summary": summary,
            "amount": price,
            "prediction": -1,
            "anomaly_score": -float(days_left),
            "anomaly_flag": True,
            "analyzed_at": now_iso,
        })
    return records


# 3. AUDIT AKSES BILIK PENTADBIRAN (LUAR WAKTU KERJA / DENIED SAHAJA)
def run_access_audit(df_acc, df_fp_maps=None, df_users=None):
    if df_acc is None or df_acc.empty:
        print("Info: jadual access_logs kosong; audit akses dilangkau.")
        return []

    if "timestamp" not in df_acc.columns:
        print("Info: tiada lajur 'timestamp' pada access_logs; audit akses dilangkau.")
        return []

    df = df_acc.copy()
    df["myt_ts"] = to_myt(df["timestamp"])
    df = df.dropna(subset=["myt_ts"]).copy()

    if df.empty:
        print("Info: tiada rekod access_logs dengan timestamp sah.")
        return []

    df["hour"] = df["myt_ts"].dt.hour
    df["dow"] = df["myt_ts"].dt.day_of_week

    staff_slot_map, excluded_slots = _build_staff_fp_lookup(df_fp_maps, df_users)

    now_iso = datetime.now(timezone.utc).isoformat()
    today_myt = pd.Timestamp.now(tz=MYT).strftime("%Y-%m-%d")
    records = []

    if "uid" in df.columns:
        uid_counts = df["uid"].dropna().astype(str).str.strip()
        uid_counts = uid_counts[uid_counts != ""].value_counts()
    else:
        uid_counts = pd.Series(dtype="int64")

    hour_modes = df["hour"].mode()
    peak_hour = int(hour_modes.iloc[0]) if not hour_modes.empty else 0

    if not uid_counts.empty:
        top_uid = str(uid_counts.index[0])
        top_count = int(uid_counts.iloc[0])
        summary_text = (
            f"Pengguna paling kerap: {top_uid} ({top_count} kali) | "
            f"Waktu puncak: jam {peak_hour:02d}:00 MYT."
        )
        summary_amount = float(top_count)
    else:
        summary_text = f"Jumlah log akses: {len(df)} | Waktu puncak: jam {peak_hour:02d}:00 MYT."
        summary_amount = float(len(df))

    records.append({
        "transaction_id": f"ACCESS-SUMMARY-{today_myt}",
        "sellerId": "ADMIN_ROOM",
        "category": "access_audit",
        "severity": "info",
        "title": "Ringkasan Akses Bilik Pentadbiran",
        "summary": summary_text,
        "amount": summary_amount,
        "prediction": 1,
        "anomaly_score": 0.0,
        "anomaly_flag": False,
        "analyzed_at": now_iso,
    })

    for idx, row in df.iterrows():
        uid_val = str(row.get("uid") or "TIDAK_DIKETAHUI").strip()
        term_val = str(row.get("terminal_id") or "ADMIN_ROOM").strip()
        fp_match = re.match(r"^FP:(\d+)$", uid_val, re.IGNORECASE)

        actor_label = uid_val
        if fp_match:
            slot_num = int(fp_match.group(1))
            if (term_val, slot_num) in excluded_slots or ("", slot_num) in excluded_slots:
                continue
            staff_name = staff_slot_map.get((term_val, slot_num)) or staff_slot_map.get(("", slot_num))
            actor_label = f"Staf {staff_name} (FP #{slot_num})" if staff_name else f"Staf FP #{slot_num}"

        is_weekend = bool(row["dow"] >= 5)
        is_off_hour = bool((row["hour"] < 7) or (row["hour"] >= 18))
        result_val = str(row.get("result") or "").strip()
        is_denied = result_val.lower() not in ["granted", "allowed", "success"]

        if is_weekend or is_off_hour or is_denied:
            myt_str = row["myt_ts"].strftime("%d %b %Y, %I:%M %p")
            if is_denied:
                title = f"Akses Ditolak: {actor_label}"
            elif is_weekend:
                title = f"Akses Hujung Minggu: {actor_label}"
            else:
                title = f"Akses Luar Waktu Kerja: {actor_label}"

            row_id = str(row.get("id") or idx)
            records.append({
                "transaction_id": f"ACCESS-ALERT-{row_id}",
                "sellerId": term_val,
                "category": "access_audit",
                "severity": "critical" if is_denied else "warning",
                "title": title,
                "summary": f"Terminal: {term_val} | Masa: {myt_str} | Status: {result_val or 'unknown'}",
                "amount": 1.0,
                "prediction": -1,
                "anomaly_score": -0.8 if is_denied else -0.5,
                "anomaly_flag": True,
                "analyzed_at": now_iso,
            })
    return records


# 4. RINGKASAN HARIAN, MINGGUAN & BULANAN KOPERASI
def run_summaries(df_tx):
    if df_tx is None or df_tx.empty or "timestamp" not in df_tx.columns:
        print("Info: pos_transactions kosong atau tiada timestamp; ringkasan dilangkau.")
        return []

    df = df_tx.copy()
    raw_amount = df["amount"] if "amount" in df.columns else pd.Series(0, index=df.index)
    df["amount"] = pd.to_numeric(raw_amount, errors="coerce").fillna(0.0)
    df["myt_ts"] = to_myt(df["timestamp"])
    df = df.dropna(subset=["myt_ts"]).copy()

    if df.empty:
        print("Info: tiada transaksi dengan timestamp sah untuk ringkasan.")
        return []

    df["week"] = df["myt_ts"].dt.strftime("%G-W%V")
    df["month"] = df["myt_ts"].dt.strftime("%Y-%m")
    df["hour"] = df["myt_ts"].dt.hour

    now_myt = pd.Timestamp.now(tz=MYT)
    curr_week = now_myt.strftime("%G-W%V")
    curr_month = now_myt.strftime("%Y-%m")
    today_myt = now_myt.strftime("%Y-%m-%d")
    now_iso = datetime.now(timezone.utc).isoformat()
    records = []

    seller_series = (
        df["sellerId"].fillna("KOPERASI").astype(str).replace("", "KOPERASI")
        if "sellerId" in df.columns
        else pd.Series("KOPERASI", index=df.index)
    )

    for seller, grp in df.groupby(seller_series):
        hour_modes = grp["hour"].mode()
        peak_hr = int(hour_modes.iloc[0]) if not hour_modes.empty else 0

        if "item" in grp.columns:
            items_clean = grp["item"].dropna().astype(str).str.strip()
            items_clean = items_clean[items_clean != ""]
            item_modes = items_clean.mode()
            top_item = str(item_modes.iloc[0]) if not item_modes.empty else "-"
        else:
            top_item = "-"

        avg_amt = float(grp["amount"].mean()) if not grp.empty else 0.0
        total_amt = float(grp["amount"].sum())

        # Ringkasan Harian
        records.append({
            "transaction_id": f"DAILY-{seller}-{today_myt}",
            "sellerId": str(seller),
            "category": "sales_summary",
            "severity": "info",
            "title": f"Insight Harian ({seller})",
            "summary": (
                f"Waktu puncak: {peak_hr:02d}:00 MYT | "
                f"Item terlaris: {top_item} | "
                f"Purata belian: RM {avg_amt:.2f}"
            ),
            "amount": total_amt,
            "prediction": 1,
            "anomaly_score": 0.0,
            "anomaly_flag": False,
            "analyzed_at": now_iso,
        })

        # Laporan Mingguan
        w_grp = grp[grp["week"] == curr_week]
        if not w_grp.empty:
            records.append({
                "transaction_id": f"WEEKLY-{seller}-{curr_week}",
                "sellerId": str(seller),
                "category": "weekly_review",
                "severity": "info",
                "title": f"Laporan Mingguan ({curr_week}) — {seller}",
                "summary": (
                    f"Jualan: RM {float(w_grp['amount'].sum()):.2f} "
                    f"({len(w_grp)} transaksi) | Item terlaris: {top_item}"
                ),
                "amount": float(w_grp["amount"].sum()),
                "prediction": 1,
                "anomaly_score": 0.0,
                "anomaly_flag": False,
                "analyzed_at": now_iso,
            })

        # Laporan Bulanan
        m_grp = grp[grp["month"] == curr_month]
        if not m_grp.empty:
            m_avg = float(m_grp["amount"].mean()) if not m_grp.empty else 0.0
            records.append({
                "transaction_id": f"MONTHLY-{seller}-{curr_month}",
                "sellerId": str(seller),
                "category": "monthly_review",
                "severity": "info",
                "title": f"Laporan Bulanan ({curr_month}) — {seller}",
                "summary": (
                    f"Jualan: RM {float(m_grp['amount'].sum()):.2f} "
                    f"({len(m_grp)} transaksi) | Purata: RM {m_avg:.2f}"
                ),
                "amount": float(m_grp["amount"].sum()),
                "prediction": 1,
                "anomaly_score": 0.0,
                "anomaly_flag": False,
                "analyzed_at": now_iso,
            })
    return records


def main():
    cutoff_7d = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    try:
        (
            supabase.table("ai_monitoring_results")
            .delete()
            .lt("analyzed_at", cutoff_7d)
            .not_.in_("category", ["weekly_review", "monthly_review"])
            .execute()
        )
    except Exception as e:
        print(f"Amaran: gagal membersihkan rekod lama ai_monitoring_results ({e}).")

    df_tx, df_prod, df_acc, df_fp_maps, df_users = fetch_all_data()
    all_results = (
        run_transaction_anomaly(df_tx)
        + run_inventory_prediction(df_tx, df_prod)
        + run_access_audit(df_acc, df_fp_maps, df_users)
        + run_summaries(df_tx)
    )

    if all_results:
        try:
            (
                supabase.table("ai_monitoring_results")
                .upsert(all_results, on_conflict="transaction_id")
                .execute()
            )
            print(f"BERJAYA: {len(all_results)} rekod ringkas AI disimpan.")
        except Exception as e:
            print(f"RALAT: gagal menyimpan hasil ke ai_monitoring_results ({e}).")
            raise
    else:
        print("Tiada amaran atau ringkasan baharu untuk disimpan.")


if __name__ == "__main__":
    main()