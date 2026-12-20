package com.karuifeather.featherneko

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Home screen widget: "Up next" (next airing episodes from the watchlist) + "Continue watching".
 * Renders only from the JSON snapshot the app writes via HomeWidgetModule; never touches the network.
 */
class HomeWidgetProvider : AppWidgetProvider() {

    private data class UpNext(val title: String, val episode: Int, val airingAtMs: Long, val url: String)
    private data class Continue(val title: String, val episode: Int, val url: String)

    companion object {
        const val PREFS = "featherneko_home_widget"
        const val KEY_SNAPSHOT = "snapshot"
        private const val ACTION_REFRESH = "com.karuifeather.featherneko.HOME_WIDGET_REFRESH"
        private const val DEEP_LINK_PREFIX = "featherneko://"
        private const val MINUTE_MS = 60_000L

        private val ROW_IDS = intArrayOf(
            R.id.home_widget_row_0,
            R.id.home_widget_row_1,
            R.id.home_widget_row_2,
        )
        private val ROW_TITLE_IDS = intArrayOf(
            R.id.home_widget_row_title_0,
            R.id.home_widget_row_title_1,
            R.id.home_widget_row_title_2,
        )
        private val ROW_SUB_IDS = intArrayOf(
            R.id.home_widget_row_sub_0,
            R.id.home_widget_row_sub_1,
            R.id.home_widget_row_sub_2,
        )

        /** Re-renders every placed instance from the stored snapshot. */
        fun updateAll(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, HomeWidgetProvider::class.java))
            if (ids.isEmpty()) {
                cancelRefresh(context)
                return
            }
            render(context, mgr, ids)
        }

        private fun render(context: Context, mgr: AppWidgetManager, ids: IntArray) {
            val nowMs = System.currentTimeMillis()
            val json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SNAPSHOT, null)
            val (upNext, cont) = parse(json)
            // The snapshot may be hours old: drop episodes that have aired since.
            val upcoming = upNext.filter { it.airingAtMs > nowMs }
            val shown = upcoming.take(ROW_IDS.size)

            for (id in ids) {
                mgr.updateAppWidget(id, buildViews(context, shown, cont, nowMs))
            }
            scheduleRefresh(context, upcoming.firstOrNull()?.airingAtMs, nowMs)
        }

        private fun parse(json: String?): Pair<List<UpNext>, Continue?> {
            if (json.isNullOrEmpty()) return Pair(emptyList(), null)
            return try {
                val root = JSONObject(json)
                val list = mutableListOf<UpNext>()
                val arr = root.optJSONArray("upNext")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val o = arr.optJSONObject(i) ?: continue
                        val url = o.optString("url", "")
                        val airingAt = o.optLong("airingAt", 0L)
                        if (airingAt <= 0L) continue
                        list.add(
                            UpNext(
                                title = o.optString("title", ""),
                                episode = o.optInt("episode", 0),
                                airingAtMs = airingAt * 1000L,
                                url = url,
                            )
                        )
                    }
                }
                list.sortBy { it.airingAtMs }
                val c = root.optJSONObject("continueWatching")?.let {
                    Continue(
                        title = it.optString("title", ""),
                        episode = it.optInt("episode", 0),
                        url = it.optString("url", ""),
                    )
                }
                Pair(list, c)
            } catch (_: Throwable) {
                Pair(emptyList(), null)
            }
        }

        private fun buildViews(
            context: Context,
            rows: List<UpNext>,
            cont: Continue?,
            nowMs: Long,
        ): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.home_widget)

            launchAppIntent(context)?.let {
                views.setOnClickPendingIntent(R.id.home_widget_header, it)
                views.setOnClickPendingIntent(R.id.home_widget_empty, it)
                views.setOnClickPendingIntent(R.id.home_widget_continue_empty, it)
            }

            for (i in ROW_IDS.indices) {
                val row = rows.getOrNull(i)
                if (row == null) {
                    views.setViewVisibility(ROW_IDS[i], View.GONE)
                    continue
                }
                views.setViewVisibility(ROW_IDS[i], View.VISIBLE)
                views.setTextViewText(ROW_TITLE_IDS[i], row.title)
                views.setTextViewText(ROW_SUB_IDS[i], upNextSubtitle(context, row, nowMs))
                deepLinkIntent(context, row.url, 10 + i)?.let {
                    views.setOnClickPendingIntent(ROW_IDS[i], it)
                }
            }
            views.setViewVisibility(R.id.home_widget_empty, if (rows.isEmpty()) View.VISIBLE else View.GONE)

            if (cont != null && cont.title.isNotEmpty()) {
                views.setViewVisibility(R.id.home_widget_continue, View.VISIBLE)
                views.setViewVisibility(R.id.home_widget_continue_empty, View.GONE)
                views.setTextViewText(R.id.home_widget_continue_title, cont.title)
                views.setTextViewText(
                    R.id.home_widget_continue_sub,
                    context.getString(R.string.home_widget_episode, cont.episode)
                )
                deepLinkIntent(context, cont.url, 20)?.let {
                    views.setOnClickPendingIntent(R.id.home_widget_continue, it)
                }
            } else {
                views.setViewVisibility(R.id.home_widget_continue, View.GONE)
                views.setViewVisibility(R.id.home_widget_continue_empty, View.VISIBLE)
            }
            return views
        }

        /** "Ep 5 · Sat 9:30 PM · in 2d 4h" (local time zone and 12/24 h preference). */
        private fun upNextSubtitle(context: Context, row: UpNext, nowMs: Long): String {
            val date = Date(row.airingAtMs)
            val time = android.text.format.DateFormat.getTimeFormat(context).format(date)
            val whenText = when {
                isSameDay(row.airingAtMs, nowMs) -> time
                isSameDay(row.airingAtMs, nowMs + 24 * 60 * MINUTE_MS) ->
                    context.getString(R.string.home_widget_tomorrow, time)
                else -> SimpleDateFormat("EEE", Locale.getDefault()).format(date) + " " + time
            }
            return context.getString(
                R.string.home_widget_up_next_sub,
                row.episode,
                whenText,
                countdown(row.airingAtMs - nowMs)
            )
        }

        private fun isSameDay(a: Long, b: Long): Boolean {
            val ca = Calendar.getInstance().apply { timeInMillis = a }
            val cb = Calendar.getInstance().apply { timeInMillis = b }
            return ca.get(Calendar.YEAR) == cb.get(Calendar.YEAR) &&
                ca.get(Calendar.DAY_OF_YEAR) == cb.get(Calendar.DAY_OF_YEAR)
        }

        private fun countdown(deltaMs: Long): String {
            val totalMin = maxOf(1L, deltaMs / MINUTE_MS)
            val days = totalMin / (24 * 60)
            val hours = (totalMin % (24 * 60)) / 60
            val mins = totalMin % 60
            return when {
                days > 0 -> "in ${days}d ${hours}h"
                hours > 0 -> "in ${hours}h ${mins}m"
                else -> "in ${mins}m"
            }
        }

        private fun pendingFlags(): Int = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

        private fun deepLinkIntent(context: Context, url: String, requestCode: Int): PendingIntent? {
            if (!url.startsWith(DEEP_LINK_PREFIX)) return launchAppIntent(context)
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                setPackage(context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            return PendingIntent.getActivity(context, requestCode, intent, pendingFlags())
        }

        private fun launchAppIntent(context: Context): PendingIntent? {
            val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
            return PendingIntent.getActivity(context, 1, intent, pendingFlags())
        }

        private fun refreshIntent(context: Context): PendingIntent {
            val intent = Intent(context, HomeWidgetProvider::class.java).setAction(ACTION_REFRESH)
            return PendingIntent.getBroadcast(context, 2, intent, pendingFlags())
        }

        /**
         * Inexact, non-wakeup alarm so aired episodes drop off and countdowns stay roughly right
         * between the 30 min system updates. No exact-alarm permission needed.
         */
        private fun scheduleRefresh(context: Context, nextAiringMs: Long?, nowMs: Long) {
            val alarm = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            if (nextAiringMs == null) {
                alarm.cancel(refreshIntent(context))
                return
            }
            val untilNext = nextAiringMs - nowMs
            val step = if (untilNext <= 60 * MINUTE_MS) 5 * MINUTE_MS else 30 * MINUTE_MS
            val at = minOf(nextAiringMs + 30_000L, nowMs + step)
            alarm.set(AlarmManager.RTC, at, refreshIntent(context))
        }

        private fun cancelRefresh(context: Context) {
            val alarm = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            alarm.cancel(refreshIntent(context))
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        render(context, appWidgetManager, appWidgetIds)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_REFRESH) {
            updateAll(context)
        }
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        cancelRefresh(context)
    }
}
