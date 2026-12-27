package com.noven.novex

import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONObject
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal class NativeStreams(private val emit: (String, String, String) -> Unit) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(90, TimeUnit.SECONDS)
        // Long-context prefill + reasoning can take >60s; keep a safe 180s socket read cap without killing keep-alive streams.
        .readTimeout(180, TimeUnit.SECONDS)
        .build()
    private val timer = ScheduledThreadPoolExecutor(1) { task ->
        Thread(task, "Novex-stream-flush").apply { isDaemon = true }
    }.apply { removeOnCancelPolicy = true }
    private val active = ConcurrentHashMap<String, Stream>()
    private var closed = false

    private class Stream(val id: String, val call: Call) {
        val text = StringBuilder()
        var flushTask: ScheduledFuture<*>? = null
    }

    @Synchronized
    fun startStream(requestId: String, requestJson: String) {
        if (closed) {
            emit(requestId, "error", "网络服务已关闭")
            return
        }
        // 网页为每次请求生成唯一编号；编号复用时先释放旧连接。
        abortStream(requestId)
        try {
            val call = client.newCall(buildRequest(JSONObject(requestJson)))
            val stream = Stream(requestId, call)
            active[requestId] = stream
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    finish(stream, e)
                }

                override fun onResponse(call: Call, response: Response) {
                    try {
                        response.use {
                            val headers = JSONObject().put("status", it.code)
                                .put("contentType", it.header("Content-Type") ?: "text/event-stream")
                            synchronized(this@NativeStreams) {
                                if (active[requestId] !== stream) return
                                emit(requestId, "headers", headers.toString())
                            }
                            val input = it.body?.byteStream()
                            if (input != null) {
                                val decoder = Charsets.UTF_8.newDecoder()
                                    .onMalformedInput(CodingErrorAction.REPLACE)
                                    .onUnmappableCharacter(CodingErrorAction.REPLACE)
                                val byteBuf = ByteArray(4096)
                                var pendingBytes = ByteArray(0)
                                val charOut = CharBuffer.allocate(4096)
                                while (true) {
                                    val count = input.read(byteBuf)
                                    if (count == -1) break
                                    if (count == 0) continue
                                    val combined = if (pendingBytes.isEmpty()) {
                                        ByteBuffer.wrap(byteBuf, 0, count)
                                    } else {
                                        ByteArray(pendingBytes.size + count).also { merged ->
                                            System.arraycopy(pendingBytes, 0, merged, 0, pendingBytes.size)
                                            System.arraycopy(byteBuf, 0, merged, pendingBytes.size, count)
                                        }.let { ByteBuffer.wrap(it) }
                                    }
                                    pendingBytes = ByteArray(0)
                                    while (combined.hasRemaining()) {
                                        charOut.clear()
                                        val res = decoder.decode(combined, charOut, false)
                                        charOut.flip()
                                        if (charOut.hasRemaining()) {
                                            if (!append(stream, charOut.array(), charOut.limit())) return
                                        }
                                        if (res.isUnderflow) break
                                    }
                                    if (combined.hasRemaining()) {
                                        pendingBytes = ByteArray(combined.remaining())
                                        combined.get(pendingBytes)
                                    }
                                }
                                if (pendingBytes.isNotEmpty()) {
                                    charOut.clear()
                                    decoder.decode(ByteBuffer.wrap(pendingBytes), charOut, true)
                                    decoder.flush(charOut)
                                    charOut.flip()
                                    if (charOut.hasRemaining()) {
                                        if (!append(stream, charOut.array(), charOut.limit())) return
                                    }
                                }
                            }
                        }
                        finish(stream, null)
                    } catch (e: Exception) {
                        finish(stream, e)
                    }
                }
            })
        } catch (e: Exception) {
            abortStream(requestId)
            emit(requestId, "error", e.localizedMessage ?: "请求格式有误")
        }
    }

    private fun buildRequest(input: JSONObject): Request {
        val method = input.optString("method", "GET").uppercase(Locale.ROOT)
        val builder = Request.Builder().url(input.getString("url").toHttpUrl())
        input.optJSONObject("headers")?.let { headers ->
            for (name in headers.keys()) builder.header(name, headers.getString(name))
        }
        // 直接传字节可保留调用方指定的内容类型，避免网络库重写请求头。
        val body = when {
            !input.isNull("body") -> input.getString("body").toByteArray(Charsets.UTF_8).toRequestBody()
            method in setOf("POST", "PUT", "PATCH", "PROPPATCH", "REPORT") -> ByteArray(0).toRequestBody()
            else -> null
        }
        return builder.method(method, body).build()
    }

    @Synchronized
    private fun append(stream: Stream, buffer: CharArray, count: Int): Boolean {
        if (active[stream.id] !== stream) return false
        stream.text.append(buffer, 0, count)
        if (stream.text.length >= 64 * 1024) {
            flush(stream)
        } else if (stream.flushTask == null) {
            // 读线程可能一直等待下一个词，已收到的内容由独立计时器发送。
            stream.flushTask = timer.schedule({
                synchronized(this) {
                    stream.flushTask = null
                    if (active[stream.id] === stream) flush(stream)
                }
            }, 32, TimeUnit.MILLISECONDS)
        }
        return true
    }

    // 调用方持有本对象的锁，保证响应头、文本和结束事件依序提交给界面线程。
    private fun flush(stream: Stream) {
        var end = stream.text.length
        // 网页会分别编码每个文本块，不能将表情字符的两个编码单元分开发送。
        if (end > 0 && stream.text[end - 1].isHighSurrogate()) end--
        if (end > 0) {
            emit(stream.id, "chunk", stream.text.substring(0, end))
            stream.text.delete(0, end)
        }
    }

    @Synchronized
    private fun finish(stream: Stream, failure: Exception?) {
        if (!active.remove(stream.id, stream)) return
        stream.flushTask?.cancel(false)
        flush(stream)
        if (failure == null) emit(stream.id, "done", "")
        else emit(stream.id, "error", failure.localizedMessage ?: "网络读取失败")
    }

    @Synchronized
    fun abortStream(requestId: String) {
        val stream = active.remove(requestId) ?: return
        stream.flushTask?.cancel(false)
        stream.call.cancel()
    }

    @Synchronized
    fun close() {
        if (closed) return
        closed = true
        for (id in active.keys) abortStream(id)
        timer.shutdownNow()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }
}
