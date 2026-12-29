package org.masjid.tv

import java.io.*
import java.net.*
import java.nio.file.Files
import javax.imageio.ImageIO

/** Loopback only. The renderer client substitutes a test bridge, never shipped in the APK. */
fun main(args:Array<String>) {
    val root=Files.createTempDirectory("tv-test").toFile()
    val assets=File("../../offline/dist").canonicalFile
    var local=LocalDataProvider(Vault(root) { require(ImageIO.read(it.inputStream())!=null) })
    val admin=Administration(local,Access(TestSecrets()),{bytes,_ ->
        require(ImageIO.read(bytes.inputStream())!=null)
        bytes
    })
    val port=ServerSocket(0,0,InetAddress.getLoopbackAddress()).use { it.localPort }
    val server=Hotspot("127.0.0.1",port,admin,{File(assets,it).readBytes()},{})
    val code=server.start()
    val python=File("../../.venv/Scripts/python.exe").absolutePath
    try {
        val proc=ProcessBuilder(python,"../../offline/browser_test.py",server.origin,code)
            .redirectError(ProcessBuilder.Redirect.INHERIT).start()
        val input=proc.inputStream.bufferedReader()
        val out=proc.outputStream.bufferedWriter()
        while(true) {
            val line=input.readLine() ?: break
            val req=J(line)
            val value=when(val cmd=req.getString("cmd")) {
                "startOffline" -> {
                    server.stop()
                    local=LocalDataProvider(Vault(root){})
                    J()
                }
                "sync" -> local.sync()
                "heartbeat" -> {local.report(req.getJSONObject("body"));J()}
                else -> {
                    local.ack(cmd.substringAfter('/'),req.getJSONObject("body"))
                    J()
                }
            }
            out.write(value.toString());out.newLine();out.flush()
        }
        check(proc.waitFor()==0)
    } finally {
        server.stop()
        root.deleteRecursively()
    }
}
