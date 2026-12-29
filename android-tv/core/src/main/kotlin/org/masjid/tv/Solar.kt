package org.masjid.tv

import org.json.JSONArray
import org.json.JSONObject
import java.time.*
import java.util.UUID
import kotlin.math.*

typealias J = JSONObject
typealias A = JSONArray
fun obj(vararg p: Pair<String, Any?>) = J().apply { p.forEach { put(it.first, it.second ?: J.NULL) } }
fun J.copy() = J(toString())
fun J.items(k: String) = (optJSONArray(k) ?: A()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
fun J.namesList() = keys().asSequence().toList()
fun J.text(k: String, limit: Int = 140) = getString(k).trim().also { require(it.length in 1..limit) { "Check $k" } }
fun J.number(k: String, range: IntRange) = getInt(k).also { require(it in range && it.toDouble()==getDouble(k)) { "Check $k" } }
fun J.zone(): ZoneId = ZoneId.of(getString("timezone"))
fun uid() = UUID.randomUUID().toString()
fun days(start: LocalDate, end: LocalDate) = generateSequence(start) { it.plusDays(1) }.takeWhile { it <= end }
fun clock(t: String): LocalTime {
    require(Regex("([01][0-9]|2[0-3]):[0-5][0-9]").matches(t)) { "Expected HH:mm" }
    return LocalTime.parse(t)
}
fun time(d: LocalDate, t: String, z: ZoneId) = d.atTime(clock(t)).atZone(z).toEpochSecond()
fun shift(t: String, offset: Int) = clock(t).plusMinutes(offset.toLong()).toString()

/** Offline port of backend/app/prayer.py and the desktop solar equations. */
object Solar {
    val methods = mapOf("KERALA_STD" to (18.0 to 18.0), "KERALA_MWL" to (18.0 to 17.0),
        "KARACHI" to (18.0 to 18.0), "UMM_AL_QURA" to (18.5 to 0.0), "ISNA" to (15.0 to 15.0))
    val required = listOf("fajr","sunrise","dhuhr","asr","maghrib","isha")
    val keys = required + listOf("ishraq","jumuah")
    val offsets = mapOf("fajr" to 25,"dhuhr" to 15,"asr" to 15,"maghrib" to 7,"isha" to 15,"jumuah" to 15)
    private val ranks = listOf("default","weekday","month","season","ramadan","date","temporary")
    private fun Double.modulo(n: Double) = ((this % n) + n) % n

    fun validate(c: J) {
        c.text("name"); c.text("city"); c.zone()
        require(c.getDouble("latitude") in -90.0..90.0 && c.getDouble("longitude") in -180.0..180.0)
        require(c.getString("method") in methods && c.getString("asrSchool") in listOf("SHAFII","HANAFI"))
        require(c.getString("highLatitude") in listOf("middle","seventh","angle"))
        for (a in listOf("fajrAngle","ishaAngle")) if (!c.isNull(a)) require(c.getDouble(a) in 0.1..30.0)
        if (!c.isNull("ishaMinutes")) {
            c.number("ishaMinutes",1..240)
            require(c.isNull("ishaAngle")) { "Choose either Isha angle or interval" }
        }
        clock(c.getString("jumuahTime"))
        c.getJSONObject("adjustments").let { adj -> adj.namesList().forEach { require(it in keys); adj.number(it,-120..120) } }
        val seen = mutableSetOf<String>()
        for (r in c.items("iqamat")) {
            val key = r.getString("prayer")
            val kind = r.getString("kind")
            require(key in offsets && kind in ranks)
            require(r.isNull("minutes") != r.isNull("fixed")) { "Select fixed time or minutes" }
            if (!r.isNull("fixed")) clock(r.getString("fixed")) else r.number("minutes",0..240)
            if (kind=="weekday") r.number("weekday",0..6)
            if (kind=="month") r.number("month",1..12)
            if (ranks.indexOf(kind)>=3) {
                val start=LocalDate.parse(r.getString("start"))
                val end=LocalDate.parse(r.getString("end"))
                require(end>=start && (kind!="date" || end==start)) { "Invalid Iqamat range" }
            }
            val identity=listOf(key,kind,when(kind) {
                "month" -> r.getInt("month")
                "weekday" -> r.getInt("weekday")
                "default" -> ""
                else -> r.getString("start")+r.getString("end")
            }).joinToString()
            require(seen.add(identity)) { "Duplicate Iqamat rule" }
        }
    }

    fun calculate(day: LocalDate, c: J): J {
        val lon = c.getDouble("longitude")
        var lat = Math.toRadians(c.getDouble("latitude"))
        val zone = c.zone()
        val jd = day.toEpochDay() + 2440587.5 - lon / 360
        val method = c.getString("method")
        val (fa,ia) = methods.getValue(method)
        val f = if(c.isNull("fajrAngle")) fa else c.getDouble("fajrAngle")
        val i = if(c.isNull("ishaAngle")) ia else c.getDouble("ishaAngle")
        val interval = if(c.isNull("ishaMinutes")) (if(i==0.0) 90 else 0) else c.getInt("ishaMinutes")
        fun position(h: Number): Pair<Double, Double> {
            val d = jd + h.toDouble() / 24.0 - 2451545
            val g = Math.toRadians((357.529+0.98560028*d).modulo(360.0))
            val q = (280.459+0.98564736*d).modulo(360.0)
            val l = Math.toRadians(q+1.915*sin(g)+0.020*sin(2*g))
            val e = Math.toRadians(23.439-0.00000036*d)
            val ra = Math.toDegrees(atan2(cos(e)*sin(l),cos(l))).modulo(360.0)
            return asin(sin(e)*sin(l)) to (12-(q-ra)/15).modulo(24.0)
        }
        fun angle(h: Number,a: Double): Double? {
            val (decl,noon)=position(h)
            val ratio=(-sin(Math.toRadians(a))-sin(decl)*sin(lat))/(cos(decl)*cos(lat))
            if(abs(ratio)>1) return null
            return noon+(if(h.toDouble()<12) -1 else 1)*Math.toDegrees(acos(ratio))/15
        }
        if (angle(6,0.833)==null || angle(18,0.833)==null) lat=Math.toRadians(if(lat>=0) 48.5 else -48.5)
        val sunrise=angle(6,0.833)!!
        val sunset=angle(18,0.833)!!
        fun portion(a: Double)=(24-sunset+sunrise)*when(c.getString("highLatitude")) {
            "middle" -> 0.5
            "seventh" -> 1.0/7
            else -> a/60
        }
        val fajr=max(angle(5,f) ?: -24.0,sunrise-portion(f))
        val isha=if(interval>0) sunset+interval/60.0 else min(angle(19.5,i) ?: 48.0,sunset+portion(i))
        val shadow=(if(c.getString("asrSchool")=="HANAFI") 2 else 1)+tan(abs(lat-position(15).first))
        val asr=angle(15,-Math.toDegrees(atan(1/shadow))) ?: ((position(12).second+sunset)/2)
        val hours=listOf(fajr,sunrise,position(12).second+1.0/60,asr,sunset+(if(method=="KERALA_STD") 2.0/60 else 0.0),isha)
        val result=obj("jumuah" to c.getString("jumuahTime"))
        for ((k,h) in required.zip(hours)) {
            val minute=floor((h-lon/15)*60+0.5).toLong()
            result.put(k,day.atStartOfDay(ZoneOffset.UTC).plusMinutes(minute).withZoneSameInstant(zone).toLocalTime().toString())
        }
        val adj=c.getJSONObject("adjustments")
        for (k in result.namesList()) result.put(k,shift(result.getString(k),adj.optInt(k)))
        return result.put("ishraq",shift(result.getString("sunrise"),15+adj.optInt("ishraq")))
    }

    fun checkRow(row: J) {
        require(row.namesList().all { it in keys })
        val values=required.map { clock(row.getString(it)) }
        row.namesList().forEach { clock(row.getString(it)) }
        val hours=values.map { it.toSecondOfDay()/60 }.toMutableList()
        if(hours[0]>hours[1] && hours[0]>=1080) hours[0]-=1440
        if(hours[5]<hours[4] && hours[5]<360) {
            hours[5]+=1440
            require(hours[5]-hours[4]<=360) { "Isha crosses midnight by an unexpected interval" }
        }
        require(hours.zipWithNext().all { it.first < it.second }) { "Check prayer order" }
    }

    fun events(d: LocalDate,c: J,row: J): A {
        val zone=c.zone()
        val events=A()
        val friday=d.dayOfWeek==DayOfWeek.FRIDAY
        for(key in listOf("fajr",if(friday) "jumuah" else "dhuhr","asr","maghrib","isha")) {
            var date=d
            if(key=="isha" && row.getString(key)<row.getString("maghrib")) date=d.plusDays(1)
            if(key=="fajr" && row.getString(key)>row.getString("sunrise")) date=d.minusDays(1)
            val azan=time(date,row.getString(key),zone)
            val r=c.items("iqamat").filter {
                it.getString("prayer")==key && when(it.getString("kind")) {
                    "default" -> true
                    "weekday" -> d.dayOfWeek.value-1==it.getInt("weekday")
                    "month" -> d.monthValue==it.getInt("month")
                    else -> d.toString() in it.getString("start")..it.getString("end")
                }
            }.sortedBy { ranks.indexOf(it.getString("kind")) }.lastOrNull()
            val iq=if(r!=null && !r.isNull("fixed")) {
                val fixed=r.getString("fixed")
                val t=time(date,fixed,zone)
                val candidate=if(t<azan) time(date.plusDays(1),fixed,zone) else t
                require(candidate-azan<=21600) { "Check $key fixed Iqamat on $d" }
                candidate
            } else azan+60L*(r?.getInt("minutes") ?: offsets.getValue(key))
            events.put(obj("key" to key,"azan" to azan,"iqamat" to iq,
                "salah_end" to iq+20+60L*c.getInt("screensaverMinutes"),
                "iq_clock" to Instant.ofEpochSecond(iq).atZone(zone).toLocalTime().toString()))
        }
        return events
    }
}
