package org.masjid.tv

import org.junit.*
import org.junit.Assert.*
import org.junit.rules.TemporaryFolder
import java.io.*
import java.time.*
import java.util.concurrent.Executors
import java.util.zip.*

fun config()=obj("name" to "Fixture","city" to "Test","latitude" to 11.0315,"longitude" to 75.951,
    "timezone" to "Asia/Kolkata","method" to "KERALA_MWL","asrSchool" to "SHAFII","highLatitude" to "angle",
    "adjustments" to J(),"iqamat" to A(),"jumuahTime" to "12:45","language" to "alternate","theme" to "navy",
    "orientation" to "landscape","volume" to 70,"timeout" to 10,"limitMB" to 128,"quality" to 85,"fontScale" to 100,
    "textColor" to "#ffffff","screensaverMinutes" to 12,"adhanAlertSeconds" to 90)
class TestSecrets:SecretStore {
    private val map=mutableMapOf<String,String?>()
    override fun get(k:String)=map[k]
    override fun set(k:String,v:String?) {map[k]=v}
}
class CoreTest {
    @get:Rule val tmp=TemporaryFolder()
    private var now=Instant.parse("2026-12-11T03:30:00Z").epochSecond
    private val cfg=config()
    private fun provider(root:File=tmp.root)=LocalDataProvider(Vault(root){require(it.isNotEmpty())},{now})
    private fun setup(p:LocalDataProvider) {
        p.call("setup",obj("version" to 0,"config" to cfg))
        p.call("approve",obj("all" to true,"version" to 1))
    }
    private fun rule(mode:String)=obj("mode" to mode,"duration" to 30,"enabled" to true,"start" to now,"interval" to 600,
        "priority" to 5,"interruption" to "resume","missed" to "skip","end" to 0)
    @Test fun solarAndMethods() {
        val date=LocalDate.of(2026,12,11)
        val row=Solar.calculate(date,cfg)
        assertEquals(listOf("05:19","06:34","12:20","15:37","18:04","19:15"),Solar.required.map { row.getString(it) })
        val c=cfg.copy().put("asrSchool","HANAFI")
        assertEquals("16:27",Solar.calculate(date,c).getString("asr"))
        c.getJSONObject("adjustments").put("fajr",-3)
        assertEquals("05:16",Solar.calculate(date,c).getString("fajr"))
        c.put("latitude",12.97).put("longitude",77.59)
        assertNotEquals(row.toString(),Solar.calculate(date,c).toString())
        c.put("method","UMM_AL_QURA").put("timezone","Asia/Riyadh").put("latitude",24.7136).put("longitude",46.6753)
        val other=Solar.calculate(date,c)
        assertEquals(shift(other.getString("maghrib"),90),other.getString("isha"))
        for(method in Solar.methods.keys) assertEquals(8,Solar.calculate(date,c.put("method",method).put("latitude",80)).length())
    }
    @Test fun iqamatAndFriday() {
        val d=LocalDate.of(2027,1,1)
        cfg.getJSONArray("iqamat").put(obj("prayer" to "jumuah","kind" to "default","minutes" to 12))
            .put(obj("prayer" to "jumuah","kind" to "month","month" to 1,"fixed" to "13:15"))
        Solar.validate(cfg)
        val ev=Solar.events(d,cfg,Solar.calculate(d,cfg))
        assertEquals("jumuah",ev.getJSONObject(1).getString("key"))
        assertEquals("13:15",ev.getJSONObject(1).getString("iq_clock"))
        assertEquals("dhuhr",Solar.events(d.plusDays(1),cfg,Solar.calculate(d.plusDays(1),cfg)).getJSONObject(1).getString("key"))
    }
    @Test fun decadeFutureAndManual() {
        val p=provider(File(tmp.root,"fresh/local"))
        setup(p)
        val published=p.view().getJSONObject("approved")
        assertTrue(published.has("2026"))
        assertEquals(3653,(2027..2036).sumOf { y->p.call("year",obj("year" to y)).getJSONObject("prayer_timings").length() })
        val old=published.getString("2028")
        val date="2028-02-29"
        p.call("adjust",obj("version" to 2,"year" to 2028,"start" to date,"end" to date,"key" to "fajr","fixed" to "05:00"))
        assertEquals(old,p.view().getJSONObject("approved").getString("2028"))
        p.call("approve",obj("version" to 3,"year" to 2028))
        p.call("generate",obj("version" to 4,"start" to 2028,"end" to 2028))
        assertEquals("05:00",p.call("year",obj("year" to 2028,"published" to true)).getJSONObject("prayer_timings").getJSONObject(date).getString("fajr"))
        p.call("rollback",obj("version" to 5,"year" to 2028))
        assertEquals("calculated",p.call("year",obj("year" to 2028,"published" to true)).getString("source"))
        now=Instant.parse("2035-01-01T12:00:00Z").epochSecond
        p.sync()
        assertTrue(p.view().getJSONObject("draft").has("2044"))
    }
    @Test fun validation() {
        val d=LocalDate.of(2028,2,29)
        for(k in listOf("09:99","05:12","24:00")) {
            assertThrows(Exception::class.java) { Solar.checkRow(Solar.calculate(d,cfg).put("isha",k)) }
        }
        assertThrows(Exception::class.java) { Solar.validate(cfg.put("timezone","unknown")) }
        assertThrows(Exception::class.java) { assetPath("/../../pin") }
        assertThrows(Exception::class.java) { ByteArray(100).inputStream().bounded(99) }
    }
    @Test fun offlineRestartHistoryAndRestore() {
        val p=provider()
        setup(p)
        val item=obj("title" to "Notice","kind" to "announcement","enabled" to true)
        p.call("content",obj("version" to 2,"item" to item))
        val id=p.view().items("library").first().getString("id")
        p.call("schedule",obj("version" to 3,"rule" to rule("now").put("content_id",id)))
        val job=p.sync().items("commands").single()
        val reboot=provider()
        assertEquals(job.getString("id"),reboot.sync().items("commands").single().getString("id"))
        reboot.ack(job.getString("id"),obj("status" to "completed"))
        assertTrue(provider().sync().items("commands").isEmpty())
        val buffer=ByteArrayOutputStream()
        reboot.backup(buffer)
        val restored=provider(tmp.newFolder())
        restored.restore(buffer.toByteArray().inputStream())
        assertEquals(1,restored.view().items("history").size)
        assertEquals(3,restored.sync().getJSONObject("days").length())
        assertTrue(restored.sync().items("commands").isEmpty())
        val bad=ByteArrayOutputStream()
        ZipOutputStream(bad).use { it.putNextEntry(ZipEntry("../manifest.json"));it.write(byteArrayOf(1)) }
        assertThrows(Exception::class.java){restored.restore(bad.toByteArray().inputStream())}
        assertTrue(restored.ready)
    }
    @Test fun upgradePinsOldRevisionAndExpiresImmediatePlayback() {
        val p=provider()
        setup(p)
        val item=obj("title" to "Temporary","kind" to "announcement","enabled" to true)
        p.call("content",obj("version" to 2,"item" to item))
        val id=p.view().items("library").single().getString("id")
        p.call("schedule",obj("version" to 3,"rule" to rule("now").put("content_id",id)))
        p.sync()
        val record=Record(File(tmp.root,"config/manifest.json"))
        val old=record.read()!!.put("schema",1)
        val jobs=old.getJSONObject("open")
        jobs.getJSONObject(jobs.namesList().single()).put("expires",now+7200)
        record.write(old)
        now+=31
        val after=provider()
        assertTrue(after.sync().items("commands").isEmpty())
        assertEquals(2,after.view().getInt("schema"))
        assertEquals("expired",after.view().items("history").single().getString("status"))
        after.vault.clean()
        val saved=decode(File(tmp.root,"backups/schema-1.json").readBytes())
        assertEquals(1,saved.getInt("schema"))
        assertTrue(after.vault.refs(saved).all { after.vault.file(it).exists() })
    }
    @Test fun atomicRecoveryAndStaleUpdates() {
        val rec=Record(File(tmp.root,"data.json"))
        rec.write(obj("id" to 1));rec.write(obj("id" to 2))
        rec.file.writeText("bad")
        assertEquals(1,rec.read()!!.getInt("id"))
        val p=provider()
        setup(p)
        val pool=Executors.newFixedThreadPool(2)
        val results=(1..2).map { pool.submit<Boolean> { runCatching { p.call("config",obj("config" to cfg,"version" to 2)) }.isSuccess } }
        assertEquals(1,results.count { it.get() });pool.shutdown()
    }
    @Test fun recurrenceExpiryAndZone() {
        val day=LocalDate.of(2026,12,11)
        fun slot(r:J,t:Long,z:ZoneId=cfg.zone())=Scheduler.latest(r,t,z) { Solar.events(it,cfg,Solar.calculate(it,cfg)) }
        assertEquals(now,slot(rule("now"),now))
        assertNull(slot(rule("once"),now+21))
        assertEquals(now,slot(rule("hold"),now+864000))
        assertEquals(now+600,slot(rule("interval"),now+605))
        assertNull(slot(rule("interval").put("end",now+500),now+605))
        assertEquals(now+86400,slot(rule("daily"),now+86400))
        assertEquals(now+604800,slot(rule("weekly").put("weekdays",A(listOf(4))),now+604800))
        assertNull(slot(rule("weekly").put("weekdays",A(listOf(2))),now+604800))
        val t=time(day,"12:40",cfg.zone())
        assertEquals(t,slot(rule("prayer").put("prayer","jumuah").put("anchor","azan").put("offset",-5),t))
        val z=ZoneId.of("America/New_York")
        val spring=time(LocalDate.of(2027,3,13),"12:00",z)
        assertEquals(spring+82800,slot(rule("daily").put("start",spring),spring+82800,z))
        assertThrows(Exception::class.java){Scheduler.check(rule("interval").put("interval",2))}
    }
    @Test fun accessControl() {
        val secrets=TestSecrets()
        val access=Access(secrets){now}
        access.setPin("1234567")
        assertFalse(secrets.get("pin")!!.contains("1234567"))
        val code=access.start()
        val b=obj("code" to code,"pin" to "1234567")
        val (cookie,csrf)=access.login(b)
        assertThrows(Exception::class.java){access.login(b)}
        assertFalse(access.allowed(cookie,"bad",true,2))
        assertTrue(access.allowed(cookie,csrf,true,2))
        now+=121
        assertFalse(access.allowed(cookie,csrf,true,2))
        val expired=access.start()
        now+=301
        assertThrows(Exception::class.java){access.login(b.put("code",expired))}
    }
    @Test fun cachedPlaybackReconciliation() {
        val complete=obj("status" to "completed")
        assertEquals(listOf("delivered","executing","completed"),transitions("pending",complete).map { it.getString("status") })
        assertEquals(listOf(complete),transitions("executing",complete))
        assertTrue(transitions("executing",obj("status" to "delivered")).isEmpty())
        assertEquals("failed",transitions("pending",obj("status" to "failed")).single().getString("status"))
    }
    @Test fun cloudConflict() {
        val old=obj("device_id" to "d","masjid_id" to "m","version" to 5)
        assertTrue(HybridDataProvider.accepts(old,old.copy().put("version",6)))
        assertFalse(HybridDataProvider.accepts(old,old.copy().put("version",4)))
        assertFalse(HybridDataProvider.accepts(old,old.copy().put("masjid_id","different")))
    }
}
