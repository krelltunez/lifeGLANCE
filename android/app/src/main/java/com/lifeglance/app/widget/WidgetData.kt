package com.lifeglance.app.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import com.lifeglance.app.R
import org.json.JSONObject
import java.time.LocalDate
import java.time.Period
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/**
 * Shared storage contract and parsing for the home-screen widgets.
 *
 * The web app (via WidgetBridgePlugin) writes a JSON snapshot into SharedPreferences.
 * The widget process reads it here. Snapshots store raw ISO dates; relative labels
 * like "in 12 days" are computed at render time so they stay correct between pushes.
 */
object WidgetData {
    const val PREFS = "lifeglance_widget"
    const val KEY_SNAPSHOT = "snapshot"
    const val KEY_PENDING_TARGET = "pending_target"
    // A chapter GLANCElauncher wants opened (MainActivity.EXTRA_LAUNCHER_CHAPTER_ID).
    const val KEY_PENDING_CHAPTER = "pending_chapter"
    const val KEY_PENDING_ACTION = "pending_action"
    // JSON { "text": ..., "subject": ... } from an ACTION_SEND text share.
    const val KEY_PENDING_SHARE = "pending_share"

    fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // optString yields "" for a missing key and (on Android's org.json) the literal
    // "null" for a JSON null; treat both as absent.
    private fun JSONObject.stringOrNull(key: String): String? =
        optString(key).takeIf { it.isNotEmpty() && it != "null" }

    data class Milestone(
        val id: String,
        val title: String,
        val date: String,          // ISO 8601
        val datePrecision: String, // year | month | day
        val color: String?,
    )

    data class Chapter(
        val id: String,
        val title: String,
        val start: String,         // ISO 8601
        val end: String?,          // ISO 8601, or null for an ongoing chapter
        val color: String?,
        val passedCount: Int,
        val totalCount: Int,
    )

    data class Snapshot(
        val next: Milestone?,
        val prev: Milestone?,
        val currentChapter: Chapter?,
        val birthday: String?,
        val onThisDay: List<Milestone>,
        val pins: Map<String, Milestone>,
        val pastCount: Int,
        val futureCount: Int,
        val totalCount: Int,
        val thisYearCount: Int,
    )

    fun readSnapshot(context: Context): Snapshot? {
        val raw = prefs(context).getString(KEY_SNAPSHOT, null) ?: return null
        return try {
            val obj = JSONObject(raw)
            val counts = obj.optJSONObject("counts")
            Snapshot(
                next = parseMilestone(obj.optJSONObject("next")),
                prev = parseMilestone(obj.optJSONObject("prev")),
                currentChapter = parseChapter(obj.optJSONObject("currentChapter")),
                birthday = obj.stringOrNull("birthday"),
                onThisDay = parseMilestoneArray(obj.optJSONArray("onThisDay")),
                pins = parsePins(obj.optJSONObject("pins")),
                pastCount = counts?.optInt("past", 0) ?: 0,
                futureCount = counts?.optInt("future", 0) ?: 0,
                totalCount = counts?.optInt("total", 0) ?: 0,
                thisYearCount = counts?.optInt("thisYear", 0) ?: 0,
            )
        } catch (e: Exception) {
            null
        }
    }

    private fun parseMilestoneArray(arr: org.json.JSONArray?): List<Milestone> {
        if (arr == null) return emptyList()
        val out = ArrayList<Milestone>(arr.length())
        for (i in 0 until arr.length()) {
            parseMilestone(arr.optJSONObject(i))?.let { out.add(it) }
        }
        return out
    }

    // { slot -> milestone | null }; only non-null slots are kept.
    private fun parsePins(obj: JSONObject?): Map<String, Milestone> {
        if (obj == null) return emptyMap()
        val out = HashMap<String, Milestone>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            parseMilestone(obj.optJSONObject(key))?.let { out[key] = it }
        }
        return out
    }

    private fun parseChapter(obj: JSONObject?): Chapter? {
        if (obj == null) return null
        val id = obj.optString("id", "")
        val start = obj.optString("start", "")
        if (id.isEmpty() || start.isEmpty()) return null
        return Chapter(
            id = id,
            title = obj.optString("title", ""),
            start = start,
            end = obj.stringOrNull("end"),
            color = obj.stringOrNull("color"),
            passedCount = obj.optInt("passedCount", 0),
            totalCount = obj.optInt("totalCount", 0),
        )
    }

    private fun parseMilestone(obj: JSONObject?): Milestone? {
        if (obj == null) return null
        val id = obj.optString("id", "")
        val date = obj.optString("date", "")
        if (id.isEmpty() || date.isEmpty()) return null
        return Milestone(
            id = id,
            title = obj.optString("title", ""),
            date = date,
            datePrecision = obj.optString("datePrecision", "day"),
            color = obj.stringOrNull("color"),
        )
    }

    // The calendar date a value falls on. The leading "yyyy-MM-dd" is the UTC date for
    // a full ISO instant ("2026-07-01T00:00:00.000Z" — matching the web's toLocalNoon
    // convention) and is also the whole value for a date-only field like birthday.
    private fun localDateOf(iso: String): LocalDate? = try {
        if (iso.length >= 10) LocalDate.parse(iso.substring(0, 10)) else null
    } catch (e: Exception) {
        null
    }

    /** Whole years between a milestone's calendar year and today (for "on this day"). */
    fun yearsAgo(iso: String, today: LocalDate = LocalDate.now()): Int {
        val date = localDateOf(iso) ?: return 0
        return (today.year - date.year).coerceAtLeast(0)
    }

    /**
     * True when a milestone shares today's month (and day, for day-precision). The On
     * This Day widget applies this at render time so the midnight refresh shows the new
     * day's matches without the app re-pushing the snapshot.
     */
    fun isOnThisDay(iso: String, precision: String, today: LocalDate = LocalDate.now()): Boolean {
        val date = localDateOf(iso) ?: return false
        if (date.monthValue != today.monthValue) return false
        return precision == "month" || date.dayOfMonth == today.dayOfMonth
    }

    /** Mirrors the web app's relativeLabel(): "in 3 days", "2 yrs, 1 mo ago", "today". */
    fun relativeLabel(context: Context, iso: String, today: LocalDate = LocalDate.now()): String {
        val date = localDateOf(iso) ?: return ""
        if (date.isEqual(today)) return context.getString(R.string.widget_rel_today)
        val past = date.isBefore(today)
        val from = if (past) date else today
        val to = if (past) today else date
        val period = Period.between(from, to)
        val totalDays = ChronoUnit.DAYS.between(from, to)
        if (period.years == 0 && totalDays <= 0) return context.getString(R.string.widget_rel_today)
        val body = durationBody(context, period.years, period.months, totalDays)
        return context.getString(if (past) R.string.widget_rel_past else R.string.widget_rel_future, body)
    }

    /**
     * "2 yrs, 1 mo" / "4 mo" / "9 days", assembled from string resources so each
     * language supplies its own unit words and its own joining (Chinese joins
     * without a comma, for example). The caller wraps it in "in …" / "… ago" /
     * "… in" framing, each of which is its own translated pattern.
     */
    private fun durationBody(context: Context, years: Int, months: Int, totalDays: Long): String {
        val res = context.resources
        return when {
            years > 0 && months > 0 -> context.getString(
                R.string.widget_dur_join,
                res.getQuantityString(R.plurals.widget_dur_years, years, years),
                res.getQuantityString(R.plurals.widget_dur_months, months, months),
            )
            years > 0      -> res.getQuantityString(R.plurals.widget_dur_years, years, years)
            totalDays > 30 -> res.getQuantityString(R.plurals.widget_dur_months, (totalDays / 30).toInt(), (totalDays / 30).toInt())
            else           -> res.getQuantityString(R.plurals.widget_dur_days, totalDays.toInt(), totalDays.toInt())
        }
    }

    /** Mirrors formatDateDisplay(): precision-aware date formatting. */
    fun formatDate(iso: String): String {
        val date = localDateOf(iso) ?: return ""
        return date.format(localizedFormatter("yMMMMd"))
    }

    fun formatDateForPrecision(iso: String, precision: String): String {
        val date = localDateOf(iso) ?: return ""
        val skeleton = when (precision) {
            "year"  -> "y"
            "month" -> "yMMMM"
            else    -> "yMMMMd"
        }
        return date.format(localizedFormatter(skeleton))
    }

    // A fixed "MMMM d, yyyy" renders English field order in every language;
    // getBestDateTimePattern turns a skeleton into the locale's own pattern
    // ("d. MMMM yyyy" for de, "y年M月d日" for zh).
    private fun localizedFormatter(skeleton: String): DateTimeFormatter {
        val locale = Locale.getDefault()
        val pattern = android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton)
        return DateTimeFormatter.ofPattern(pattern, locale)
    }

    /** Whole years between a birthday and today, or null if unset / not yet reached. */
    fun age(birthdayIso: String?, today: LocalDate = LocalDate.now()): Int? {
        val born = birthdayIso?.let { localDateOf(it) } ?: return null
        if (today.isBefore(born)) return null
        return Period.between(born, today).years
    }

    /**
     * Coarse elapsed duration from a past date to today, e.g. "2 yrs, 3 mo",
     * "4 mo", "9 days". Used for "how far into this chapter" — the caller adds
     * any framing word like "in". Returns "just started" for today/future starts.
     */
    fun durationWords(context: Context, fromIso: String, to: LocalDate = LocalDate.now()): String {
        val from = localDateOf(fromIso) ?: return ""
        if (!from.isBefore(to)) return context.getString(R.string.widget_just_started)
        val p = Period.between(from, to)
        val totalDays = ChronoUnit.DAYS.between(from, to)
        return durationBody(context, p.years, p.months, totalDays)
    }

    /** Time-elapsed progress through a bounded chapter as 0..1, or null if ongoing. */
    fun progressFraction(startIso: String, endIso: String?, today: LocalDate = LocalDate.now()): Float? {
        if (endIso == null) return null
        val start = localDateOf(startIso) ?: return null
        val end = localDateOf(endIso) ?: return null
        val total = ChronoUnit.DAYS.between(start, end).toDouble()
        if (total <= 0) return null
        val elapsed = ChronoUnit.DAYS.between(start, today).toDouble()
        return (elapsed / total).coerceIn(0.0, 1.0).toFloat()
    }

    fun weekday(today: LocalDate = LocalDate.now()): String =
        today.format(DateTimeFormatter.ofPattern("EEEE", Locale.getDefault()))

    fun todayLong(today: LocalDate = LocalDate.now()): String =
        today.format(localizedFormatter("yMMMMd"))

    /**
     * Refreshes every placed lifeGLANCE widget by broadcasting an update, which makes
     * each Glance receiver recompose and re-read the snapshot. Called from the bridge
     * plugin (on data change) and the midnight worker. @JvmStatic so Java can call it.
     */
    @JvmStatic
    fun refreshAll(context: Context) {
        val receivers = listOf(
            NextMilestoneReceiver::class.java,
            TodayWidgetReceiver::class.java,
            CurrentChapterReceiver::class.java,
            OnThisDayReceiver::class.java,
            StatsReceiver::class.java,
            AmberCountdownReceiver::class.java,
            RoseCountdownReceiver::class.java,
            TealCountdownReceiver::class.java,
            BlueCountdownReceiver::class.java,
        )
        val mgr = AppWidgetManager.getInstance(context)
        for (cls in receivers) {
            val ids = mgr.getAppWidgetIds(ComponentName(context, cls))
            if (ids.isEmpty()) continue
            val intent = Intent(context, cls).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            }
            context.sendBroadcast(intent)
        }
    }

}
