package com.karuifeather.featherneko

import android.util.Log
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.max
import kotlin.math.min

class LocalHttpServer(
    private val torrentEngine: TorrentStreamEngine,
) {
    companion object {
        private const val TAG = "FeatherNekoServer"
        private const val PREFERRED_PORT = 11470
        private const val MAX_LOG_ENTRIES = 20
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        private const val NYAA_UA = "Mozilla/5.0 (compatible; Featherneko/1.0)"

        private val TORRENT_FETCH_HOSTS = setOf(
            "nyaa.si",
            "feed.animetosho.org",
            "animetosho.org",
            "subsplease.org",
            "www.tokyotosho.info",
            "tokyotosho.info",
            "apibay.org",
            "thepiratebay.org",
            "anidex.info",
            "www.anidex.info",
            "www.limetorrents.lol",
            "limetorrents.lol",
            "www.limetorrents.fun",
            "limetorrents.fun",
            "torrentgalaxy.to",
            "www.torrentgalaxy.to",
            "eztv.re",
            "kickasstorrents.to",
            "www.kickasstorrents.to",
            "katcr.co",
            "kick4ss.com",
            "www.magnetdl.com",
            "magnetdl.com",
            "rutracker.org",
            "rutracker.net",
        )

        private val FORWARDABLE_DIRECT_HEADERS = setOf(
            "accept",
            "authorization",
            "content-type",
            "cookie",
            "origin",
            "referer",
            "x-aa-boot",
            "x-build-id",
            "x-csrf-token",
            "x-livewire",
            "x-requested-with",
        )

        private data class ApiProxyRoute(
            val prefix: String,
            val targetBase: String,
            val requireBearer: Boolean,
        )

        private val API_PROXY_ROUTES = listOf(
            ApiProxyRoute("/realdebrid", "https://api.real-debrid.com/rest/1.0", true),
            ApiProxyRoute("/alldebrid", "https://api.alldebrid.com", true),
            ApiProxyRoute("/torbox", "https://api.torbox.app", false),
            ApiProxyRoute("/premiumize", "https://www.premiumize.me/api", false),
        )
    }

    data class RequestLogEntry(
        val timestampMs: Long,
        val method: String,
        val path: String,
        val status: Int,
        val durationMs: Long,
        val note: String?,
    )

    data class ServerStatsSnapshot(
        val running: Boolean,
        val port: Int,
        val origin: String,
        val startedAtMs: Long,
        val uptimeMs: Long,
        val requestCount: Long,
        val activeRequests: Int,
        val lastRequestAtMs: Long,
        val lastRequestMethod: String?,
        val lastRequestPath: String?,
        val lastRequestStatus: Int,
        val lastError: String?,
        val recentRequests: List<RequestLogEntry>,
    )

    private class RequestTrace(
        val startMs: Long,
        val method: String,
        val path: String,
        var status: Int = 0,
        var note: String? = null,
    )

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private var executor: ExecutorService? = null

    @Volatile
    var port: Int = 0
        private set

    @Volatile
    private var startedAtMs: Long = 0L

    private val requestCount = AtomicLong(0L)
    private val activeRequests = AtomicInteger(0)
    private val telemetryLock = Any()
    private val recentLogs = ArrayDeque<RequestLogEntry>(MAX_LOG_ENTRIES)
    private var lastRequestAtMs: Long = 0L
    private var lastRequestMethod: String? = null
    private var lastRequestPath: String? = null
    private var lastRequestStatus: Int = 0
    private var lastError: String? = null
    private val activeTrace = ThreadLocal<RequestTrace?>()

    val origin: String
        get() = if (port > 0) "http://127.0.0.1:$port" else ""

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .cookieJar(CookieJar.NO_COOKIES)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    @Synchronized
    fun start(): Int {
        if (running.get() && port > 0) {
            return port
        }
        val loopback = InetAddress.getByName("127.0.0.1")
        val socket = try {
            ServerSocket(PREFERRED_PORT, 64, loopback)
        } catch (_: IOException) {
            ServerSocket(0, 64, loopback)
        }
        serverSocket = socket
        port = socket.localPort
        startedAtMs = System.currentTimeMillis()
        synchronized(telemetryLock) {
            lastError = null
        }
        running.set(true)
        executor = Executors.newCachedThreadPool()

        val thread = Thread({
            Log.i(TAG, "Local server listening on http://127.0.0.1:$port")
            while (running.get() && !socket.isClosed) {
                try {
                    val client = socket.accept()
                    executor?.execute { handleClient(client) }
                } catch (e: IOException) {
                    if (running.get()) {
                        Log.w(TAG, "Accept error: ${e.message}")
                        synchronized(telemetryLock) {
                            lastError = "Accept error: ${e.message}"
                        }
                    }
                }
            }
        }, "FeatherNekoLocalServer")
        thread.isDaemon = true
        thread.start()
        acceptThread = thread
        return port
    }

    @Synchronized
    fun stop() {
        running.set(false)
        port = 0
        startedAtMs = 0L
        runCatching { serverSocket?.close() }
        serverSocket = null
        executor?.shutdownNow()
        executor = null
    }

    fun isRunning(): Boolean = running.get() && port > 0

    fun getStatsSnapshot(): ServerStatsSnapshot {
        val now = System.currentTimeMillis()
        val uptime = if (isRunning() && startedAtMs > 0L) max(0L, now - startedAtMs) else 0L
        return synchronized(telemetryLock) {
            ServerStatsSnapshot(
                running = isRunning(),
                port = port,
                origin = origin,
                startedAtMs = startedAtMs,
                uptimeMs = uptime,
                requestCount = requestCount.get(),
                activeRequests = activeRequests.get(),
                lastRequestAtMs = lastRequestAtMs,
                lastRequestMethod = lastRequestMethod,
                lastRequestPath = lastRequestPath,
                lastRequestStatus = lastRequestStatus,
                lastError = lastError,
                recentRequests = recentLogs.toList(),
            )
        }
    }

    private fun recordTraceNote(note: String?, isError: Boolean = false) {
        activeTrace.get()?.note = note
        if (isError && !note.isNullOrBlank()) {
            synchronized(telemetryLock) {
                lastError = note
            }
        }
    }

    private fun finalizeTrace(trace: RequestTrace) {
        val finishedAt = System.currentTimeMillis()
        val duration = max(0L, finishedAt - trace.startMs)
        val entry = RequestLogEntry(
            timestampMs = finishedAt,
            method = trace.method,
            path = trace.path,
            status = trace.status,
            durationMs = duration,
            note = trace.note,
        )
        synchronized(telemetryLock) {
            lastRequestAtMs = finishedAt
            lastRequestMethod = trace.method
            lastRequestPath = trace.path
            lastRequestStatus = trace.status
            while (recentLogs.size >= MAX_LOG_ENTRIES) {
                recentLogs.removeFirst()
            }
            recentLogs.addLast(entry)
        }
    }

    private data class HttpRequest(
        val method: String,
        val rawTarget: String,
        val path: String,
        val rawQuery: String,
        val headers: Map<String, String>,
        val body: ByteArray?,
    )

    private fun handleClient(socket: Socket) {
        var trace: RequestTrace? = null
        activeRequests.incrementAndGet()
        try {
            socket.soTimeout = 45_000
            val input = BufferedInputStream(socket.getInputStream())
            val output = BufferedOutputStream(socket.getOutputStream())
            val req = readHttpRequest(input) ?: return

            requestCount.incrementAndGet()
            trace = RequestTrace(System.currentTimeMillis(), req.method, req.path)
            activeTrace.set(trace)

            if (req.method.equals("OPTIONS", ignoreCase = true)) {
                sendHeadersOnly(
                    output,
                    204,
                    "No Content",
                    corsHeaders(req.headers["origin"], isApi = true) + ("Content-Length" to "0"),
                )
                return
            }

            dispatchRequest(req, output)
        } catch (e: IOException) {
            // Broken pipe / client cancelled range request is normal for ExoPlayer seeking.
        } catch (t: Throwable) {
            Log.e(TAG, "Unhandled server error", t)
            trace?.note = "${t.javaClass.simpleName}: ${t.message}"
            synchronized(telemetryLock) {
                lastError = trace?.note
            }
        } finally {
            activeTrace.remove()
            activeRequests.decrementAndGet()
            trace?.let { finalizeTrace(it) }
            runCatching { socket.close() }
        }
    }

    private fun readHttpRequest(input: BufferedInputStream): HttpRequest? {
        val headerBytes = readUntilDoubleCrlf(input) ?: return null
        val headerText = String(headerBytes, StandardCharsets.ISO_8859_1)
        val lines = headerText.split("\r\n")
        if (lines.isEmpty()) return null
        val requestLine = lines[0].trim()
        val parts = requestLine.split(' ')
        if (parts.size < 2) return null

        val method = parts[0].uppercase(Locale.US)
        val rawTarget = parts[1]
        val qIdx = rawTarget.indexOf('?')
        val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
        val rawQuery = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""

        val headers = LinkedHashMap<String, String>()
        for (i in 1 until lines.size) {
            val line = lines[i]
            val colon = line.indexOf(':')
            if (colon > 0) {
                val key = line.substring(0, colon).trim().lowercase(Locale.US)
                val value = line.substring(colon + 1).trim()
                headers[key] = value
            }
        }

        val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
        val body = if (contentLength > 0 && contentLength <= 16 * 1024 * 1024) {
            val buf = ByteArray(contentLength)
            var offset = 0
            while (offset < contentLength) {
                val n = input.read(buf, offset, contentLength - offset)
                if (n <= 0) break
                offset += n
            }
            if (offset == contentLength) buf else buf.copyOf(offset)
        } else {
            null
        }

        return HttpRequest(method, rawTarget, path, rawQuery, headers, body)
    }

    private fun readUntilDoubleCrlf(input: InputStream): ByteArray? {
        val out = ByteArrayOutputStream(1024)
        var state = 0
        while (out.size() < 65536) {
            val b = input.read()
            if (b == -1) return null
            out.write(b)
            state = when (state) {
                0 -> if (b == '\r'.code) 1 else 0
                1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
                2 -> if (b == '\r'.code) 3 else 0
                3 -> if (b == '\n'.code) return out.toByteArray() else if (b == '\r'.code) 1 else 0
                else -> 0
            }
        }
        return null
    }

    private fun dispatchRequest(req: HttpRequest, output: OutputStream) {
        val originHeader = req.headers["origin"]

        if (req.path == "/health") {
            val stats = getStatsSnapshot()
            val recentJson = JSONArray()
            for (item in stats.recentRequests) {
                recentJson.put(
                    JSONObject()
                        .put("timestampMs", item.timestampMs)
                        .put("method", item.method)
                        .put("path", item.path)
                        .put("status", item.status)
                        .put("durationMs", item.durationMs)
                        .put("note", item.note ?: JSONObject.NULL)
                )
            }
            val payload = JSONObject()
                .put("ok", true)
                .put("port", stats.port)
                .put("origin", stats.origin)
                .put("startedAtMs", stats.startedAtMs)
                .put("uptimeMs", stats.uptimeMs)
                .put("requestCount", stats.requestCount)
                .put("activeRequests", stats.activeRequests)
                .put("torrentReady", true)
                .put("torrentSessionRunning", torrentEngine.isRunning())
                .put("activeTorrents", torrentEngine.activeCount())
                .put("lastRequestAtMs", stats.lastRequestAtMs)
                .put("lastRequestMethod", stats.lastRequestMethod ?: JSONObject.NULL)
                .put("lastRequestPath", stats.lastRequestPath ?: JSONObject.NULL)
                .put("lastRequestStatus", stats.lastRequestStatus)
                .put("lastError", stats.lastError ?: JSONObject.NULL)
                .put("recentRequests", recentJson)
                .toString()
            sendBytes(
                output,
                200,
                "OK",
                corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json; charset=utf-8"),
                payload.toByteArray(StandardCharsets.UTF_8),
            )
            return
        }

        val apiRoute = API_PROXY_ROUTES.firstOrNull {
            req.path == it.prefix || req.path.startsWith("${it.prefix}/")
        }
        if (apiRoute != null) {
            handleApiProxy(req, output, originHeader, apiRoute)
            return
        }

        when {
            req.path == "/direct-fetch" || req.path == "/direct-fetch/" ->
                handleDirectFetch(req, output, originHeader)
            req.path == "/torrent-fetch" || req.path == "/torrent-fetch/" ->
                handleTorrentFetch(req, output, originHeader)
            req.path == "/nyaa" || req.path == "/nyaa/" ->
                handleNyaaProxy(req, output, originHeader)
            req.path == "/proxy" || req.path == "/proxy/" ->
                handleStreamProxy(req, output, originHeader)
            req.path == "/torrent/prepare" ->
                handleTorrentPrepare(req, output, originHeader)
            req.path.startsWith("/torrent/stream/") ->
                handleTorrentStream(req, output, originHeader)
            req.path.startsWith("/torrent/status/") ->
                handleTorrentStatus(req, output, originHeader)
            req.path.startsWith("/torrent/stop/") ->
                handleTorrentStop(req, output, originHeader)
            else -> sendText(
                output,
                404,
                "Not Found",
                "Unknown endpoint: ${req.path}",
                originHeader,
            )
        }
    }

    private fun parseQueryParams(rawQuery: String): Map<String, String> {
        if (rawQuery.isEmpty()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        for (pair in rawQuery.split('&')) {
            if (pair.isEmpty()) continue
            val eq = pair.indexOf('=')
            val k = decodeQueryComponent(if (eq >= 0) pair.substring(0, eq) else pair)
            val v = if (eq >= 0) decodeQueryComponent(pair.substring(eq + 1)) else ""
            if (!map.containsKey(k)) {
                map[k] = v
            }
        }
        return map
    }

    private fun decodeQueryComponent(s: String): String {
        return try {
            URLDecoder.decode(s, "UTF-8")
        } catch (_: Throwable) {
            s
        }
    }

    private fun parseTargetUrlParam(rawUrl: String?): String {
        val value = (rawUrl ?: "").trim()
        if (value.isEmpty()) throw IllegalArgumentException("Missing url query parameter")
        return if (Regex("^https?%3A", RegexOption.IGNORE_CASE).containsMatchIn(value)) {
            decodeQueryComponent(value)
        } else {
            value
        }
    }

    private fun isPrivateOrLocalHost(hostname: String?): Boolean {
        val host = (hostname ?: "").lowercase(Locale.US).removePrefix("[").removeSuffix("]")
        if (host.isEmpty()) return true
        if (host == "localhost" || host == "::1" || host.endsWith(".local")) return true
        if (host.startsWith("127.") || host.startsWith("10.") || host.startsWith("0.")) return true
        if (host.startsWith("192.168.") || host.startsWith("169.254.")) return true
        val m172 = Regex("^172\\.(\\d+)\\.").find(host)
        if (m172 != null) {
            val second = m172.groupValues[1].toIntOrNull() ?: 0
            if (second in 16..31) return true
        }
        if (Regex("^(fc|fd|fe80)", RegexOption.IGNORE_CASE).containsMatchIn(host)) return true
        return false
    }

    private fun validateExternalUrl(rawUrl: String): URI {
        val uri = URI(rawUrl)
        val scheme = uri.scheme?.lowercase(Locale.US)
        if (scheme != "http" && scheme != "https") {
            throw IllegalArgumentException("Only http/https URLs are supported")
        }
        if (isPrivateOrLocalHost(uri.host)) {
            throw IllegalArgumentException("Private or loopback hosts are blocked")
        }
        return uri
    }

    private fun executeWithRedirects(
        method: String,
        startUrl: String,
        headers: Map<String, String>,
        body: ByteArray?,
        maxRedirects: Int = 5,
    ): Pair<Response, String> {
        var currentMethod = method
        var currentUrl = startUrl
        var currentBody = body

        for (hop in 0..maxRedirects) {
            val reqBody = if (currentMethod != "GET" && currentMethod != "HEAD") {
                (currentBody ?: ByteArray(0)).toRequestBody(
                    headers.entries.firstOrNull { it.key.equals("content-type", ignoreCase = true) }
                        ?.value?.toMediaTypeOrNull()
                )
            } else {
                null
            }

            val builder = Request.Builder().url(currentUrl).method(currentMethod, reqBody)
            for ((k, v) in headers) {
                if (!k.equals("host", ignoreCase = true) && !k.equals("content-length", ignoreCase = true)) {
                    builder.header(k, v)
                }
            }

            val response = httpClient.newCall(builder.build()).execute()
            val code = response.code
            val location = response.header("Location")
            if (code in 300..399 && !location.isNullOrBlank() && currentMethod != "HEAD" && hop < maxRedirects) {
                response.close()
                val nextUri = URI(currentUrl).resolve(location)
                if (isPrivateOrLocalHost(nextUri.host)) {
                    throw IOException("Redirect target blocked")
                }
                currentUrl = nextUri.toString()
                if (code == 303 || ((code == 301 || code == 302) && currentMethod == "POST")) {
                    currentMethod = "GET"
                    currentBody = null
                }
                continue
            }
            return response to currentUrl
        }
        throw IOException("Too many redirects")
    }

    private fun handleApiProxy(
        req: HttpRequest,
        output: OutputStream,
        originHeader: String?,
        route: ApiProxyRoute,
    ) {
        var subPath = req.path.removePrefix(route.prefix)
        if (subPath.isEmpty()) subPath = "/"
        if (!subPath.startsWith("/")) subPath = "/$subPath"
        val search = if (req.rawQuery.isNotEmpty()) "?${req.rawQuery}" else ""
        val targetUrl = "${route.targetBase}$subPath$search"

        val auth = req.headers["authorization"]
        if (route.requireBearer && (auth == null || !auth.startsWith("Bearer ", ignoreCase = true))) {
            recordTraceNote("Missing Authorization Bearer token", isError = false)
            sendBytes(
                output,
                401,
                "Unauthorized",
                corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
                """{"error":"Missing Authorization: Bearer <token>"}""".toByteArray(StandardCharsets.UTF_8),
            )
            return
        }

        val forwardHeaders = LinkedHashMap<String, String>()
        forwardHeaders["Accept"] = "application/json"
        forwardHeaders["User-Agent"] = "Featherneko/1.0"
        if (!auth.isNullOrBlank()) forwardHeaders["Authorization"] = auth
        req.headers["content-type"]?.let { forwardHeaders["Content-Type"] = it }

        try {
            val (response, _) = executeWithRedirects(req.method, targetUrl, forwardHeaders, req.body)
            response.use { res ->
                val respBody = res.body?.bytes() ?: ByteArray(0)
                val outHeaders = corsHeaders(originHeader, isApi = true).toMutableMap()
                outHeaders["Content-Type"] = res.header("Content-Type") ?: "application/json"
                if (res.code >= 400) {
                    recordTraceNote("Upstream HTTP ${res.code} from ${route.targetBase}", isError = false)
                }
                sendBytes(output, res.code, res.message.ifBlank { "OK" }, outHeaders, respBody)
            }
        } catch (e: Throwable) {
            val detail = "${e.javaClass.simpleName}: ${e.message ?: "unknown error"}"
            recordTraceNote(detail, isError = true)
            val errJson = JSONObject()
                .put("error", "Proxy failed (${route.targetBase}): $detail")
                .put("targetUrl", targetUrl)
                .put("exception", e.javaClass.simpleName)
                .toString()
            sendBytes(
                output,
                502,
                "Bad Gateway",
                corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
                errJson.toByteArray(StandardCharsets.UTF_8),
            )
        }
    }

    private fun handleDirectFetch(req: HttpRequest, output: OutputStream, originHeader: String?) {
        val params = parseQueryParams(req.rawQuery)
        val targetUrl = try {
            val parsed = parseTargetUrlParam(params["url"])
            validateExternalUrl(parsed)
            parsed
        } catch (e: Throwable) {
            sendText(output, 400, "Bad Request", e.message ?: "Invalid url", originHeader)
            return
        }

        val forwardHeaders = LinkedHashMap<String, String>()
        forwardHeaders["User-Agent"] = CHROME_UA
        forwardHeaders["Accept-Language"] = "en-US,en;q=0.9"

        val rawProxyHeaders = req.headers["x-proxy-headers"]
        if (!rawProxyHeaders.isNullOrBlank()) {
            try {
                val obj = JSONObject(rawProxyHeaders)
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = obj.opt(k)
                    if (v is String && FORWARDABLE_DIRECT_HEADERS.contains(k.lowercase(Locale.US))) {
                        forwardHeaders[k] = v
                    }
                }
            } catch (_: Throwable) {
                // Ignore malformed x-proxy-headers
            }
        }
        req.headers["content-type"]?.let { ct ->
            if (!forwardHeaders.keys.any { it.equals("content-type", ignoreCase = true) }) {
                forwardHeaders["Content-Type"] = ct
            }
        }

        try {
            val (response, _) = executeWithRedirects(req.method, targetUrl, forwardHeaders, req.body)
            response.use { res ->
                val respBody = if (req.method == "HEAD") ByteArray(0) else (res.body?.bytes() ?: ByteArray(0))
                val outHeaders = corsHeaders(originHeader).toMutableMap()
                outHeaders["Content-Type"] = res.header("Content-Type") ?: "text/plain; charset=utf-8"
                val setCookies = res.headers("Set-Cookie")
                if (setCookies.isNotEmpty()) {
                    outHeaders["x-proxy-set-cookie"] = setCookies.joinToString(", ")
                }
                sendBytes(output, res.code, res.message.ifBlank { "OK" }, outHeaders, respBody)
            }
        } catch (e: Throwable) {
            sendText(output, 502, "Bad Gateway", "Direct fetch failed: ${e.message}", originHeader)
        }
    }

    private fun handleTorrentFetch(req: HttpRequest, output: OutputStream, originHeader: String?) {
        if (req.method != "GET") {
            sendText(output, 405, "Method Not Allowed", "Method not allowed", originHeader)
            return
        }
        val params = parseQueryParams(req.rawQuery)
        val targetUrl = try {
            val parsed = parseTargetUrlParam(params["url"])
            val uri = URI(parsed)
            val host = uri.host?.lowercase(Locale.US) ?: ""
            if (!TORRENT_FETCH_HOSTS.contains(host)) {
                sendText(output, 403, "Forbidden", "Host not allowed", originHeader)
                return
            }
            parsed
        } catch (_: Throwable) {
            sendText(output, 400, "Bad Request", "Invalid url", originHeader)
            return
        }

        try {
            val headers = mapOf(
                "User-Agent" to NYAA_UA,
                "Accept" to "*/*",
            )
            val (response, _) = executeWithRedirects("GET", targetUrl, headers, null)
            response.use { res ->
                if (res.code != 200) {
                    sendText(output, res.code, "Upstream Error", "Upstream returned ${res.code}", originHeader)
                    return
                }
                val respBody = res.body?.bytes() ?: ByteArray(0)
                val outHeaders = corsHeaders(originHeader).toMutableMap()
                outHeaders["Content-Type"] = res.header("Content-Type") ?: "application/octet-stream"
                sendBytes(output, 200, "OK", outHeaders, respBody)
            }
        } catch (e: Throwable) {
            sendText(output, 502, "Bad Gateway", "Torrent fetch failed: ${e.message}", originHeader)
        }
    }

    private fun handleNyaaProxy(req: HttpRequest, output: OutputStream, originHeader: String?) {
        if (req.method != "GET") {
            sendText(output, 405, "Method Not Allowed", "Method not allowed", originHeader)
            return
        }
        val targetUrl = if (req.rawQuery.isNotEmpty()) {
            "https://nyaa.si/?${req.rawQuery}"
        } else {
            "https://nyaa.si/"
        }
        try {
            val headers = mapOf(
                "User-Agent" to NYAA_UA,
                "Accept" to "text/html,application/xhtml+xml",
            )
            val (response, _) = executeWithRedirects("GET", targetUrl, headers, null)
            response.use { res ->
                if (res.code != 200) {
                    sendText(output, res.code, "Upstream Error", "Upstream returned ${res.code}", originHeader)
                    return
                }
                val respBody = res.body?.bytes() ?: ByteArray(0)
                val outHeaders = corsHeaders(originHeader).toMutableMap()
                outHeaders["Content-Type"] = res.header("Content-Type") ?: "text/html; charset=utf-8"
                sendBytes(output, 200, "OK", outHeaders, respBody)
            }
        } catch (e: Throwable) {
            sendText(output, 502, "Bad Gateway", "Nyaa proxy fetch failed: ${e.message}", originHeader)
        }
    }

    private fun handleStreamProxy(req: HttpRequest, output: OutputStream, originHeader: String?) {
        val params = parseQueryParams(req.rawQuery)
        val targetUrl: String
        val targetUri: URI
        try {
            targetUrl = parseTargetUrlParam(params["url"])
            targetUri = validateExternalUrl(targetUrl)
        } catch (e: Throwable) {
            sendText(output, 400, "Bad Request", "Invalid url: ${e.message}", originHeader)
            return
        }

        val uriOrigin = "${targetUri.scheme}://${targetUri.authority}"
        val reqReferer = params["referer"]?.trim()?.takeIf { it.isNotEmpty() } ?: "$uriOrigin/"
        val reqOrigin = params["origin"]?.trim()?.takeIf { it.isNotEmpty() } ?: uriOrigin
        val reqUa = params["ua"]?.trim()?.takeIf { it.isNotEmpty() } ?: CHROME_UA
        val reqAuth = params["auth"]?.trim()?.takeIf { it.isNotEmpty() }

        val forwardHeaders = LinkedHashMap<String, String>()
        forwardHeaders["Referer"] = reqReferer
        forwardHeaders["Origin"] = reqOrigin
        forwardHeaders["User-Agent"] = reqUa
        if (reqAuth != null) {
            forwardHeaders["Authorization"] = reqAuth
        }
        forwardHeaders["Accept"] = "*/*"
        req.headers["range"]?.let { forwardHeaders["Range"] = it }

        try {
            val upstreamMethod = if (req.method == "HEAD") "HEAD" else "GET"
            val (response, finalUrl) = executeWithRedirects(upstreamMethod, targetUrl, forwardHeaders, null)
            response.use { res ->
                if (res.code !in 200..299) {
                    sendText(output, res.code, "Upstream Error", "Upstream returned ${res.code}", originHeader)
                    return
                }
                val contentType = (res.header("Content-Type") ?: "").lowercase(Locale.US)
                val declaredM3u8 = finalUrl.contains(".m3u8", ignoreCase = true) ||
                    contentType.contains("mpegurl") ||
                    contentType.contains("m3u8")

                fun buildProxyExtraQuery(): String {
                    val extra = StringBuilder()
                    params["referer"]?.takeIf { it.isNotBlank() }?.let {
                        extra.append("&referer=").append(URLEncoder.encode(it, "UTF-8"))
                    }
                    params["origin"]?.takeIf { it.isNotBlank() }?.let {
                        extra.append("&origin=").append(URLEncoder.encode(it, "UTF-8"))
                    }
                    params["ua"]?.takeIf { it.isNotBlank() }?.let {
                        extra.append("&ua=").append(URLEncoder.encode(it, "UTF-8"))
                    }
                    params["auth"]?.takeIf { it.isNotBlank() }?.let {
                        extra.append("&auth=").append(URLEncoder.encode(it, "UTF-8"))
                    }
                    return extra.toString()
                }

                fun sendRewrittenM3u8(playlistText: String) {
                    val proxyBase = "http://127.0.0.1:$port/proxy?url="
                    val rewritten = rewriteM3u8(playlistText, finalUrl, proxyBase, buildProxyExtraQuery())
                    val outHeaders = corsHeaders(originHeader).toMutableMap()
                    outHeaders["Content-Type"] = "application/vnd.apple.mpegurl"
                    sendBytes(output, 200, "OK", outHeaders, rewritten.toByteArray(StandardCharsets.UTF_8))
                }

                if (declaredM3u8 && upstreamMethod != "HEAD") {
                    val playlistText = res.body?.string() ?: ""
                    sendRewrittenM3u8(playlistText)
                } else {
                    val rawStream = if (upstreamMethod != "HEAD") res.body?.byteStream() else null
                    val contentLen = res.header("Content-Length")
                    val contentLenLong = contentLen?.toLongOrNull() ?: -1L
                    val canSniffM3u8 = rawStream != null &&
                        !contentType.startsWith("video/") &&
                        !contentType.startsWith("audio/") &&
                        !contentType.startsWith("image/") &&
                        (contentLenLong < 0L || contentLenLong <= 4L * 1024L * 1024L)

                    val streamToSend: InputStream? = if (canSniffM3u8 && rawStream != null) {
                        val buffered = BufferedInputStream(rawStream, 64 * 1024)
                        buffered.mark(32)
                        val probe = ByteArray(16)
                        val probeRead = buffered.read(probe)
                        buffered.reset()
                        val probeText = if (probeRead > 0) String(probe, 0, probeRead, StandardCharsets.UTF_8).trimStart('\uFEFF', ' ', '\t', '\r', '\n') else ""
                        if (probeText.startsWith("#EXTM3U")) {
                            val playlistText = String(buffered.readBytes(), StandardCharsets.UTF_8)
                            sendRewrittenM3u8(playlistText)
                            return
                        }
                        buffered
                    } else {
                        rawStream
                    }

                    val outHeaders = corsHeaders(originHeader).toMutableMap()
                    outHeaders["Content-Type"] = res.header("Content-Type") ?: "application/octet-stream"
                    res.header("Content-Range")?.let { outHeaders["Content-Range"] = it }
                    res.header("Accept-Ranges")?.let { outHeaders["Accept-Ranges"] = it }
                    if (!contentLen.isNullOrBlank()) {
                        outHeaders["Content-Length"] = contentLen
                    }
                    outHeaders["Connection"] = "close"

                    sendHeadersOnly(output, res.code, res.message.ifBlank { "OK" }, outHeaders)
                    if (streamToSend != null) {
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = streamToSend.read(buf)
                            if (n == -1) break
                            output.write(buf, 0, n)
                        }
                        output.flush()
                    }
                }
            }
        } catch (e: IOException) {
            // Normal on client disconnect / seek
        } catch (e: Throwable) {
            sendText(output, 502, "Bad Gateway", "Proxy fetch failed: ${e.message}", originHeader)
        }
    }

    private fun rewriteM3u8(
        playlistBody: String,
        baseUrl: String,
        proxyBase: String,
        extraQuery: String,
    ): String {
        val baseDir = baseUrl.replace(Regex("/[^/]*$"), "/")
        val lines = playlistBody.split(Regex("\\r?\\n"))
        val out = ArrayList<String>(lines.size)
        val uriAttrRegex = Regex("""URI="([^"]+)"""", RegexOption.IGNORE_CASE)

        for (line in lines) {
            val trimmed = line.trim()
            if (trimmed.isEmpty()) {
                out.add(line)
                continue
            }
            if (trimmed.startsWith("#")) {
                val rewrittenTag = uriAttrRegex.replace(line) { m ->
                    val abs = resolveRelativeUrl(baseUrl, m.groupValues[1])
                    """URI="${buildProxyLink(proxyBase, abs, extraQuery)}""""
                }
                out.add(rewrittenTag)
                continue
            }
            val abs = resolveRelativeUrl(baseDir, trimmed)
            out.add(buildProxyLink(proxyBase, abs, extraQuery))
        }
        return out.joinToString("\n")
    }

    private fun resolveRelativeUrl(baseUrl: String, relative: String): String {
        val trimmed = relative.trim()
        if (trimmed.isEmpty() || trimmed.startsWith("#")) return trimmed
        return try {
            URI(baseUrl).resolve(trimmed).toString()
        } catch (_: Throwable) {
            trimmed
        }
    }

    private fun buildProxyLink(proxyBase: String, targetUrl: String, extraQuery: String): String {
        return "$proxyBase${URLEncoder.encode(targetUrl, "UTF-8")}$extraQuery"
    }

    private fun handleTorrentPrepare(req: HttpRequest, output: OutputStream, originHeader: String?) {
        if (req.method != "POST") {
            sendText(output, 405, "Method Not Allowed", "Use POST", originHeader)
            return
        }
        try {
            val bodyText = req.body?.toString(StandardCharsets.UTF_8) ?: "{}"
            val json = JSONObject(bodyText)
            val magnet = json.optString("magnet", "").trim()
            if (magnet.isEmpty()) {
                sendText(output, 400, "Bad Request", "Missing magnet", originHeader)
                return
            }
            val meta = torrentEngine.prepareTorrent(magnet)
            val filesJson = JSONArray()
            for (f in meta.files) {
                filesJson.put(
                    JSONObject()
                        .put("index", f.index)
                        .put("path", f.path)
                        .put("name", f.name)
                        .put("bytes", f.bytes)
                )
            }
            val resp = JSONObject()
                .put("infoHash", meta.infoHash)
                .put("name", meta.name)
                .put("files", filesJson)
                .toString()
            sendBytes(
                output,
                200,
                "OK",
                corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
                resp.toByteArray(StandardCharsets.UTF_8),
            )
        } catch (e: Throwable) {
            val err = JSONObject().put("error", e.message ?: "Failed to prepare torrent").toString()
            sendBytes(
                output,
                502,
                "Bad Gateway",
                corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
                err.toByteArray(StandardCharsets.UTF_8),
            )
        }
    }

    private fun handleTorrentStream(req: HttpRequest, output: OutputStream, originHeader: String?) {
        if (req.method != "GET" && req.method != "HEAD") {
            sendText(output, 405, "Method Not Allowed", "Method not allowed", originHeader)
            return
        }
        val segments = req.path.removePrefix("/torrent/stream/").split('/').filter { it.isNotEmpty() }
        if (segments.size < 2) {
            sendText(output, 400, "Bad Request", "Expected /torrent/stream/<infoHash>/<fileIndex>", originHeader)
            return
        }
        val infoHash = segments[0]
        val fileIndex = segments[1].toIntOrNull()
        if (fileIndex == null || fileIndex < 0) {
            sendText(output, 400, "Bad Request", "Invalid fileIndex", originHeader)
            return
        }

        val desc = torrentEngine.getFileDescriptor(infoHash, fileIndex)
        if (desc == null) {
            sendText(output, 404, "Not Found", "Torrent file not found or not active", originHeader)
            return
        }

        val fileSize = desc.fileSize
        if (fileSize <= 0L) {
            sendText(output, 404, "Not Found", "Empty torrent file", originHeader)
            return
        }

        val rangeHeader = req.headers["range"]
        var start = 0L
        var end = fileSize - 1L
        var isPartial = false

        if (!rangeHeader.isNullOrBlank()) {
            val parsedRange = parseByteRange(rangeHeader, fileSize)
            if (parsedRange == null) {
                sendHeadersOnly(
                    output,
                    416,
                    "Range Not Satisfiable",
                    corsHeaders(originHeader) + mapOf(
                        "Content-Range" to "bytes */$fileSize",
                        "Content-Length" to "0",
                        "Connection" to "close",
                    ),
                )
                return
            }
            start = parsedRange.first
            end = parsedRange.second
            isPartial = true
        }

        val contentLength = (end - start) + 1L
        val outHeaders = corsHeaders(originHeader).toMutableMap()
        outHeaders["Content-Type"] = mimeTypeForFilename(desc.fileName)
        outHeaders["Accept-Ranges"] = "bytes"
        outHeaders["Content-Length"] = contentLength.toString()
        outHeaders["Connection"] = "close"
        if (isPartial) {
            outHeaders["Content-Range"] = "bytes $start-$end/$fileSize"
        }

        sendHeadersOnly(
            output,
            if (isPartial) 206 else 200,
            if (isPartial) "Partial Content" else "OK",
            outHeaders,
        )

        if (req.method == "HEAD") return

        try {
            torrentEngine.streamFileRange(desc.infoHash, desc.fileIndex, start, contentLength) { buf, len ->
                output.write(buf, 0, len)
            }
            output.flush()
        } catch (_: IOException) {
            // Client closed connection on seek or stream cancelled.
        }
    }

    private fun parseByteRange(header: String, fileSize: Long): Pair<Long, Long>? {
        val m = Regex("^bytes=(\\d*)-(\\d*)$", RegexOption.IGNORE_CASE).find(header.trim()) ?: return null
        val startStr = m.groupValues[1]
        val endStr = m.groupValues[2]

        if (startStr.isEmpty() && endStr.isEmpty()) return null
        if (startStr.isEmpty()) {
            val suffix = endStr.toLongOrNull() ?: return null
            if (suffix <= 0) return null
            val start = max(0L, fileSize - suffix)
            return start to (fileSize - 1L)
        }
        val start = startStr.toLongOrNull() ?: return null
        if (start < 0 || start >= fileSize) return null
        val end = if (endStr.isEmpty()) {
            fileSize - 1L
        } else {
            min(fileSize - 1L, endStr.toLongOrNull() ?: return null)
        }
        if (end < start) return null
        return start to end
    }

    private fun mimeTypeForFilename(name: String): String {
        val lower = name.lowercase(Locale.US)
        return when {
            lower.endsWith(".mp4") -> "video/mp4"
            lower.endsWith(".m4v") -> "video/x-m4v"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".avi") -> "video/x-msvideo"
            lower.endsWith(".mov") -> "video/quicktime"
            lower.endsWith(".ts") -> "video/mp2t"
            else -> "application/octet-stream"
        }
    }

    private fun handleTorrentStatus(req: HttpRequest, output: OutputStream, originHeader: String?) {
        val infoHash = req.path.removePrefix("/torrent/status/").trim('/')
        val st = torrentEngine.getStatus(infoHash)
        if (st == null) {
            sendText(output, 404, "Not Found", "Torrent not active", originHeader)
            return
        }
        val json = JSONObject()
            .put("infoHash", st.infoHash)
            .put("name", st.name)
            .put("state", st.state)
            .put("progress", st.progress)
            .put("fileProgress", st.fileProgress)
            .put("downloadRate", st.downloadRate)
            .put("uploadRate", st.uploadRate)
            .put("numPeers", st.numPeers)
            .put("numSeeds", st.numSeeds)
            .put("downloadedBytes", st.downloadedBytes)
            .put("totalBytes", st.totalBytes)
            .toString()
        sendBytes(
            output,
            200,
            "OK",
            corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
            json.toByteArray(StandardCharsets.UTF_8),
        )
    }

    private fun handleTorrentStop(req: HttpRequest, output: OutputStream, originHeader: String?) {
        val infoHash = req.path.removePrefix("/torrent/stop/").trim('/')
        torrentEngine.stopTorrent(infoHash, deleteFiles = true)
        sendBytes(
            output,
            200,
            "OK",
            corsHeaders(originHeader, isApi = true) + ("Content-Type" to "application/json"),
            """{"ok":true}""".toByteArray(StandardCharsets.UTF_8),
        )
    }

    private fun corsHeaders(originHeader: String?, isApi: Boolean = false): Map<String, String> {
        val o = originHeader?.takeIf { it.isNotBlank() } ?: "*"
        return mapOf(
            "Access-Control-Allow-Origin" to o,
            "Access-Control-Allow-Methods" to if (isApi) "GET, POST, PUT, DELETE, OPTIONS" else "GET, POST, HEAD, OPTIONS",
            "Access-Control-Allow-Headers" to if (isApi) {
                "Content-Type, Authorization"
            } else {
                "Content-Type, Authorization, Range, x-proxy-headers"
            },
            "Access-Control-Expose-Headers" to "Content-Range, Accept-Ranges, Content-Length, x-proxy-set-cookie",
        )
    }

    private fun sendHeadersOnly(
        output: OutputStream,
        status: Int,
        reason: String,
        headers: Map<String, String>,
    ) {
        activeTrace.get()?.let { trace ->
            if (trace.status == 0) {
                trace.status = status
            }
        }
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n")
        var hasConnection = false
        for ((k, v) in headers) {
            if (k.equals("connection", ignoreCase = true)) hasConnection = true
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        if (!hasConnection) {
            sb.append("Connection: close\r\n")
        }
        sb.append("\r\n")
        output.write(sb.toString().toByteArray(StandardCharsets.ISO_8859_1))
        output.flush()
    }

    private fun sendBytes(
        output: OutputStream,
        status: Int,
        reason: String,
        headers: Map<String, String>,
        body: ByteArray,
    ) {
        val finalHeaders = headers.toMutableMap()
        finalHeaders["Content-Length"] = body.size.toString()
        finalHeaders["Connection"] = "close"
        sendHeadersOnly(output, status, reason, finalHeaders)
        if (body.isNotEmpty()) {
            output.write(body)
        }
        output.flush()
    }

    private fun sendText(
        output: OutputStream,
        status: Int,
        reason: String,
        text: String,
        originHeader: String?,
    ) {
        val bytes = text.toByteArray(StandardCharsets.UTF_8)
        sendBytes(
            output,
            status,
            reason,
            corsHeaders(originHeader) + ("Content-Type" to "text/plain; charset=utf-8"),
            bytes,
        )
    }
}
