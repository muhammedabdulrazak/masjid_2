package org.masjid.tv

import java.io.*
import java.time.*

fun epoch()=Instant.now().epochSecond
interface DisplayProvider {
    fun sync():J
    fun media(id:String):ByteArray
    fun report(body:J)
    fun ack(id:String,body:J)
}
class LocalDataProvider(val vault:Vault, val now:()->Long=::epoch, val changed:()->Unit={}) :DisplayProvider {
    private var data=vault.read()
    private var last=J()
    private var nextExtension=0L
    @Volatile var clockWarning=false
    val ready get()=data?.optBoolean("ready")==true
    private fun state()=requireNotNull(data) { "Complete setup first" }
    val configured get()=data!=null
    private fun newState()=obj("schema" to LOCAL_SCHEMA,"id" to uid(),"version" to 0,"draft" to J(),"approved" to J(),
        "previous" to J(),"library" to A(),"schedules" to A(),"open" to J(),"seen" to J(),"history" to A(),"ready" to false)
    private fun verify(s:J,deep:Boolean=false) {
        require(s.getInt("schema")==LOCAL_SCHEMA) { "Unsupported schema" }
        val c=s.getJSONObject("config")
        Solar.validate(c)
        c.number("limitMB",16..512); c.number("timeout",2..60)
        c.number("volume",0..100); c.number("screensaverMinutes",1..90); c.number("adhanAlertSeconds",5..300)
        require(c.getString("theme") in listOf("navy","slate","crimson","heritage","mihrab","emerald"))
        require(c.getString("orientation") in listOf("landscape","portrait"))
        require(c.getString("language") in listOf("alternate","ar-en","ml"))
        require(c.optString("textColor").matches(Regex("#[0-9A-Fa-f]{6}")))
        c.number("fontScale",75..125); c.number("quality",50..100)
        if(c.has("beepSeconds")) c.number("beepSeconds",1..10)
        require(c.items("dhikrList").size<=100 && c.items("iqamat").size<=300)
        c.items("dhikrList").forEach { it.text("text",2000); it.number("seconds",1..1800) }
        val library=s.items("library")
        require(library.size<=500 && s.items("schedules").size<=500)
        val ids=library.associateBy { it.text("id") }
        require(ids.size==library.size)
        for(item in library) {
            require(item.getString("kind") in listOf("announcement","qr","poster","background","logo"))
            item.text("title"); require(item.optString("description").length<=3000)
            require(item.getString("id").matches(Regex("[a-f0-9-]{36}")))
        }
        for(k in listOf("logo","background")) if(!c.isNull(k)) require(ids[c.getString(k)]?.getString("kind")==k)
        s.items("schedules").forEach {
            Scheduler.check(it)
            require(ids[it.getString("content_id")]?.getString("kind") in listOf("announcement","qr","poster"))
        }
        if(deep) {
            require(s.getBoolean("ready"))
            s.getJSONArray("history"); s.getJSONObject("seen"); s.getJSONObject("open")
            for(slot in listOf("approved","draft","previous")) {
                val all=s.getJSONObject(slot)
                for(y in all.namesList()) {
                    val doc=vault.year(all.getString(y))
                    require(doc.getInt("schema_version")==1 && doc.getInt("year")==y.toInt())
                    validateRows(doc.getJSONObject("prayer_timings"),c,y.toInt())
                }
            }
        }
    }
    private fun validateRows(rows:J,c:J,y:Int) {
        require(y in 1900..2199 && rows.length()==Year.of(y).length()) { "Expected every day in $y" }
        for(d in days(LocalDate.of(y,1,1),LocalDate.of(y,12,31))) {
            val row=rows.getJSONObject(d.toString())
            Solar.checkRow(row)
            clock(row.getString("jumuah")); clock(row.getString("ishraq"))
            Solar.events(d,c,row)
        }
    }
    private fun commit(s:J,notify:Boolean=true) {
        if(notify) s.put("version",(data?.optInt("version") ?: 0)+1)
        vault.commit(s)
        data=s
        if(notify) changed()
    }
    private fun generate(s:J,y:Int,replace:Boolean=false) {
        require(y in 1900..2199)
        val c=s.getJSONObject("config")
        val slot=s.getJSONObject("draft")
        val old=slot.optString("$y",s.getJSONObject("approved").optString("$y"))
        if(old!="" && !replace) return
        val rows=J()
        for(day in days(LocalDate.of(y,1,1),LocalDate.of(y,12,31))) rows.put(day.toString(),Solar.calculate(day,c))
        val doc=obj("schema_version" to 1,"year" to y,"source" to "calculated","approved" to false,
            "timezone" to c.getString("timezone"),"generated_at" to now(),"settings" to c.copy(),"prayer_timings" to rows)
        slot.put("$y",vault.store(doc))
    }
    private fun extend(s:J) {
        val y=Instant.ofEpochSecond(now()).atZone(s.getJSONObject("config").zone()).year
        require(y in 2025..2189) { "Check Android date and time" }
        val years=(y..y+9).toMutableSet()
        if(y<=2036) years.addAll(2027..2036)
        for(year in years) generate(s,year)
    }
    private fun document(s:J,y:String,published:Boolean=false):J {
        val draft=s.getJSONObject("draft")
        val key=if(!published && draft.has(y)) draft.getString(y) else s.getJSONObject("approved").getString(y)
        return vault.year(key)
    }
    private fun day(s:J,d:LocalDate):J {
        val cfg=s.getJSONObject("config")
        val path=s.getJSONObject("approved").optString(d.year.toString())
        val row=if(path.isNotEmpty()) vault.row(path,d.toString()) else Solar.calculate(d,cfg)
        return obj("times" to row,"events" to Solar.events(d,cfg,row),"source" to if(path.isEmpty()) "automatic" else "approved")
    }
    private fun snapshot(s:J):J {
        val c=s.getJSONObject("config").copy()
        val today=Instant.ofEpochSecond(now()).atZone(c.zone()).toLocalDate()
        val rows=J()
        for(d in days(today.minusDays(1),today.plusDays(1))) rows.put(d.toString(),day(s,d))
        c.put("weatherEnabled",false).put("dhikr","").put("localMode",true)
        return obj("schema_version" to 1,"server" to now(),"days" to rows,"config" to c,"masjid_id" to s.getString("id"),
            "version" to s.getInt("version"),"device_id" to s.getString("id"),"clockWarning" to clockWarning,
            "scheduling" to (s.getJSONArray("schedules").length()>0))
    }
    @Synchronized override fun sync():J {
        if(!ready) return obj("setup" to true)
        val time=now()
        val s=state()
        if(!clockWarning && time>=nextExtension) {
            nextExtension=time+86400
            val next=s.copy()
            val before=next.getJSONObject("draft").length()
            extend(next)
            if(next.getJSONObject("draft").length()!=before) commit(next)
        }
        val current=state()
        val snap=snapshot(current)
        val next=current.copy()
        if(!clockWarning && Scheduler.update(next,time) { d->
                (snap.getJSONObject("days").optJSONObject(d.toString()) ?: day(next,d)).getJSONArray("events")
            }) commit(next,false)
        val open=state().getJSONObject("open")
        return snap.put("commands",A(open.namesList().map { open.getJSONObject(it) }))
    }
    @Synchronized override fun media(id:String):ByteArray {
        val item=state().items("library").first { it.getString("id")==id }
        return vault.file(item.getString("file")).readBytes()
    }
    @Synchronized override fun report(body:J) { last=body }
    @Synchronized override fun ack(id:String,body:J) {
        if(body.getString("status") in listOf("completed","failed") && state().getJSONObject("open").has(id)) {
            val s=state().copy()
            Scheduler.finish(s,id,body.getString("status"),now())
            commit(s,false)
        }
    }
    @Synchronized fun timeout()=data?.getJSONObject("config")?.optInt("timeout",10) ?: 10
    @Synchronized fun quality()=data?.getJSONObject("config")?.optInt("quality",85) ?: 85
    @Synchronized fun view():J {
        val s=data?.copy() ?: newState()
        if(configured) {
            val snap=snapshot(s)
            snap.put("report",last)
            s.items("library").find { it.getString("id")==last.optString("content_id") }?.let { snap.put("content",it) }
            s.put("snapshot",snap)
        }
        return s.put("server",now()).put("used",vault.usage()).put("free",vault.root.usableSpace)
    }
    @Synchronized fun backup(out:OutputStream)=vault.backup(state(),out)
    @Synchronized fun restore(input:InputStream) {
        val s=vault.restore(input)
        s.put("open",J())
        verify(s,true)
        commit(s)
    }
    @Synchronized fun call(action:String,b:J,bytes:ByteArray?=null):J {
        if(action=="view") return view()
        val s=data?.copy() ?: newState()
        if(action=="year") return document(s,b.getInt("year").toString(),b.optBoolean("published"))
        require(b.getInt("version")==s.getInt("version")) { "Data changed. Reload before saving." }
        val c=s.optJSONObject("config") ?: J()
        val draft=s.getJSONObject("draft")
        val approved=s.getJSONObject("approved")
        val previous=s.getJSONObject("previous")
        val library=s.items("library")
        val rules=s.items("schedules")
        val id=b.optString("id")
        when(action) {
            "setup","config" -> {
                require((action=="setup")==!configured)
                val config=b.getJSONObject("config")
                s.put("config",config)
                verify(s)
                if(!configured) extend(s)
                else {
                    if(c.getString("timezone")!=config.getString("timezone") && approved.length()>0)
                        require(b.optBoolean("confirmZone")) { "Confirm the timezone change and review all published wall times." }
                    if(c.getJSONArray("iqamat").toString()!=config.getJSONArray("iqamat").toString()) {
                        for(y in approved.namesList()) validateRows(document(s,y,true).getJSONObject("prayer_timings"),config,y.toInt())
                    }
                }
            }
            "generate" -> {
                val start=b.number("start",1900..2199)
                val end=b.number("end",start..minOf(2199,start+19))
                for(y in start..end) generate(s,y,true)
            }
            "approve","rollback" -> {
                val from=if(action=="approve") draft else previous
                val years=if(b.optBoolean("all")) from.namesList() else listOf(b.getInt("year").toString())
                require(years.isNotEmpty()) { "No drafts" }
                for(y in years) {
                    val key=from.getString(y)
                    val doc=vault.year(key)
                    require(doc.getString("timezone")==c.getString("timezone")) { "Timetable timezone mismatch" }
                    validateRows(doc.getJSONObject("prayer_timings"),c,y.toInt())
                    if(approved.has(y)) previous.put(y,approved.getString(y))
                    approved.put(y,vault.store(doc.put("approved",true).put("approved_at",now())))
                    if(action=="approve") draft.remove(y)
                }
                s.put("ready",true)
            }
            "adjust","import" -> {
                val y=b.number("year",1900..2199)
                generate(s,y)
                val doc=document(s,"$y")
                if(action=="import") {
                    require(b.getString("timezone")==c.getString("timezone")) { "Timezone mismatch" }
                    val rows=J()
                    b.items("rows").forEach {
                        val date=LocalDate.parse(it.getString("date"))
                        require(date.year==y && !rows.has(date.toString())) { "Wrong year or duplicate date" }
                        val t=it.getJSONObject("times")
                        if(!t.has("jumuah")) t.put("jumuah",c.getString("jumuahTime"))
                        if(!t.has("ishraq")) t.put("ishraq",shift(t.getString("sunrise"),15))
                        rows.put(date.toString(),t)
                    }
                    doc.put("prayer_timings",rows).put("source","imported")
                } else {
                    val start=LocalDate.parse(b.getString("start"))
                    val end=LocalDate.parse(b.getString("end"))
                    val k=b.getString("key")
                    require(start.year==y && end.year==y && end>=start && k in Solar.keys)
                    for(d in days(start,end)) {
                        val row=doc.getJSONObject("prayer_timings").getJSONObject(d.toString())
                        row.put(k,b.optString("fixed").ifBlank { shift(row.getString(k),b.number("offset",-180..180)) })
                    }
                    doc.put("source","manual")
                }
                validateRows(doc.getJSONObject("prayer_timings"),c,y)
                if(b.optBoolean("preview")) return obj("count" to doc.getJSONObject("prayer_timings").length())
                doc.remove("approved_at")
                draft.put("$y",vault.store(doc.put("approved",false).put("edited_at",now())))
            }
            "content" -> {
                val item=b.getJSONObject("item")
                val old=library.find { it.getString("id")==id }
                val kind=item.getString("kind")
                require(old==null || old.getString("kind")==kind)
                val key=old?.getString("id") ?: uid()
                item.put("id",key).put("created",old?.getLong("created") ?: now())
                item.remove("file")
                if(kind!="announcement") {
                    val file=if(bytes!=null) vault.put(bytes) else requireNotNull(old).getString("file")
                    item.put("file",file)
                    if(kind=="logo" || kind=="background") c.put(kind,key)
                }
                s.put("library",A(library.filter { it!==old }+item))
            }
            "delete" -> {
                require(rules.none { it.getString("content_id")==id }) { "Remove its schedules first" }
                for(k in listOf("logo","background")) if(c.optString(k)==id) c.remove(k)
                s.put("library",A(library.filter { it.getString("id")!=id }))
            }
            "schedule" -> {
                val r=b.getJSONObject("rule")
                val mode=r.getString("mode")
                fun at(k:String):Long {
                    val local=LocalDateTime.parse(r.getString(k))
                    val zoned=local.atZone(c.zone())
                    require(zoned.toLocalDateTime()==local) { "Invalid daylight saving time" }
                    return zoned.toEpochSecond()
                }
                val start=if(mode in listOf("now","hold")) now() else at("startLocal")
                val end=if(r.optString("endLocal").isEmpty()) 0L else at("endLocal")
                require(end==0L || end>now())
                require(mode!="once" || start>=now()) { "Select a future start" }
                r.put("start",start).put("end",end).put("id",uid()).put("enabled",true)
                s.put("schedules",A(rules.filter { it.getString("id")!=id }+r))
            }
            "pause","cancel" -> {
                val r=rules.first { it.getString("id")==id }
                if(action=="pause") r.put("enabled",!r.getBoolean("enabled"))
                else s.put("schedules",A(rules.filter { it!==r }))
            }
            "stop" -> s.getJSONObject("open").namesList().forEach { Scheduler.finish(s,it,"stopped",now()) }
            "clean" -> {
                s.put("schedules",A(rules.filter {
                    val end=it.optLong("end")
                    (end==0L || end>now()) && !(it.getString("mode") in listOf("once","now") && it.getLong("start")+it.getInt("duration")+86400<now())
                }))
                vault.clean()
            }
            else -> error("Unsupported request")
        }
        verify(s)
        commit(s)
        return obj("ok" to true,"version" to s.getInt("version"))
    }
}
