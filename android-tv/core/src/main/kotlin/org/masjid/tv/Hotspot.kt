package org.masjid.tv

import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.cio.*
import io.ktor.server.engine.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import io.ktor.utils.io.jvm.javaio.*
import kotlinx.coroutines.*
import java.io.*
import java.net.*
import java.util.Base64
import java.util.concurrent.Semaphore

fun mime(name:String)=when(name.substringAfterLast('.')) {
    "html" -> "text/html"
    "js" -> "application/javascript"
    "css" -> "text/css"
    "woff2" -> "font/woff2"
    "svg" -> "image/svg+xml"
    "png" -> "image/png"
    "jpg","jpeg" -> "image/jpeg"
    "json" -> "application/json"
    "wav" -> "audio/wav"
    else -> "application/octet-stream"
}
fun safeAsset(path:String)=path.matches(Regex("[a-zA-Z0-9_./-]{1,192}")) &&
    path.split('/').none { it.startsWith(".") || it.isEmpty() }
fun assetPath(url:String)=when(url) {
    "/" -> "index.html"
    "/tv/" -> "tv/index.html"
    else -> url.removePrefix("/").also { require(safeAsset(it)) }
}
fun imageMime(bytes:ByteArray)=when(bytes.first().toInt() and 255) {
    255 -> "image/jpeg"
    137 -> "image/png"
    else -> "image/webp"
}
class Hotspot(val host:String, val port:Int, val admin:Administration,
              val assets:(String)->ByteArray, val stopRequest:()->Unit, val capture:(()->ByteArray)?=null) {
    val origin="http://$host:$port"
    private val slots=Semaphore(3)
    private val access=admin.access
    private val engine=embeddedServer(CIO,host=host,port=port) {
        routing {
            get("/{rest...}") { serve(call,false) }
            post("/{rest...}") { serve(call,true) }
        }
    }
    fun start():String {
        val address=InetAddress.getByName(host)
        require(address is Inet4Address && (address.isSiteLocalAddress || address.isLoopbackAddress))
        engine.start(wait=false)
        return access.start()
    }
    fun stop() { access.close(); engine.stop(250,1200) }
    private suspend fun serve(call:ApplicationCall,write:Boolean) {
        val h=call.request.headers
        val path=call.request.path()
        call.response.header("Cache-Control","no-store")
        call.response.header("X-Content-Type-Options","nosniff")
        call.response.header("Referrer-Policy","no-referrer")
        call.response.header("Content-Security-Policy","default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'self'; base-uri 'none'; object-src 'none'; form-action 'self'")
        suspend fun deny(code:HttpStatusCode,msg:String)=call.respondText(obj("error" to msg).toString(),ContentType.Application.Json,code)
        val remote=InetAddress.getByName(call.request.local.remoteAddress)
        if(h["Host"]!="$host:$port" || !(remote.isSiteLocalAddress || remote.isLoopbackAddress) ||
            (h["Origin"]!=null && h["Origin"]!=origin) || (write && (h["Origin"]!=origin || h["X-Masjid"]!="1")))
            return deny(HttpStatusCode.Forbidden,"Use the address displayed on the TV")
        val local=admin.local
        val isLogin=path=="/api/login" && write
        if(!isLogin && (write || path.startsWith("/api/")) &&
            !access.allowed(call.request.cookies["masjid"],h["X-CSRF"],write,local.timeout(),
                write && (path!="/api/view" || h["X-Activity"]=="1")))
            return deny(HttpStatusCode.Unauthorized,"Session ended. Reopen administration on the TV.")
        // Browsers fetch scripts, fonts and styles concurrently. A refused script leaves the display blank.
        val limited=write || path.startsWith("/api/")
        if(limited && !slots.tryAcquire()) return deny(HttpStatusCode.TooManyRequests,"Try again shortly")
        try {
            withContext(Dispatchers.IO) {
                if(!write) {
                    when {
                        path=="/api/backup" -> {
                            call.response.header("Content-Disposition","attachment; filename=smart-masjid.zip")
                            call.respondOutputStream(ContentType.Application.Zip) { local.backup(this) }
                        }
                        path=="/api/screenshot" && capture!=null -> call.respondBytes(capture.invoke(),ContentType.Image.JPEG)
                        path.startsWith("/api/image/") -> {
                            val bytes=local.media(path.substringAfterLast('/'))
                            call.respondBytes(bytes,ContentType.parse(imageMime(bytes)))
                        }
                        else -> {
                            val key=assetPath(path)
                            val bytes=try { assets(key) } catch(_:IOException) {
                                return@withContext deny(HttpStatusCode.NotFound,"Missing asset")
                            }
                            call.respondBytes(bytes,ContentType.parse(mime(key)))
                        }
                    }
                    return@withContext
                }
                require(path.startsWith("/api/"))
                val action=path.removePrefix("/api/")
                val length=h["Content-Length"]?.toLongOrNull() ?: -1
                val limit=when(action) { "restore" -> 540*MB; "upload" -> 10*MB; "login" -> 2048; else -> MB }
                require(length in 0..limit.toLong()) { "Invalid request size" }
                val stream=call.receiveChannel().toInputStream()
                val result=stream.use {
                    when(action) {
                        "restore" -> {
                            admin.restore(h["X-Admin-Pin"] ?: "",it)
                            obj("ok" to true)
                        }
                        "upload" -> {
                            val b=J(String(Base64.getDecoder().decode(h["X-Item"] ?: ""),Charsets.UTF_8))
                            admin.call("content",b,it.bounded(limit))
                        }
                        "login" -> {
                            val (session,csrf)=access.login(J(String(it.bounded(limit),Charsets.UTF_8)))
                            call.response.header("Set-Cookie","masjid=$session; Path=/api; HttpOnly; SameSite=Strict; Max-Age=3600")
                            obj("csrf" to csrf)
                        }
                        "close" -> { access.close(); obj("ok" to true) }
                        else -> admin.call(action,J(String(it.bounded(limit),Charsets.UTF_8)))
                    }
                }
                call.respondText(result.toString(),ContentType.Application.Json)
                if(action=="close") stopRequest()
            }
        } catch(e:Exception) {
            if(!call.response.isCommitted) deny(HttpStatusCode.BadRequest,
                if(e is IllegalArgumentException || e is IllegalStateException) e.message?.take(160) ?: "Invalid request"
                else "Unable to process that file or request. Check its contents and TV storage.")
        } finally { if(limited) slots.release() }
    }
}
