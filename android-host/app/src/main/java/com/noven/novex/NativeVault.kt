package com.noven.novex

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Crash-safe SQLite WAL transactional vault stored under Android private `context.filesDir`
 * (via SQLiteOpenHelper database path). Immune to WebView cache eviction, bounded only by
 * device storage, with indexed key listing (never loads large values into JVM heap).
 */
internal class NativeVault(context: Context, private val bundles: StageBundleStore) {
    private val helper = VaultDbHelper(context.applicationContext)
    private val io = Executors.newSingleThreadExecutor { r ->
        Thread(r, "novex-native-vault").apply { isDaemon = true }
    }

    fun executeAsync(requestJson: String, onResult: (String) -> Unit) {
        io.execute {
            val response = try {
                handleRequest(requestJson)
            } catch (err: Throwable) {
                errResp("", err.message ?: "vault_fatal_error")
            }
            onResult(response)
        }
    }

    fun close() {
        io.execute {
            try {
                helper.close()
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    private fun handleRequest(raw: String): String {
        var reqId = ""
        return try {
            val req = JSONObject(raw)
            reqId = req.optString("reqId", "")
            val op = req.optString("op", "")
            when (op) {
                "ping" -> okResp(reqId, JSONObject().put("version", 2))
                "loadManifest" -> handleLoadManifest(reqId, req.optString("metaKey", "meta"))
                "loadAll" -> handleLoadAll(reqId, req.optString("metaKey", "meta"))
                "commitBatch" -> handleCommitBatch(reqId, req)
                "kvGet" -> handleKvGet(reqId, req.optString("bucket", ""), req.optString("key", ""))
                "kvSet" -> handleKvSet(reqId, req.optString("bucket", ""), req.optString("key", ""), req.optString("val", ""))
                "kvDelete" -> handleKvDelete(reqId, req.optString("bucket", ""), req.optString("key", ""))
                "kvListKeys" -> handleKvListKeys(reqId, req.optString("bucket", ""), req.optString("prefix", ""))
                "kvClearPrefix" -> handleKvClearPrefix(reqId, req.optString("bucket", ""), req.optString("prefix", ""))
                "kvReplaceAll" -> handleKvReplaceAll(reqId, req.optString("bucket", ""), req.optJSONArray("entries"))
                "clearAll" -> handleClearAll(reqId)
                "bundleUploadBegin" -> okResp(reqId, bundles.uploadBegin(req.optString("preferredId", "").ifEmpty { null }))
                "bundleUploadChunk" -> okResp(reqId, bundles.uploadChunk(req.optString("uploadId", ""), req.optInt("seq", -1), req.optString("base64", "")))
                "bundleUploadCommit" -> okResp(reqId, bundles.uploadCommit(req.optString("uploadId", "")))
                "bundleDelete" -> okResp(reqId, bundles.deleteBundle(req.optString("bundleId", "")))
                else -> errResp(reqId, "unsupported_op:$op")
            }
        } catch (err: Throwable) {
            errResp(reqId, err.message ?: err.javaClass.simpleName)
        }
    }

    /**
     * Reads a single value safely even when it exceeds Android's 2MB SQLite CursorWindow limit
     * by slicing values > 250,000 chars via SQLite 1-based `substr(val, offset, chunkSize)`.
     */
    private fun readSingleVal(db: SQLiteDatabase, bucket: String, key: String): String? {
        var charLen = -1
        db.rawQuery(
            "SELECT length(val) FROM vault_kv WHERE bucket = ? AND k = ?",
            arrayOf(bucket, key),
        ).use { cur ->
            if (cur.moveToFirst()) charLen = cur.getInt(0)
        }
        if (charLen < 0) return null
        if (charLen <= SAFE_CHUNK_CHARS) {
            db.rawQuery(
                "SELECT val FROM vault_kv WHERE bucket = ? AND k = ?",
                arrayOf(bucket, key),
            ).use { cur ->
                return if (cur.moveToFirst()) cur.getString(0) else null
            }
        }
        val sb = StringBuilder(charLen)
        var offset = 1
        while (offset <= charLen) {
            db.rawQuery(
                "SELECT substr(val, ?, ?) FROM vault_kv WHERE bucket = ? AND k = ?",
                arrayOf(offset.toString(), SAFE_CHUNK_CHARS.toString(), bucket, key),
            ).use { cur ->
                if (cur.moveToFirst()) {
                    val part = cur.getString(0)
                    if (part != null) sb.append(part)
                }
            }
            offset += SAFE_CHUNK_CHARS
        }
        return sb.toString()
    }

    private fun readBucketEntries(db: SQLiteDatabase, bucket: String): JSONArray {
        val keys = ArrayList<Pair<String, Int>>()
        db.rawQuery(
            "SELECT k, length(val) FROM vault_kv WHERE bucket = ?",
            arrayOf(bucket),
        ).use { cur ->
            while (cur.moveToNext()) {
                keys.add(cur.getString(0) to cur.getInt(1))
            }
        }
        val out = JSONArray()
        for ((k, charLen) in keys) {
            val v = if (charLen <= SAFE_CHUNK_CHARS) {
                var direct: String? = null
                db.rawQuery(
                    "SELECT val FROM vault_kv WHERE bucket = ? AND k = ?",
                    arrayOf(bucket, k),
                ).use { cur ->
                    if (cur.moveToFirst()) direct = cur.getString(0)
                }
                direct
            } else {
                readSingleVal(db, bucket, k)
            }
            if (v != null) out.put(JSONObject().put("k", k).put("v", v))
        }
        return out
    }

    /**
     * Lightweight startup manifest: returns only `meta` plus key lists for `sessions` and `cards`
     * so the web side can pull records one-by-one without allocating one giant multi-MB JSON blob.
     */
    private fun handleLoadManifest(reqId: String, metaKey: String): String {
        val db = helper.readableDatabase
        db.beginTransactionNonExclusive()
        try {
            val metaJson = readSingleVal(db, "meta", metaKey)
            if (metaJson == null) {
                if (hasCardRows(db)) return errResp(reqId, "Missing metadata for saved cards")
                db.setTransactionSuccessful()
                return okResp(reqId, JSONObject().put("found", false))
            }
            val sessionKeys = JSONArray()
            db.rawQuery("SELECT k FROM vault_kv WHERE bucket = ? ORDER BY k ASC", arrayOf("sessions")).use { cur ->
                while (cur.moveToNext()) sessionKeys.put(cur.getString(0))
            }
            val cardKeys = JSONArray()
            db.rawQuery("SELECT k FROM vault_kv WHERE bucket = ? ORDER BY k ASC", arrayOf("cards")).use { cur ->
                while (cur.moveToNext()) cardKeys.put(cur.getString(0))
            }
            db.setTransactionSuccessful()
            return okResp(
                reqId,
                JSONObject()
                    .put("found", true)
                    .put("meta", metaJson)
                    .put("sessionKeys", sessionKeys)
                    .put("cardKeys", cardKeys),
            )
        } finally {
            db.endTransaction()
        }
    }

    private fun handleLoadAll(reqId: String, metaKey: String): String {
        val db = helper.readableDatabase
        db.beginTransactionNonExclusive()
        try {
            val metaJson = readSingleVal(db, "meta", metaKey)
            if (metaJson == null) {
                if (hasCardRows(db)) return errResp(reqId, "Missing metadata for saved cards")
                db.setTransactionSuccessful()
                return okResp(reqId, JSONObject().put("found", false))
            }
            val sessions = readBucketEntries(db, "sessions")
            val cards = readBucketEntries(db, "cards")
            db.setTransactionSuccessful()
            return okResp(
                reqId,
                JSONObject()
                    .put("found", true)
                    .put("meta", metaJson)
                    .put("sessions", sessions)
                    .put("cards", cards),
            )
        } finally {
            db.endTransaction()
        }
    }

    private fun hasCardRows(db: SQLiteDatabase): Boolean =
        db.rawQuery("SELECT 1 FROM vault_kv WHERE bucket = 'cards' LIMIT 1", null).use { it.moveToFirst() }

    private fun handleCommitBatch(reqId: String, req: JSONObject): String {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            val onlyIfEmpty = req.optBoolean("onlyIfEmpty", false)
            // [设计意图] 迁移和自动救援在同一事务内复核。手动还原的空白备份也不能被旧库覆盖。
            if (onlyIfEmpty || req.optBoolean("onlyIfNoCards", false)) {
                val meta = readSingleVal(db, "meta", req.optString("metaKey", "meta"))
                val protectedLibrary = meta != null && (onlyIfEmpty || JSONObject(meta).has("restoreReceipt"))
                if (protectedLibrary || hasCardRows(db)) {
                    db.setTransactionSuccessful()
                    return okResp(reqId, JSONObject().put("committed", false).put("skipped", true))
                }
            }
            val replaceAll = req.optBoolean("replaceAll", false)
            if (replaceAll) {
                db.delete("vault_kv", "bucket IN ('meta','sessions','cards')", null)
                // 完整恢复包含互动进度时，与原卡、故事共用同一个事务。旧备份省略此项则保留现有进度。
                if (req.optBoolean("replaceStage", false)) {
                    db.delete("vault_kv", "bucket = 'stage_kv'", null)
                }
            }
            val puts = req.optJSONArray("puts")
            if (puts != null) {
                val stmt = db.compileStatement("INSERT OR REPLACE INTO vault_kv(bucket, k, val) VALUES(?, ?, ?)")
                try {
                    for (i in 0 until puts.length()) {
                        val item = puts.getJSONObject(i)
                        val bucket = item.optString("b", "")
                        val key = item.optString("k", "")
                        val value = item.optString("v", "")
                        if (bucket !in ALLOWED_BUCKETS || key.isEmpty()) {
                            throw IllegalArgumentException("invalid_put_entry")
                        }
                        stmt.clearBindings()
                        stmt.bindString(1, bucket)
                        stmt.bindString(2, key)
                        stmt.bindString(3, value)
                        stmt.execute()
                    }
                } finally {
                    stmt.close()
                }
            }
            val deletes = req.optJSONArray("deletes")
            if (deletes != null) {
                val delStmt = db.compileStatement("DELETE FROM vault_kv WHERE bucket = ? AND k = ?")
                try {
                    for (i in 0 until deletes.length()) {
                        val item = deletes.getJSONObject(i)
                        val bucket = item.optString("b", "")
                        val key = item.optString("k", "")
                        if (bucket !in ALLOWED_BUCKETS || key.isEmpty()) continue
                        delStmt.clearBindings()
                        delStmt.bindString(1, bucket)
                        delStmt.bindString(2, key)
                        delStmt.execute()
                    }
                } finally {
                    delStmt.close()
                }
            }
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("committed", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun handleKvGet(reqId: String, bucket: String, key: String): String {
        if (bucket !in ALLOWED_BUCKETS || key.isEmpty()) return errResp(reqId, "invalid_key")
        val db = helper.readableDatabase
        val value = readSingleVal(db, bucket, key)
        return if (value != null) {
            okResp(reqId, JSONObject().put("found", true).put("value", value))
        } else {
            okResp(reqId, JSONObject().put("found", false))
        }
    }

    private fun handleKvSet(reqId: String, bucket: String, key: String, value: String): String {
        if (bucket !in ALLOWED_BUCKETS || key.isEmpty()) return errResp(reqId, "invalid_key")
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            val stmt = db.compileStatement("INSERT OR REPLACE INTO vault_kv(bucket, k, val) VALUES(?, ?, ?)")
            try {
                stmt.bindString(1, bucket)
                stmt.bindString(2, key)
                stmt.bindString(3, value)
                stmt.execute()
            } finally {
                stmt.close()
            }
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("committed", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun handleKvDelete(reqId: String, bucket: String, key: String): String {
        if (bucket !in ALLOWED_BUCKETS || key.isEmpty()) return errResp(reqId, "invalid_key")
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("vault_kv", "bucket = ? AND k = ?", arrayOf(bucket, key))
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("deleted", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun handleKvListKeys(reqId: String, bucket: String, prefix: String): String {
        if (bucket !in ALLOWED_BUCKETS) return errResp(reqId, "invalid_bucket")
        val db = helper.readableDatabase
        val keys = JSONArray()
        val sql = if (prefix.isEmpty()) {
            "SELECT k FROM vault_kv WHERE bucket = ? ORDER BY k ASC"
        } else {
            "SELECT k FROM vault_kv WHERE bucket = ? AND substr(k, 1, length(?)) = ? ORDER BY k ASC"
        }
        val args = if (prefix.isEmpty()) {
            arrayOf(bucket)
        } else {
            arrayOf(bucket, prefix, prefix)
        }
        db.rawQuery(sql, args).use { cur ->
            while (cur.moveToNext()) keys.put(cur.getString(0))
        }
        return okResp(reqId, JSONObject().put("keys", keys))
    }

    private fun handleKvClearPrefix(reqId: String, bucket: String, prefix: String): String {
        if (bucket !in ALLOWED_BUCKETS) return errResp(reqId, "invalid_bucket")
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            if (prefix.isEmpty()) {
                db.delete("vault_kv", "bucket = ?", arrayOf(bucket))
            } else {
                db.delete(
                    "vault_kv",
                    "bucket = ? AND substr(k, 1, length(?)) = ?",
                    arrayOf(bucket, prefix, prefix),
                )
            }
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("cleared", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun handleKvReplaceAll(reqId: String, bucket: String, entries: JSONArray?): String {
        if (bucket !in ALLOWED_BUCKETS) return errResp(reqId, "invalid_bucket")
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("vault_kv", "bucket = ?", arrayOf(bucket))
            if (entries != null) {
                val stmt = db.compileStatement("INSERT OR REPLACE INTO vault_kv(bucket, k, val) VALUES(?, ?, ?)")
                try {
                    for (i in 0 until entries.length()) {
                        val item = entries.getJSONObject(i)
                        val key = item.optString("k", "")
                        val value = item.optString("v", "")
                        if (key.isEmpty()) throw IllegalArgumentException("invalid_replace_entry")
                        stmt.clearBindings()
                        stmt.bindString(1, bucket)
                        stmt.bindString(2, key)
                        stmt.bindString(3, value)
                        stmt.execute()
                    }
                } finally {
                    stmt.close()
                }
            }
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("replaced", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun handleClearAll(reqId: String): String {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("vault_kv", null, null)
            db.setTransactionSuccessful()
            return okResp(reqId, JSONObject().put("cleared", true))
        } finally {
            db.endTransaction()
        }
    }

    private fun okResp(reqId: String, data: JSONObject): String =
        JSONObject().put("reqId", reqId).put("ok", true).put("data", data).toString()

    private fun errResp(reqId: String, error: String): String =
        JSONObject().put("reqId", reqId).put("ok", false).put("error", error).toString()

    private class VaultDbHelper(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {
        override fun onConfigure(db: SQLiteDatabase) {
            super.onConfigure(db)
            db.enableWriteAheadLogging()
        }

        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                "CREATE TABLE IF NOT EXISTS vault_kv (" +
                    "bucket TEXT NOT NULL, " +
                    "k TEXT NOT NULL, " +
                    "val TEXT NOT NULL, " +
                    "PRIMARY KEY (bucket, k)" +
                    ")",
            )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            onCreate(db)
        }
    }

    companion object {
        private const val DB_NAME = "novex_vault_v2.db"
        private const val DB_VERSION = 1
        private const val SAFE_CHUNK_CHARS = 250_000
        private val ALLOWED_BUCKETS = setOf("meta", "sessions", "cards", "stage_kv")
    }
}
