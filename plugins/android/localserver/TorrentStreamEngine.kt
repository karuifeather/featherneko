package com.karuifeather.featherneko

import android.content.Context
import android.util.Log
import org.libtorrent4j.AlertListener
import org.libtorrent4j.Priority
import org.libtorrent4j.SessionHandle
import org.libtorrent4j.SessionManager
import org.libtorrent4j.SessionParams
import org.libtorrent4j.SettingsPack
import org.libtorrent4j.Sha1Hash
import org.libtorrent4j.TorrentFlags
import org.libtorrent4j.TorrentHandle
import org.libtorrent4j.TorrentInfo
import org.libtorrent4j.TorrentStatus
import org.libtorrent4j.alerts.Alert
import org.libtorrent4j.alerts.AlertType
import org.libtorrent4j.alerts.MetadataReceivedAlert
import org.libtorrent4j.alerts.PieceFinishedAlert
import org.libtorrent4j.alerts.TorrentAlert
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.max
import kotlin.math.min

data class TorrentFileEntry(
    val index: Int,
    val path: String,
    val name: String,
    val bytes: Long,
)

data class TorrentMetadataResult(
    val infoHash: String,
    val name: String,
    val files: List<TorrentFileEntry>,
)

data class TorrentStreamSelection(
    val infoHash: String,
    val name: String,
    val fileIndex: Int,
    val filePath: String,
    val fileName: String,
    val fileSize: Long,
    val file: File,
)

data class TorrentStatusSnapshot(
    val infoHash: String,
    val name: String,
    val state: String,
    val progress: Double,
    val fileProgress: Double,
    val downloadRate: Int,
    val uploadRate: Int,
    val numPeers: Int,
    val numSeeds: Int,
    val downloadedBytes: Long,
    val totalBytes: Long,
)

class TorrentStreamEngine(context: Context) {
    companion object {
        private const val TAG = "FeatherNekoTorrent"
        private const val CACHE_DIR_NAME = "featherneko-torrents"
        private const val METADATA_TIMEOUT_MS = 40_000L
        private const val PIECE_WAIT_TIMEOUT_MS = 45_000L
        private const val READAHEAD_BYTES = 8L * 1024L * 1024L
        private const val HEADER_PREFETCH_BYTES = 4L * 1024L * 1024L
        private const val TAIL_PREFETCH_BYTES = 1536L * 1024L

        private val DEFAULT_TRACKERS = listOf(
            "http://nyaa.tracker.wf:7777/announce",
            "udp://open.stealth.si:80/announce",
            "udp://tracker.opentrackr.org:1337/announce",
            "udp://exodus.desync.com:6969/announce",
            "udp://tracker.torrent.eu.org:451/announce",
            "udp://tracker.openbittorrent.com:6969/announce",
            "udp://open.demonii.com:1337/announce",
        )
    }

    private val cacheRoot = File(context.cacheDir, CACHE_DIR_NAME).apply { mkdirs() }
    private val sessionLock = Any()
    private var sessionManager: SessionManager? = null

    private val alertLock = ReentrantLock()
    private val metadataCond = alertLock.newCondition()
    private val pieceCond = alertLock.newCondition()

    private val saveDirs = ConcurrentHashMap<String, File>()
    private val activeFileSelection = ConcurrentHashMap<String, Int>()
    private val lastWindowPiece = ConcurrentHashMap<String, Int>()
    private val stoppedHashes = ConcurrentHashMap.newKeySet<String>()

    private val alertListener = object : AlertListener {
        override fun types(): IntArray = intArrayOf(
            AlertType.ADD_TORRENT.swig(),
            AlertType.METADATA_RECEIVED.swig(),
            AlertType.PIECE_FINISHED.swig(),
            AlertType.TORRENT_REMOVED.swig(),
            AlertType.TORRENT_ERROR.swig(),
        )

        override fun alert(alert: Alert<*>) {
            when (alert) {
                is MetadataReceivedAlert -> alertLock.withLock { metadataCond.signalAll() }
                is PieceFinishedAlert -> alertLock.withLock { pieceCond.signalAll() }
                is TorrentAlert<*> -> alertLock.withLock {
                    metadataCond.signalAll()
                    pieceCond.signalAll()
                }
            }
        }
    }

    fun isRunning(): Boolean = synchronized(sessionLock) {
        sessionManager?.isRunning == true
    }

    fun ensureStarted(): SessionManager = synchronized(sessionLock) {
        val existing = sessionManager
        if (existing != null && existing.isRunning) {
            return existing
        }

        val settings = SettingsPack().apply {
            setEnableDht(true)
            setEnableLsd(true)
            connectionsLimit(120)
            activeDownloads(4)
            activeSeeds(1)
            activeLimit(8)
            stopTrackerTimeout(2)
        }
        val params = SessionParams(settings).apply {
            // Avoid large mmap virtual address space usage on 32-bit Android devices.
            setPosixDiskIO()
        }

        val sm = SessionManager()
        sm.addListener(alertListener)
        sm.start(params)
        if (!sm.isDhtRunning) {
            sm.startDht()
        }
        sessionManager = sm
        Log.i(TAG, "libtorrent4j session started")
        sm
    }

    fun parseInfoHashFromMagnet(magnetOrHash: String): String {
        val trimmed = magnetOrHash.trim()
        val hex40 = Regex("^[a-fA-F0-9]{40}$")
        if (hex40.matches(trimmed)) {
            return trimmed.lowercase()
        }
        val btihHex = Regex("btih:([a-fA-F0-9]{40})", RegexOption.IGNORE_CASE).find(trimmed)
        if (btihHex != null) {
            return btihHex.groupValues[1].lowercase()
        }
        val btihBase32 = Regex("btih:([a-zA-Z2-7]{32})", RegexOption.IGNORE_CASE).find(trimmed)
        if (btihBase32 != null) {
            return base32ToHex(btihBase32.groupValues[1])
        }
        throw IllegalArgumentException("Invalid magnet link or info-hash")
    }

    private fun base32ToHex(raw: String): String {
        val alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
        val upper = raw.uppercase()
        val bits = StringBuilder(160)
        for (ch in upper) {
            val idx = alphabet.indexOf(ch)
            if (idx < 0) throw IllegalArgumentException("Invalid base32 info-hash")
            bits.append(idx.toString(2).padStart(5, '0'))
        }
        val hex = StringBuilder(40)
        var i = 0
        while (i + 4 <= bits.length && hex.length < 40) {
            val nibble = bits.substring(i, i + 4).toInt(2)
            hex.append(nibble.toString(16))
            i += 4
        }
        return hex.toString().lowercase()
    }

    private fun normalizeMagnet(magnetOrHash: String): Pair<String, String> {
        val trimmed = magnetOrHash.trim()
        val infoHash = parseInfoHashFromMagnet(trimmed)
        val base = if (trimmed.startsWith("magnet:", ignoreCase = true)) {
            trimmed
        } else {
            "magnet:?xt=urn:btih:$infoHash"
        }
        val lower = base.lowercase()
        val sb = StringBuilder(base)
        for (tr in DEFAULT_TRACKERS) {
            val encoded = URLEncoder.encode(tr, "UTF-8")
            if (!lower.contains(encoded.lowercase()) && !lower.contains(tr.lowercase())) {
                sb.append("&tr=").append(encoded)
            }
        }
        return infoHash to sb.toString()
    }

    private fun findHandle(sm: SessionManager, infoHashHex: String): TorrentHandle? {
        return try {
            val handle = sm.find(Sha1Hash.parseHex(infoHashHex))
            if (handle != null && handle.isValid) handle else null
        } catch (_: Throwable) {
            null
        }
    }

    private fun cleanupOtherTorrents(keepHash: String) {
        val sm = sessionManager ?: return
        for (hash in saveDirs.keys.toList()) {
            if (!hash.equals(keepHash, ignoreCase = true)) {
                stopTorrent(hash, deleteFiles = true)
            }
        }
        // Also prune orphaned subdirectories left from prior app runs.
        cacheRoot.listFiles()?.forEach { child ->
            if (child.isDirectory && !child.name.equals(keepHash, ignoreCase = true)) {
                val running = findHandle(sm, child.name)
                if (running == null) {
                    child.deleteRecursively()
                }
            }
        }
    }

    fun prepareTorrent(magnetOrHash: String, timeoutMs: Long = METADATA_TIMEOUT_MS): TorrentMetadataResult {
        val (infoHash, enrichedMagnet) = normalizeMagnet(magnetOrHash)
        stoppedHashes.remove(infoHash)
        val sm = ensureStarted()

        cleanupOtherTorrents(keepHash = infoHash)

        val saveDir = File(cacheRoot, infoHash).apply { mkdirs() }
        saveDirs[infoHash] = saveDir

        var handle = findHandle(sm, infoHash)
        if (handle == null) {
            sm.download(enrichedMagnet, saveDir, TorrentFlags.DEFAULT_DONT_DOWNLOAD)
        } else {
            handle.resume()
        }

        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (stoppedHashes.contains(infoHash)) {
                throw IOException("Torrent cancelled")
            }
            handle = findHandle(sm, infoHash)
            if (handle != null && handle.isValid) {
                val status = handle.status()
                val ti = if (status.hasMetadata()) handle.torrentFile() else null
                if (ti != null && ti.isValid) {
                    return extractMetadata(infoHash, ti)
                }
            }
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) break
            alertLock.withLock {
                metadataCond.await(min(remaining, 300L), TimeUnit.MILLISECONDS)
            }
        }

        stopTorrent(infoHash, deleteFiles = true)
        throw IOException("Timed out waiting for torrent peers/metadata. Try another release with more seeders.")
    }

    private fun extractMetadata(infoHash: String, ti: TorrentInfo): TorrentMetadataResult {
        val fs = ti.files()
        val files = ArrayList<TorrentFileEntry>(fs.numFiles())
        for (i in 0 until fs.numFiles()) {
            if (fs.padFileAt(i)) continue
            files.add(
                TorrentFileEntry(
                    index = i,
                    path = fs.filePath(i),
                    name = fs.fileName(i),
                    bytes = fs.fileSize(i),
                )
            )
        }
        return TorrentMetadataResult(
            infoHash = infoHash,
            name = ti.name().ifBlank { infoHash },
            files = files,
        )
    }

    fun selectFileForStreaming(infoHashRaw: String, fileIndex: Int): TorrentStreamSelection {
        val infoHash = parseInfoHashFromMagnet(infoHashRaw)
        stoppedHashes.remove(infoHash)
        val sm = ensureStarted()
        val handle = findHandle(sm, infoHash)
            ?: throw IOException("Torrent $infoHash is not active. Prepare it first.")
        val ti = handle.torrentFile()
            ?: throw IOException("Torrent metadata not ready yet.")
        val fs = ti.files()
        if (fileIndex < 0 || fileIndex >= fs.numFiles()) {
            throw IllegalArgumentException("Invalid file index $fileIndex (total ${fs.numFiles()})")
        }

        val priorities = Array(fs.numFiles()) { i ->
            if (i == fileIndex) Priority.TOP_PRIORITY else Priority.IGNORE
        }
        handle.prioritizeFiles(priorities)
        handle.setFlags(TorrentFlags.SEQUENTIAL_DOWNLOAD)

        val firstPiece = fs.pieceIndexAtFile(fileIndex)
        val lastPiece = fs.lastPieceIndexAtFile(fileIndex)
        handle.setSequentialRange(firstPiece, lastPiece)
        handle.clearPieceDeadlines()

        val pieceLen = max(1, fs.pieceLength())
        val headerPieces = max(1, ((HEADER_PREFETCH_BYTES + pieceLen - 1) / pieceLen).toInt())
        val tailPieces = max(1, ((TAIL_PREFETCH_BYTES + pieceLen - 1) / pieceLen).toInt())

        val headerEnd = min(lastPiece, firstPiece + headerPieces - 1)
        for (p in firstPiece..headerEnd) {
            handle.setPieceDeadline(p, (p - firstPiece) * 150)
        }
        val tailStart = max(headerEnd + 1, lastPiece - tailPieces + 1)
        for (p in tailStart..lastPiece) {
            handle.setPieceDeadline(p, 100 + (p - tailStart) * 150)
        }

        handle.resume()
        activeFileSelection[infoHash] = fileIndex
        lastWindowPiece.remove(infoHash)

        val saveDir = saveDirs[infoHash] ?: File(handle.savePath())
        val relPath = fs.filePath(fileIndex)
        val targetFile = File(saveDir, relPath)

        return TorrentStreamSelection(
            infoHash = infoHash,
            name = ti.name().ifBlank { infoHash },
            fileIndex = fileIndex,
            filePath = relPath,
            fileName = fs.fileName(fileIndex),
            fileSize = fs.fileSize(fileIndex),
            file = targetFile,
        )
    }

    fun getFileDescriptor(infoHashRaw: String, fileIndex: Int): TorrentStreamSelection? {
        val infoHash = runCatching { parseInfoHashFromMagnet(infoHashRaw) }.getOrNull() ?: return null
        val sm = sessionManager ?: return null
        val handle = findHandle(sm, infoHash) ?: return null
        val status = handle.status()
        if (!status.hasMetadata()) return null
        val ti = handle.torrentFile() ?: return null
        val fs = ti.files()
        if (fileIndex < 0 || fileIndex >= fs.numFiles()) return null

        if (activeFileSelection[infoHash] != fileIndex) {
            return selectFileForStreaming(infoHash, fileIndex)
        }
        val saveDir = saveDirs[infoHash] ?: File(handle.savePath())
        val relPath = fs.filePath(fileIndex)
        return TorrentStreamSelection(
            infoHash = infoHash,
            name = ti.name().ifBlank { infoHash },
            fileIndex = fileIndex,
            filePath = relPath,
            fileName = fs.fileName(fileIndex),
            fileSize = fs.fileSize(fileIndex),
            file = File(saveDir, relPath),
        )
    }

    /**
     * Stream [length] bytes starting at [startOffset] inside [fileIndex], prioritizing pieces
     * around the requested offset and waiting cleanly for libtorrent piece verification.
     */
    fun streamFileRange(
        infoHashRaw: String,
        fileIndex: Int,
        startOffset: Long,
        length: Long,
        onChunk: (ByteArray, Int) -> Unit,
    ) {
        val infoHash = parseInfoHashFromMagnet(infoHashRaw)
        val sm = ensureStarted()
        val handle = findHandle(sm, infoHash) ?: throw IOException("Torrent not active")
        val ti = handle.torrentFile() ?: throw IOException("Metadata not loaded")
        val fs = ti.files()
        if (fileIndex < 0 || fileIndex >= fs.numFiles()) {
            throw IllegalArgumentException("Invalid file index")
        }

        val fileSize = fs.fileSize(fileIndex)
        val fileBaseOffset = fs.fileOffset(fileIndex)
        val pieceLen = fs.pieceLength().toLong()
        val firstPiece = fs.pieceIndexAtFile(fileIndex)
        val lastPiece = fs.lastPieceIndexAtFile(fileIndex)

        val saveDir = saveDirs[infoHash] ?: File(handle.savePath())
        val targetFile = File(saveDir, fs.filePath(fileIndex))

        val endOffset = min(fileSize, startOffset + length)
        var pos = startOffset
        val buffer = ByteArray(64 * 1024)
        var raf: RandomAccessFile? = null

        try {
            while (pos < endOffset) {
                if (stoppedHashes.contains(infoHash)) {
                    throw IOException("Torrent stream stopped")
                }
                val currentHandle = findHandle(sm, infoHash)
                if (currentHandle == null || !currentHandle.isValid) {
                    throw IOException("Torrent handle removed")
                }

                val globalPos = fileBaseOffset + pos
                val pieceIdx = (globalPos / pieceLen).toInt()
                val offsetInPiece = (globalPos % pieceLen).toInt()
                val currentPieceSize = fs.pieceSize(pieceIdx)
                val remainingInPiece = (currentPieceSize - offsetInPiece).toLong()
                val remainingInRange = endOffset - pos
                val toReadTotal = min(remainingInPiece, remainingInRange)

                waitForPiece(infoHash, currentHandle, pieceIdx, firstPiece, lastPiece, pieceLen)

                if (raf == null) {
                    val fileWaitDeadline = System.currentTimeMillis() + 3000L
                    while (!targetFile.exists() && System.currentTimeMillis() < fileWaitDeadline) {
                        Thread.sleep(25)
                    }
                    if (!targetFile.exists()) {
                        throw IOException("Torrent file not yet created on disk")
                    }
                    raf = RandomAccessFile(targetFile, "r")
                }

                raf.seek(pos)
                var pieceRead = 0L
                while (pieceRead < toReadTotal) {
                    val want = min(buffer.size.toLong(), toReadTotal - pieceRead).toInt()
                    val n = raf.read(buffer, 0, want)
                    if (n > 0) {
                        onChunk(buffer, n)
                        pieceRead += n
                        pos += n
                    } else {
                        // Sparse file metadata can lag briefly right after piece_finished.
                        Thread.sleep(20)
                    }
                }
            }
        } finally {
            runCatching { raf?.close() }
        }
    }

    private fun waitForPiece(
        infoHash: String,
        handle: TorrentHandle,
        pieceIdx: Int,
        firstPiece: Int,
        lastPiece: Int,
        pieceLen: Long,
    ) {
        if (!handle.havePiece(pieceIdx)) {
            updateStreamingWindow(infoHash, handle, pieceIdx, firstPiece, lastPiece, pieceLen)
            val deadline = System.currentTimeMillis() + PIECE_WAIT_TIMEOUT_MS
            while (!handle.havePiece(pieceIdx)) {
                if (stoppedHashes.contains(infoHash) || !handle.isValid) {
                    throw IOException("Torrent stopped while buffering")
                }
                val rem = deadline - System.currentTimeMillis()
                if (rem <= 0) {
                    throw IOException("Timed out waiting for piece $pieceIdx (low seeders or stalled swarm)")
                }
                alertLock.withLock {
                    pieceCond.await(min(rem, 250L), TimeUnit.MILLISECONDS)
                }
            }
        } else {
            // Keep pre-buffering ahead smoothly while reading cached pieces.
            updateStreamingWindow(infoHash, handle, pieceIdx, firstPiece, lastPiece, pieceLen)
        }
    }

    private fun updateStreamingWindow(
        infoHash: String,
        handle: TorrentHandle,
        currentPiece: Int,
        firstPiece: Int,
        lastPiece: Int,
        pieceLen: Long,
    ) {
        val prev = lastWindowPiece[infoHash]
        val readaheadPieces = max(2, ((READAHEAD_BYTES + pieceLen - 1) / pieceLen).toInt())
        if (prev != null && currentPiece >= prev && currentPiece <= prev + max(1, readaheadPieces / 4)) {
            return
        }
        lastWindowPiece[infoHash] = currentPiece
        handle.setSequentialRange(currentPiece, lastPiece)

        val windowEnd = min(lastPiece, currentPiece + readaheadPieces)
        for (p in currentPiece..windowEnd) {
            if (!handle.havePiece(p)) {
                handle.setPieceDeadline(p, (p - currentPiece) * 200)
            }
        }
        if (prev != null && prev < currentPiece) {
            val clearStart = max(firstPiece, prev)
            for (p in clearStart until currentPiece) {
                handle.resetPieceDeadline(p)
            }
        }
    }

    fun getStatus(infoHashRaw: String): TorrentStatusSnapshot? {
        val infoHash = runCatching { parseInfoHashFromMagnet(infoHashRaw) }.getOrNull() ?: return null
        val sm = sessionManager ?: return null
        val handle = findHandle(sm, infoHash) ?: return null
        val status: TorrentStatus = handle.status()

        var fileProg = status.progress().toDouble()
        val selected = activeFileSelection[infoHash]
        if (selected != null && status.hasMetadata()) {
            val ti = handle.torrentFile()
            val progressArr = handle.fileProgress(TorrentHandle.PIECE_GRANULARITY)
            if (ti != null && selected < progressArr.size) {
                val fSize = max(1L, ti.files().fileSize(selected))
                fileProg = min(1.0, progressArr[selected].toDouble() / fSize.toDouble())
            }
        }

        return TorrentStatusSnapshot(
            infoHash = infoHash,
            name = status.name().ifBlank { infoHash },
            state = status.state().name.lowercase(),
            progress = status.progress().toDouble(),
            fileProgress = fileProg,
            downloadRate = status.downloadRate(),
            uploadRate = status.uploadRate(),
            numPeers = status.numPeers(),
            numSeeds = status.numSeeds(),
            downloadedBytes = status.totalWantedDone(),
            totalBytes = status.totalWanted(),
        )
    }

    fun pauseTorrent(infoHashRaw: String) {
        val infoHash = runCatching { parseInfoHashFromMagnet(infoHashRaw) }.getOrNull() ?: return
        val sm = sessionManager ?: return
        val handle = findHandle(sm, infoHash) ?: return
        handle.pause()
    }

    fun stopTorrent(infoHashRaw: String, deleteFiles: Boolean = true) {
        val infoHash = runCatching { parseInfoHashFromMagnet(infoHashRaw) }.getOrNull() ?: return
        stoppedHashes.add(infoHash)
        alertLock.withLock {
            metadataCond.signalAll()
            pieceCond.signalAll()
        }

        val sm = sessionManager
        if (sm != null) {
            val handle = findHandle(sm, infoHash)
            if (handle != null) {
                if (deleteFiles) {
                    sm.remove(handle, SessionHandle.DELETE_FILES)
                } else {
                    sm.remove(handle)
                }
            }
        }
        activeFileSelection.remove(infoHash)
        lastWindowPiece.remove(infoHash)
        val dir = saveDirs.remove(infoHash) ?: File(cacheRoot, infoHash)
        if (deleteFiles && dir.exists()) {
            dir.deleteRecursively()
        }
    }

    fun clearAllCache() {
        for (hash in saveDirs.keys.toList()) {
            stopTorrent(hash, deleteFiles = true)
        }
        cacheRoot.listFiles()?.forEach { it.deleteRecursively() }
    }

    fun activeCount(): Int = synchronized(sessionLock) {
        sessionManager?.let { sm ->
            saveDirs.keys.count { findHandle(sm, it) != null }
        } ?: 0
    }
}
