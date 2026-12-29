package org.masjid.tv

import java.io.*
import java.nio.file.Files
import java.nio.file.StandardCopyOption.*
import java.security.MessageDigest
import java.util.zip.*

fun ByteArray.sha() = MessageDigest.getInstance("SHA-256").digest(this).joinToString("") { "%02x".format(it) }
const val MB = 1024*1024
const val LOCAL_SCHEMA = 2
fun InputStream.bounded(limit: Int): ByteArray {
    val buf=ByteArray(8192)
    val out=ByteArrayOutputStream()
    while(true) {
        val n=read(buf)
        if(n<0) break
        require(out.size()+n<=limit) { "File too large" }
        out.write(buf,0,n)
    }
    return out.toByteArray()
}
fun atomic(file: File, bytes: ByteArray) {
    file.parentFile!!.mkdirs()
    val tmp=File(file.parentFile,"."+file.name+".part")
    try {
        FileOutputStream(tmp).use { it.write(bytes); it.fd.sync() }
        Files.move(tmp.toPath(),file.toPath(),ATOMIC_MOVE,REPLACE_EXISTING)
    } finally { tmp.delete() }
}
fun checked(data: J): ByteArray {
    val raw=data.toString()
    return obj("payload" to raw,"sha256" to raw.toByteArray().sha()).toString().toByteArray()
}
fun decode(bytes: ByteArray): J {
    val outer=J(String(bytes,Charsets.UTF_8))
    val raw=outer.getString("payload")
    require(outer.getString("sha256")==raw.toByteArray().sha()) { "Damaged record" }
    return J(raw)
}
class Record(val file: File) {
    val previous=File(file.parentFile,file.name+".previous")
    fun read(): J? = if(!file.exists() && !previous.exists()) null else
        runCatching { decode(file.readBytes()) }.getOrElse { decode(previous.readBytes()) }
    fun write(data: J) {
        val raw=checked(data)
        val good=if(file.isFile) runCatching { file.readBytes().also { decode(it) } }.getOrNull() else null
        if(good!=null || !previous.exists()) atomic(previous,good ?: raw)
        atomic(file,raw)
    }
}

/** Immutable, content-addressed files. One atomic manifest commit publishes a whole revision. */
class Vault(val root: File, val inspectImage: (ByteArray)->Unit) {
    private val manifest=Record(File(root,"config/manifest.json"))
    private val beforeUpgrade=File(root,"backups/schema-1.json")
    private val asset=Regex("(media/[0-9a-f]{64}|prayer_timings/[0-9a-f]{64}/[0-9]{4}\\.json)")
    private val cache=object: LinkedHashMap<String,J>(4,0.75f,true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String,J>)=size>4
    }
    init {
        require(root.isDirectory || root.mkdirs()) { "Cannot create TV storage" }
        root.walkTopDown().filter { it.isFile && it.name.endsWith(".part") }.forEach { it.delete() }
    }
    fun usage()=root.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    fun read():J? {
        val state=manifest.read() ?: return null
        if(state.getInt("schema")==LOCAL_SCHEMA) return state
        require(state.getInt("schema")==1) { "Update this app to read the installed data" }
        // All referenced assets are immutable. Pin the old revision before publishing the new one.
        atomic(beforeUpgrade,checked(state))
        upgrade(state)
        commit(state)
        return state
    }
    private fun upgrade(state:J):J {
        if(state.getInt("schema")==1) {
            // Version 1 gave immediate displays a two-hour grace period even after a restart.
            val immediate=state.items("schedules").filter { it.getString("mode")=="now" }
                .map { it.getString("id") }.toSet()
            val jobs=state.getJSONObject("open")
            for(id in jobs.namesList()) {
                val job=jobs.getJSONObject(id)
                if(job.getString("schedule_id") in immediate) {
                    val end=job.getLong("due")+job.getJSONObject("payload").getLong("duration")
                    job.put("expires",minOf(job.getLong("expires"),end))
                }
            }
            state.put("schema",LOCAL_SCHEMA)
        }
        require(state.getInt("schema")==LOCAL_SCHEMA) { "Unsupported backup version" }
        return state
    }
    fun file(key:String):File {
        require(asset.matches(key)) { "Invalid content path" }
        return File(root,key)
    }
    private fun verify(key:String,bytes:ByteArray) {
        require(asset.matches(key) && key.split('/')[1]==bytes.sha()) { "Content checksum failed" }
    }
    fun put(bytes:ByteArray, year: Int?=null):String {
        val hash=bytes.sha()
        val key=if(year==null) "media/$hash" else "prayer_timings/$hash/$year.json"
        val f=file(key)
        if(!f.exists() || f.readBytes().sha()!=hash) {
            require(root.usableSpace>bytes.size+4L*MB) { "Free storage on the TV" }
            atomic(f,bytes)
        }
        return key
    }
    fun year(key:String):J = cache.getOrPut(key) {
        val bytes=file(key).readBytes()
        verify(key,bytes)
        J(String(bytes,Charsets.UTF_8))
    }.copy()
    fun row(key:String,day:String):J {
        if(key !in cache.keys) year(key)
        return cache.getValue(key).getJSONObject("prayer_timings").getJSONObject(day)
    }
    fun store(doc:J):String = put(doc.toString().toByteArray(),doc.getInt("year"))
    fun refs(state:J):Set<String> = buildSet {
        for(k in listOf("draft","approved","previous")) {
            val dates=state.getJSONObject(k)
            for(y in dates.namesList()) {
                val key=dates.getString(y)
                require(key.endsWith("/$y.json") && key.startsWith("prayer_timings/"))
                add(key)
            }
        }
        state.items("library").filter { it.getString("kind")!="announcement" }.forEach {
            val key=it.getString("file")
            require(key.startsWith("media/"))
            add(key)
        }
    }
    fun commit(state:J) {
        val links=refs(state)
        val total=links.sumOf { file(it).also { f->require(f.isFile) }.length() }
        require(total <= state.getJSONObject("config").getInt("limitMB").toLong()*MB) { "Storage limit exceeded" }
        manifest.write(state)
    }
    fun clean() {
        val current=read() ?: return
        val keep=refs(current)+refs(decode(manifest.previous.readBytes()))+
            (if(beforeUpgrade.exists()) refs(decode(beforeUpgrade.readBytes())) else emptySet())
        for(dir in listOf("media","prayer_timings")) File(root,dir).walkBottomUp().filter { it.isFile }.forEach {
            val path=it.relativeTo(root).invariantSeparatorsPath
            if(asset.matches(path) && path !in keep) it.delete()
        }
    }
    fun backup(state:J,out:OutputStream) {
        ZipOutputStream(out).use { zip ->
            zip.putNextEntry(ZipEntry("manifest.json"))
            zip.write(checked(state))
            zip.closeEntry()
            refs(state).forEach { key ->
                zip.putNextEntry(ZipEntry(key))
                file(key).inputStream().use { it.copyTo(zip) }
                zip.closeEntry()
            }
        }
    }
    fun restore(input:InputStream):J {
        ZipInputStream(input).use { zip ->
            require(zip.nextEntry?.name=="manifest.json") { "Select a Smart Masjid backup" }
            val state=upgrade(decode(zip.bounded(8*MB)))
            val missing=refs(state).toMutableSet()
            require(missing.size<=2048)
            var total=0L
            while(true) {
                val entry=zip.nextEntry ?: break
                val path=entry.name
                require(!entry.isDirectory && missing.remove(path)) { "Unexpected or duplicate file" }
                val media=path.startsWith("media/")
                val bytes=zip.bounded(if(media) 10*MB else MB)
                total+=bytes.size
                require(total<=512L*MB)
                verify(path,bytes)
                if(media) inspectImage(bytes)
                val year=if(media) null else path.substringAfterLast('/').take(4).toInt()
                require(put(bytes,year)==path)
            }
            require(missing.isEmpty()) { "Incomplete backup" }
            return state
        }
    }
}
