package org.masjid.tv

import okhttp3.*
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicBoolean

/** Device credentials are only sent to the exact paired HTTPS origin. */
class CloudDataProvider(val origin:String,private val secrets:SecretStore) :DisplayProvider {
    private val client=OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(12,TimeUnit.SECONDS).pingInterval(25,TimeUnit.SECONDS).build()
    private var challenge=""
    private var deadline=0L
    private var link=""
    init {
        val url=java.net.URI(origin)
        require(url.scheme=="https" && url.host!=null && url.userInfo==null && url.path.isEmpty() &&
            url.query==null && url.fragment==null) { "Use an HTTPS origin without a path" }
    }
    class Denied:Exception()
    private fun request(path:String,body:J?=null): Request {
        val credential=when(path) {
            "pair" -> ""
            "claim" -> "pair=$challenge"
            else -> "device="+(secrets.get("device") ?: error("Pair again"))
        }
        val builder=Request.Builder().url("$origin/api/tv/$path").header("Origin",origin).header("X-Masjid","1")
        if(credential.isNotEmpty()) builder.header("Cookie",credential)
        if(body!=null) builder.post(body.toString().toRequestBody("application/json".toMediaType()))
        return builder.build()
    }
    private fun json(path:String,body:J?=null):J =
        client.newCall(request(path,body)).execute().use { res ->
            if(res.code==401 || res.code==403) throw Denied()
            require(res.isSuccessful) { "Cloud request failed (${res.code})" }
            val result=J(String(res.body!!.byteStream().bounded(4*MB),Charsets.UTF_8))
            for(cookie in Cookie.parseAll(res.request.url,res.headers)) when(cookie.name) {
                "pair" -> challenge=cookie.value
                "device" -> link=cookie.value
            }
            result
        }
    fun begin():J {
        val response=json("pair",J())
        deadline=epoch()+300
        return response
    }
    fun claim():Boolean {
        require(epoch()<deadline) { "Pairing code expired" }
        if(link.isBlank()) json("claim",J())
        return link.isNotBlank()
    }
    fun enable() {
        require(link.isNotBlank())
        secrets.set("device",link)
        secrets.set("origin",origin)
        link=""
    }
    fun listen(wake:()->Unit,closed:()->Unit):WebSocket =
        client.newWebSocket(request("events"),object:WebSocketListener() {
            override fun onMessage(webSocket:WebSocket,text:String) { wake() }
            override fun onClosed(webSocket:WebSocket,code:Int,reason:String) { closed() }
            override fun onFailure(webSocket:WebSocket,t:Throwable,response:Response?) { closed() }
        })
    override fun sync()=json("sync")
    override fun media(id:String):ByteArray {
        require(id.matches(Regex("[a-f0-9-]{36}")))
        return client.newCall(request("media/$id")).execute().use { r->
            require(r.isSuccessful)
            r.body!!.byteStream().bounded(10*MB)
        }
    }
    override fun report(body:J) { json("heartbeat",body) }
    override fun ack(id:String,body:J) { json("commands/$id",body) }
    fun capture(id:String,jpeg:ByteArray) {
        require(id.matches(Regex("[0-9a-f-]{36}")))
        val body=MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file","tv.jpg",jpeg.toRequestBody("image/jpeg".toMediaType())).build()
        val upload=request("commands/$id/screenshot").newBuilder().post(body).build()
        client.newCall(upload).execute().use { require(it.isSuccessful) { "Capture not accepted" } }
    }
}

// Reconcile each cached display with the server's ordered command lifecycle.
internal fun transitions(remote:String,target:J):List<J> {
    val steps=listOf("pending","delivered","executing","completed")
    val status=target.getString("status")
    if(status=="failed") return listOf(target)
    val from=steps.indexOf(remote)
    val to=steps.indexOf(status)
    require(from>=0 && to>0)
    return (from+1..to).map { if(it==to) target else obj("status" to steps[it],"error" to "") }
}

/** Cloud snapshots and the local installation never share a manifest. */
class HybridDataProvider(private val cloud:CloudDataProvider,private val root:File,
                         private val changed:()->Unit) :DisplayProvider {
    private val cache=Record(File(root,"snapshot.json"))
    private val executor=Executors.newSingleThreadScheduledExecutor()
    @Volatile private var snapshot=runCatching { cache.read() }.getOrNull()
    @Volatile private var socket:WebSocket?=null
    @Volatile private var closed=false
    @Volatile private var online=false
    @Volatile private var conflict=false
    private val requested=AtomicBoolean()
    private val pending=Record(File(root,"acks.json"))
    private var acks=pending.read() ?: J()
    @Volatile private var last:J?=null
    init { executor.scheduleWithFixedDelay({ refresh() },0,10,TimeUnit.SECONDS) }
    private fun wake() {
        if(!closed && requested.compareAndSet(false,true)) executor.execute { requested.set(false); refresh() }
    }
    private fun resource(id:String)=File(root,"media/$id").also { require(id.matches(Regex("[0-9a-f-]{36}"))) }
    private fun refresh() {
        if(closed) return
        try {
            val next=cloud.sync()
            require(next.getInt("schema_version")==1)
            if(!accepts(snapshot,next)) {
                conflict=true
                changed()
                return
            }
            val ids=mutableSetOf<String>()
            val config=next.getJSONObject("config")
            if(!config.isNull("logo")) ids.add(config.getString("logo"))
            for(cmd in next.items("commands")) {
                val content=cmd.optJSONObject("content") ?: continue
                if(content.getString("kind")!="announcement") ids.add(content.getString("id"))
            }
            for(id in ids) if(!resource(id).exists()) atomic(resource(id),cloud.media(id))
            if(closed) return
            val old=snapshot
            val different=old==null || old.optInt("version")!=next.getInt("version") ||
                old.getJSONObject("days").toString()!=next.getJSONObject("days").toString() ||
                old.getJSONArray("commands").toString()!=next.getJSONArray("commands").toString()
            if(different) cache.write(next)
            val remote=next.items("commands").associateBy { it.getString("id") }
            synchronized(this) {
                snapshot=next
                val removed=acks.namesList().filter { it !in remote }
                removed.forEach { acks.remove(it) }
                if(removed.isNotEmpty()) pending.write(acks)
            }
            File(root,"media").listFiles()?.filter { it.name !in ids }?.forEach { it.delete() }
            val work=synchronized(this) { acks.copy() }
            for(id in work.namesList()) {
                val command=remote[id] ?: continue
                val target=work.getJSONObject(id)
                for(step in transitions(command.getString("status"),target)) cloud.ack(id,step)
                synchronized(this) {
                    if(acks.optJSONObject(id)?.toString()==target.toString()) {
                        // Keep the terminal marker until the server omits that job from sync.
                        if(target.getString("status") !in listOf("completed","failed")) {
                            command.put("status",target.getString("status"))
                            acks.remove(id)
                            pending.write(acks)
                        }
                    }
                }
            }
            val wasOnline=online
            conflict=false
            online=true
            if(!wasOnline || different) changed()
            if(socket==null) socket=cloud.listen({wake()},{socket=null})
            last?.let { cloud.report(it) }
        } catch(_:CloudDataProvider.Denied) {
            online=false
            synchronized(this) { snapshot=null; cache.write(obj("blocked" to true)) }
            socket?.cancel(); socket=null
            changed()
        } catch(_:Exception) {
            if(online) { online=false;changed() }
        }
    }
    @Synchronized override fun sync():J {
        val s=snapshot?.takeUnless { it.optBoolean("blocked") }?.copy() ?: return obj("waiting" to true)
        val c=s.getJSONObject("config")
        val key=java.time.LocalDate.now(c.zone()).toString()
        if(!s.getJSONObject("days").has(key)) return obj("waiting" to true)
        val commands=s.items("commands").filter { cmd ->
            val queued=acks.optJSONObject(cmd.getString("id"))?.optString("status")
            if(queued!=null) cmd.put("status",queued)
            queued !in listOf("completed","failed") && (online || cmd.getString("action")=="display")
        }
        s.put("commands",A(commands)).put("server",epoch()).put("offline",!online).put("conflict",conflict)
        c.put("weatherEnabled",false)
        return s
    }
    override fun media(id:String)=resource(id).readBytes()
    override fun report(body:J) { last=body }
    override fun ack(id:String,body:J) {
        require(id.matches(Regex("[0-9a-f-]{36}")))
        val display=snapshot?.items("commands")?.any { it.getString("id")==id && it.getString("action")=="display" }==true
        if(display || body.getString("status") in listOf("completed","failed")) {
            synchronized(this) {
                acks.put(id,body)
                pending.write(acks)
            }
            wake()
        } else cloud.ack(id,body)
    }
    fun capture(id:String,jpeg:ByteArray) {
        require(online && snapshot?.items("commands")?.any {
            it.getString("id")==id && it.getString("action")=="screenshot"
        }==true)
        cloud.capture(id,jpeg)
    }
    fun close() { closed=true; socket?.close(1000,"disconnect"); executor.shutdownNow() }
    companion object {
        fun accepts(old:J?,current:J)=old==null || old.optBoolean("blocked") ||
            (old.getString("device_id")==current.getString("device_id") &&
            old.getString("masjid_id")==current.getString("masjid_id") && old.getInt("version")<=current.getInt("version"))
    }
}
