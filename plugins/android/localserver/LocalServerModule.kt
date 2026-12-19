package com.karuifeather.featherneko

import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import java.net.URLEncoder
import java.util.concurrent.Executors

private object LocalServerRuntime {
    private val lock = Any()
    private var torrentEngine: TorrentStreamEngine? = null
    private var httpServer: LocalHttpServer? = null
    val worker = Executors.newCachedThreadPool()

    fun getOrInit(context: Context): Pair<LocalHttpServer, TorrentStreamEngine> = synchronized(lock) {
        val engine = torrentEngine ?: TorrentStreamEngine(context.applicationContext).also {
            torrentEngine = it
        }
        val server = httpServer ?: LocalHttpServer(engine).also {
            httpServer = it
        }
        server to engine
    }
}

@ReactModule(name = LocalServerModule.NAME)
class LocalServerModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "LocalServer"
    }

    override fun getName(): String = NAME

    private fun buildServerInfoMap(
        server: LocalHttpServer,
        engine: TorrentStreamEngine,
    ) = Arguments.createMap().apply {
        val stats = server.getStatsSnapshot()
        putBoolean("running", stats.running)
        putInt("port", stats.port)
        putString("origin", stats.origin)
        putDouble("startedAtMs", stats.startedAtMs.toDouble())
        putDouble("uptimeMs", stats.uptimeMs.toDouble())
        putDouble("requestCount", stats.requestCount.toDouble())
        putInt("activeRequests", stats.activeRequests)
        putBoolean("torrentReady", true)
        putBoolean("torrentSessionRunning", engine.isRunning())
        putInt("activeTorrents", engine.activeCount())
        putDouble("lastRequestAtMs", stats.lastRequestAtMs.toDouble())
        putString("lastRequestMethod", stats.lastRequestMethod)
        putString("lastRequestPath", stats.lastRequestPath)
        putInt("lastRequestStatus", stats.lastRequestStatus)
        putString("lastError", stats.lastError)

        val logsArr = Arguments.createArray()
        for (entry in stats.recentRequests) {
            logsArr.pushMap(
                Arguments.createMap().apply {
                    putDouble("timestampMs", entry.timestampMs.toDouble())
                    putString("method", entry.method)
                    putString("path", entry.path)
                    putInt("status", entry.status)
                    putDouble("durationMs", entry.durationMs.toDouble())
                    putString("note", entry.note)
                }
            )
        }
        putArray("recentRequests", logsArr)
    }

    @ReactMethod
    fun startServer(promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (server, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                server.start()
                promise.resolve(buildServerInfoMap(server, engine))
            } catch (t: Throwable) {
                promise.reject("LOCAL_SERVER_START_ERROR", t.message, t)
            }
        }
    }

    @ReactMethod
    fun getServerInfo(promise: Promise) {
        try {
            val (server, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
            promise.resolve(buildServerInfoMap(server, engine))
        } catch (t: Throwable) {
            promise.reject("LOCAL_SERVER_INFO_ERROR", t.message, t)
        }
    }

    @ReactMethod
    fun prepareTorrent(magnetOrHash: String, promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (server, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                if (!server.isRunning()) {
                    server.start()
                }
                val meta = engine.prepareTorrent(magnetOrHash)
                val filesArr = Arguments.createArray()
                for (f in meta.files) {
                    filesArr.pushMap(
                        Arguments.createMap().apply {
                            putInt("index", f.index)
                            putString("path", f.path)
                            putString("name", f.name)
                            putDouble("bytes", f.bytes.toDouble())
                        }
                    )
                }
                val res = Arguments.createMap().apply {
                    putString("infoHash", meta.infoHash)
                    putString("name", meta.name)
                    putArray("files", filesArr)
                }
                promise.resolve(res)
            } catch (t: Throwable) {
                promise.reject("TORRENT_PREPARE_ERROR", t.message, t)
            }
        }
    }

    @ReactMethod
    fun startTorrentStream(magnetOrHash: String, fileIndex: Int, promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (server, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                val port = if (server.isRunning()) server.port else server.start()
                val infoHash = engine.parseInfoHashFromMagnet(magnetOrHash)
                val selection = try {
                    engine.selectFileForStreaming(infoHash, fileIndex)
                } catch (_: Throwable) {
                    engine.prepareTorrent(magnetOrHash)
                    engine.selectFileForStreaming(infoHash, fileIndex)
                }
                val safeFilename = URLEncoder.encode(selection.fileName, "UTF-8").replace("+", "%20")
                val streamUrl =
                    "http://127.0.0.1:$port/torrent/stream/${selection.infoHash}/${selection.fileIndex}/$safeFilename"

                val res = Arguments.createMap().apply {
                    putString("infoHash", selection.infoHash)
                    putString("name", selection.name)
                    putInt("fileIndex", selection.fileIndex)
                    putString("filePath", selection.filePath)
                    putString("fileName", selection.fileName)
                    putDouble("fileSize", selection.fileSize.toDouble())
                    putString("streamUrl", streamUrl)
                }
                promise.resolve(res)
            } catch (t: Throwable) {
                promise.reject("TORRENT_STREAM_ERROR", t.message, t)
            }
        }
    }

    @ReactMethod
    fun getTorrentStatus(infoHash: String, promise: Promise) {
        try {
            val (_, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
            val st = engine.getStatus(infoHash)
            if (st == null) {
                promise.resolve(null)
                return
            }
            val map = Arguments.createMap().apply {
                putString("infoHash", st.infoHash)
                putString("name", st.name)
                putString("state", st.state)
                putDouble("progress", st.progress)
                putDouble("fileProgress", st.fileProgress)
                putInt("downloadRate", st.downloadRate)
                putInt("uploadRate", st.uploadRate)
                putInt("numPeers", st.numPeers)
                putInt("numSeeds", st.numSeeds)
                putDouble("downloadedBytes", st.downloadedBytes.toDouble())
                putDouble("totalBytes", st.totalBytes.toDouble())
            }
            promise.resolve(map)
        } catch (t: Throwable) {
            promise.reject("TORRENT_STATUS_ERROR", t.message, t)
        }
    }

    @ReactMethod
    fun pauseTorrent(infoHash: String, promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (_, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                engine.pauseTorrent(infoHash)
                promise.resolve(true)
            } catch (t: Throwable) {
                promise.reject("TORRENT_PAUSE_ERROR", t.message, t)
            }
        }
    }

    @ReactMethod
    fun stopTorrent(infoHash: String, deleteFiles: Boolean, promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (_, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                engine.stopTorrent(infoHash, deleteFiles)
                promise.resolve(true)
            } catch (t: Throwable) {
                promise.reject("TORRENT_STOP_ERROR", t.message, t)
            }
        }
    }

    @ReactMethod
    fun clearTorrentCache(promise: Promise) {
        LocalServerRuntime.worker.execute {
            try {
                val (_, engine) = LocalServerRuntime.getOrInit(reactApplicationContext)
                engine.clearAllCache()
                promise.resolve(true)
            } catch (t: Throwable) {
                promise.reject("TORRENT_CACHE_ERROR", t.message, t)
            }
        }
    }
}
