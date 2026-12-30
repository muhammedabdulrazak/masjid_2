package org.masjid.tv

import android.content.*
import android.graphics.*
import android.net.*
import android.security.keystore.*
import android.os.*
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.security.KeyStore
import java.util.Base64
import javax.crypto.*
import javax.crypto.spec.GCMParameterSpec

class Credentials(context:Context): SecretStore {
    private val prefs=context.getSharedPreferences("credentials",Context.MODE_PRIVATE)
    private val key by lazy {
        val alias="smart.masjid.tv"
        val store=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        store.getKey(alias,null) as? SecretKey ?: KeyGenerator.getInstance("AES","AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    @Synchronized override fun get(k:String):String? {
        val data=Base64.getDecoder().decode(prefs.getString(k,null) ?: return null)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key,GCMParameterSpec(128,data.copyOfRange(0,12)))
        cipher.updateAAD(k.toByteArray())
        return String(cipher.doFinal(data,12,data.size-12),Charsets.UTF_8)
    }
    @Synchronized override fun set(k:String,v:String?) {
        if(v==null) { check(prefs.edit().remove(k).commit()); return }
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key)
        cipher.updateAAD(k.toByteArray())
        val data=cipher.iv+cipher.doFinal(v.toByteArray())
        check(prefs.edit().putString(k,Base64.getEncoder().encodeToString(data)).commit())
    }
}
fun localAddress(context:Context):String? {
    val manager=context.getSystemService(ConnectivityManager::class.java)
    val networks=manager.allNetworks.sortedByDescending {
        manager.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)==true
    }
    for(n in networks) {
        val cap=manager.getNetworkCapabilities(n) ?: continue
        if(!cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !cap.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) continue
        val addresses=manager.getLinkProperties(n)?.linkAddresses ?: continue
        addresses.map { it.address }.firstOrNull { it is Inet4Address && it.isSiteLocalAddress }?.let { return it.hostAddress }
    }
    return null
}
fun qr(url:String):Bitmap {
    val bits=QRCodeWriter().encode(url,BarcodeFormat.QR_CODE,400,400)
    return Bitmap.createBitmap(IntArray(400*400) { if(bits[it%400,it/400]) Color.BLACK else Color.WHITE },400,400,Bitmap.Config.ARGB_8888)
}
fun cleanImage(bytes:ByteArray,quality:Int):ByteArray {
    require(bytes.size in 1..10*MB)
    val opts=BitmapFactory.Options().apply { inJustDecodeBounds=true }
    BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts)
    require(opts.outMimeType in listOf("image/jpeg","image/png","image/webp") && opts.outWidth in 1..8192 &&
        opts.outHeight in 1..8192 && opts.outWidth.toLong()*opts.outHeight<=20000000) { "Use a JPEG, PNG or WebP up to 20 MP" }
    opts.inJustDecodeBounds=false
    opts.inSampleSize=1
    while(maxOf(opts.outWidth,opts.outHeight)/opts.inSampleSize>2560) opts.inSampleSize*=2
    val bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.size,opts) ?: error("Invalid image")
    try {
        val out=ByteArrayOutputStream()
        check(bitmap.compress(if(bitmap.hasAlpha()) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG,quality,out))
        require(out.size()<=10*MB)
        return out.toByteArray()
    } finally { bitmap.recycle() }
}
class BootReceiver:BroadcastReceiver() {
    override fun onReceive(context:Context,intent:Intent) {
        if(intent.action in setOf(Intent.ACTION_BOOT_COMPLETED,
                "android.intent.action.QUICKBOOT_POWERON","com.htc.intent.action.QUICKBOOT_POWERON"))
            runCatching { context.startActivity(Intent(context,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
