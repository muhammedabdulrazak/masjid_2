package org.masjid.tv

import okhttp3.tls.HeldCertificate
import java.io.File
import java.net.ServerSocket
import java.nio.file.Files
import java.security.KeyStore
import java.time.Instant
import java.util.concurrent.*

fun main() {
    val dir=Files.createTempDirectory("tv-https").toFile()
    // Trust a disposable loopback certificate in this test JVM only.
    val cert=HeldCertificate.Builder().addSubjectAlternativeName("127.0.0.1").build()
    File(dir,"key.pem").writeText(cert.privateKeyPkcs8Pem())
    File(dir,"cert.pem").writeText(cert.certificatePem())
    val trust=File(dir,"test.jks")
    val secret=token()
    val store=KeyStore.getInstance("JKS")
    store.load(null,null)
    store.setCertificateEntry("server",cert.certificate)
    trust.outputStream().use { store.store(it,secret.toCharArray()) }
    System.setProperty("javax.net.ssl.trustStore",trust.absolutePath)
    System.setProperty("javax.net.ssl.trustStorePassword",secret)
    System.setProperty("javax.net.ssl.trustStoreType","JKS")
    val originPort=ServerSocket(0,0,java.net.InetAddress.getByName("127.0.0.1")).use { it.localPort }
    val origin="https://127.0.0.1:$originPort"
    val py=File("../../.venv/Scripts/python.exe").absolutePath
    val server=ProcessBuilder(py,"../../offline/cloud_test.py",dir.absolutePath,"$originPort")
        .redirectError(ProcessBuilder.Redirect.INHERIT).start()
    val input=server.inputStream.bufferedReader()
    val out=server.outputStream.bufferedWriter()
    fun step(op:String):String {
        out.write(op);out.newLine();out.flush()
        return checkNotNull(input.readLine()) { "Cloud fixture stopped" }
    }
    fun await(test:()->Boolean) {
        repeat(150) { if(test()) return; Thread.sleep(100) }
        error("Provider timeout")
    }
    val keys=TestSecrets()
    val cache=File(dir,"cache")
    var current:HybridDataProvider?=null
    try {
        check(input.readLine()=="ready")
        step("start")
        val cloud=CloudDataProvider(origin,keys)
        val code=cloud.begin().getString("code")
        check(!cloud.claim())
        step("pair $code")
        check(cloud.claim())
        cloud.enable()
        val event=CountDownLatch(1)
        val ws=cloud.listen({event.countDown()},{})
        check(event.await(6,TimeUnit.SECONDS))
        ws.close(1000,"complete")
        val at=Instant.now().toString()
        cloud.report(obj("state" to "NORMAL","version" to 1,"timestamp" to at,"orientation" to "portrait",
            "synced" to at,"app" to "test","theme" to "navy","screenshot" to true))
        val capture=step("capture")
        for(status in listOf("delivered","executing")) cloud.ack(capture,obj("status" to status))
        cloud.capture(capture,File(dir,"sample.jpg").readBytes())
        cloud.ack(capture,obj("status" to "completed"))
        step("check")
        println("PASS HTTPS pairing, WebSocket event, heartbeat and fixture screenshot upload")
        val first=HybridDataProvider(cloud,cache){}
        current=first
        await { !first.sync().optBoolean("waiting") }
        val cmd=first.sync().items("commands").single()
        val id=cmd.getString("id")
        val imageId=cmd.getJSONObject("content").getString("id")
        val image=first.media(imageId)
        first.close()
        step("stop")
        val offline=HybridDataProvider(CloudDataProvider(origin,keys),cache){}
        current=offline
        check(offline.sync().getBoolean("offline") && offline.sync().items("commands").size==1)
        check(offline.media(imageId).contentEquals(image))
        for(status in listOf("delivered","executing","completed")) offline.ack(id,obj("status" to status))
        check(offline.sync().items("commands").isEmpty())
        step("start")
        await { !offline.sync().optBoolean("offline",true) && cloud.sync().items("commands").isEmpty() }
        println("PASS cached restart, media, offline acknowledgements and automatic reconnect")
        step("revoke")
        await { offline.sync().optBoolean("waiting") }
        println("PASS blocked cache after cloud revocation")
    } finally {
        current?.close()
        out.close()
        if(!server.waitFor(8,TimeUnit.SECONDS)) server.destroyForcibly().waitFor()
        dir.deleteRecursively()
    }
}
