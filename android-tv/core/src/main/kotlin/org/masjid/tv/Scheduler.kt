package org.masjid.tv

import java.time.*

object Scheduler {
    val modes=listOf("now","hold","once","interval","daily","weekly","prayer")
    fun check(r:J) {
        val mode=r.getString("mode")
        require(mode in modes)
        val length=r.number("duration",1..86400)
        r.number("priority",0..100)
        if(mode=="interval") r.number("interval",length..31536000)
        if(mode=="prayer") {
            require(r.getString("prayer") in Solar.offsets)
            require(r.getString("anchor") in listOf("azan","iqamat","salah_end"))
            r.number("offset",-720..720)
        }
        require(r.getString("interruption") in listOf("resume","skip","reschedule"))
        require(r.getString("missed") in listOf("skip","catch_up"))
        val start=r.getLong("start")
        require(start>0 && (r.optLong("end")==0L || r.getLong("end")>start))
        if(mode=="weekly") require(r.getJSONArray("weekdays").length()>0)
        if(r.optString("from").isNotBlank() || r.optString("until").isNotBlank())
            require(clock(r.getString("from"))<clock(r.getString("until")))
    }

    fun latest(r:J,now:Long,z:ZoneId,events:(LocalDate)->A):Long? {
        if(!r.getBoolean("enabled")) return null
        val start=r.getLong("start")
        val mode=r.getString("mode")
        val end=r.optLong("end")
        if(now<start || (end>0 && now>=end)) return null
        val grace=if(mode=="hold") Long.MAX_VALUE else if(r.getString("missed")=="catch_up") 86400L else 15L
        if(mode=="now") return start.takeIf { now-start<r.getLong("duration") }
        if(mode in listOf("once","hold")) return start.takeIf { now-start<=grace }
        val today=Instant.ofEpochSecond(now).atZone(z).toLocalDate()
        val weekdays=r.optJSONArray("weekdays") ?: A()
        var best:Long?=null
        for(day in days(today.minusDays(2),today.plusDays(1))) {
            if(weekdays.length()>0 && (0 until weekdays.length()).none { weekdays.getInt(it)==day.dayOfWeek.value-1 }) continue
            val window=r.optString("from").isNotEmpty()
            val lo=if(window) time(day,r.getString("from"),z) else day.atStartOfDay(z).toEpochSecond()
            val hi=if(window) time(day,r.getString("until"),z) else day.plusDays(1).atStartOfDay(z).toEpochSecond()
            val due=when(mode) {
                "interval" -> {
                    val step=r.getLong("interval")
                    val base=if(window) lo else start
                    base+Math.floorDiv(minOf(now,hi-1)-base,step)*step
                }
                "prayer" -> {
                    val ev=events(day)
                    val event=(0 until ev.length()).map { ev.getJSONObject(it) }.find { it.getString("key")==r.getString("prayer") } ?: continue
                    event.getLong(r.getString("anchor"))+r.getLong("offset")*60
                }
                else -> {
                    val local=day.atTime(Instant.ofEpochSecond(start).atZone(z).toLocalTime())
                    val zoned=local.atZone(z)
                    if(local!=zoned.toLocalDateTime()) continue
                    zoned.toEpochSecond()
                }
            }
            if((window || mode!="prayer") && (due<lo || due>=hi)) continue
            if(due in start..now && now-due<=grace && (best==null || best<due)) best=due
        }
        return best
    }

    fun update(s:J,now:Long,events:(LocalDate)->A):Boolean {
        val cfg=s.getJSONObject("config")
        val z=cfg.zone()
        val before=s.getJSONObject("open").toString()
        val open=s.getJSONObject("open")
        val seen=s.getJSONObject("seen")
        val rules=s.items("schedules")
        val media=s.items("library").associateBy { it.getString("id") }
        for(id in open.namesList()) {
            val job=open.getJSONObject(id)
            val rule=rules.find { it.getString("id")==job.getString("schedule_id") && it.getBoolean("enabled") }
            val item=media[job.getJSONObject("content").getString("id")]
            if(job.getLong("expires")<=now || rule==null || item?.optBoolean("enabled")!=true)
                finish(s,id,"expired",now)
        }
        for(r in rules) {
            val item=media[r.getString("content_id")] ?: continue
            if(!item.getBoolean("enabled")) continue
            val mode=r.getString("mode")
            if(!cfg.optBoolean("scheduled",true) && mode !in listOf("now","hold")) continue
            val due=latest(r,now,z,events) ?: continue
            val rid=r.getString("id")
            if(seen.optLong(rid)>=due) continue
            val id=uid()
            val ttl=when(mode) {
                "hold" -> 4102444800L
                "now" -> due+r.getInt("duration")
                else -> due+7200+r.getInt("duration")+(if(r.optString("missed")=="catch_up") 86400 else 0)
            }
            val end=r.optLong("end")
            val expiry=if(end>0 && !r.optBoolean("finish")) minOf(end,ttl) else ttl
            open.put(id,obj("id" to id,"schedule_id" to rid,"status" to "executing","action" to "display",
                "due" to due,"expires" to expiry,"content" to item,"payload" to obj("content_id" to item.getString("id"),
                "duration" to if(mode=="hold") Int.MAX_VALUE else r.getInt("duration"),"priority" to r.getInt("priority"),
                "preferPoster" to cfg.optBoolean("preferPoster",true),
                "immediate" to (mode in listOf("now","hold")),"interruption" to r.getString("interruption"))))
            seen.put(rid,due)
        }
        return before!=open.toString()
    }
    fun finish(s:J,id:String,status:String,now:Long) {
        val job=s.getJSONObject("open").remove(id) as? J ?: return
        val rid=job.getString("schedule_id")
        val r=s.items("schedules").find { it.getString("id")==rid }
        val item=job.getJSONObject("content")
        val history=s.getJSONArray("history")
        history.put(obj("id" to id,"title" to item.getString("title"),"due" to job.getLong("due"),"at" to now,"status" to status))
        while(history.length()>300) history.remove(0)
        if(r?.optBoolean("temporary")==true) {
            val others=s.items("schedules").filter { it.getString("id")!=rid }
            s.put("schedules",A(others))
            if(others.none { it.getString("content_id")==item.getString("id") })
                s.put("library",A(s.items("library").filter { it.getString("id")!=item.getString("id") }))
        }
    }
}
