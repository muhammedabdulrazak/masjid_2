package org.masjid.tv

import java.io.*
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

interface SecretStore {
    fun get(k:String):String?
    fun set(k:String,v:String?)
}
private val random=SecureRandom()
fun token():String=Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32).also(random::nextBytes))

class Access(val secrets:SecretStore,val now:()->Long=::epoch) {
    val initialized get()=secrets.get("pin")!=null
    private var attempts=0
    private var blocked=0L
    private var until=0L
    private var code=""
    private var cookie=""
    private var csrf=""
    var touched=0L
        private set
    private var expires=0L
    private fun hash(pin:String,salt:String):String {
        val spec=PBEKeySpec(pin.toCharArray(),salt.toByteArray(),600000,256)
        return try { Base64.getEncoder().encodeToString(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded) }
        finally { spec.clearPassword() }
    }
    @Synchronized fun setPin(pin:String) {
        require(pin.matches(Regex("[0-9]{6,16}"))) { "Use 6–16 digits" }
        val salt=token()
        secrets.set("pin",salt+":"+hash(pin,salt))
    }
    @Synchronized fun check(pin:String) {
        checkLimit()
        val saved=secrets.get("pin") ?: error("Set up a PIN")
        if(pin.length>16 || !MessageDigest.isEqual(saved.substringAfter(':').toByteArray(),hash(pin,saved.substringBefore(':')).toByteArray())) fail()
        attempts=0
    }
    private fun checkLimit() { require(now()>=blocked) { "Wait one minute before retrying" } }
    private fun fail():Nothing {
        if(++attempts>=5) { attempts=0; blocked=now()+60 }
        error("Check the code and PIN")
    }
    @Synchronized fun start():String {
        close()
        touched=now()
        code=(10000000+random.nextInt(90000000)).toString()
        until=now()+300
        return code
    }
    @Synchronized fun login(b:J): Pair<String,String> {
        checkLimit()
        if(code.isEmpty() || now()>=until || b.optString("code")!=code) fail()
        if(initialized) check(b.optString("pin"))
        code=""
        touched=now()
        expires=now()+3600
        cookie=token()
        csrf=token()
        return cookie to csrf
    }
    @Synchronized fun allowed(session:String?,header:String?,write:Boolean,idle:Int,activity:Boolean=true):Boolean {
        if(cookie.isBlank() || session!=cookie || (write && header!=csrf) || now()>=expires || stale(idle)) return false
        if(activity) touched=now()
        return true
    }
    @Synchronized fun stale(idle:Int)=now()-touched>=idle*60 || (expires>0 && now()>=expires)
    @Synchronized fun close() { cookie=""; csrf=""; code=""; until=0; expires=0 }
}

class Administration(
    val local:LocalDataProvider,val access:Access,
    val image:(ByteArray,Int)->ByteArray,
    val cloud:()->Boolean={false}
) {
    @Synchronized fun call(action:String,b:J,bytes:ByteArray?=null):J {
        require(!cloud()) { "Cloud manages this display. Unlink on the TV to edit local data." }
        when(action) {
            "pin" -> {
                access.check(b.getString("current"))
                access.setPin(b.getString("pin"))
                return obj("ok" to true)
            }
            "setup" -> if(!access.initialized) access.setPin(b.getString("pin"))
            "view" -> return local.view().put("pinSet",access.initialized).put("clockWarning",local.clockWarning)
        }
        return local.call(action,b,bytes?.let { image(it,local.quality()) })
    }
    @Synchronized fun restore(pin:String,input:InputStream) {
        require(!cloud())
        if(access.initialized) access.check(pin) else access.setPin(pin)
        local.restore(input)
    }
}
