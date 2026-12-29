package org.masjid.tv

import android.app.*
import android.content.*
import android.graphics.*
import android.net.Uri
import android.os.*
import android.provider.Settings
import android.text.InputType
import android.view.*
import android.webkit.*
import android.widget.*
import java.io.*
import java.util.concurrent.*
import java.util.concurrent.atomic.AtomicReference
import java.time.LocalDate
import java.util.Base64

private const val HOME="https://appassets.androidplatform.net"
class MainActivity:Activity() {
    private val worker=Executors.newSingleThreadExecutor()
    private val network=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    private lateinit var credentials:Credentials
    private lateinit var local:LocalDataProvider
    private lateinit var admin:Administration
    private lateinit var display:WebView
    private lateinit var panel:WebView
    private var upload:ValueCallback<Array<Uri>>?=null
    private var restorePin=""
    @Volatile private var cloud:HybridDataProvider?=null
    private var pending:CloudDataProvider?=null
    private var server:Hotspot?=null
    private var pairing:AlertDialog?=null
    private var unlockedUntil=0L
    private var baseline=System.currentTimeMillis()-SystemClock.elapsedRealtime()
    private var warning=false
    private var chooser=false
    private val provider:DisplayProvider get()=cloud ?: local
    private fun toast(msg:String) { main.post { Toast.makeText(this,msg,Toast.LENGTH_LONG).show() } }
    private fun script(view:WebView,code:String) { main.post { if(!isDestroyed) view.evaluateJavascript(code,null) } }
    private fun update() {
        if(::display.isInitialized) script(display,"window.refreshMasjid?.()")
        main.post {
            if(!isDestroyed && ::panel.isInitialized && (local.ready || cloud!=null) && panel.visibility==View.VISIBLE &&
                panel.url?.contains("setup") == true) hidePanel()
        }
    }
    override fun onCreate(savedInstanceState:Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        credentials=Credentials(this)
        val root=File(filesDir,"local")
        try {
            local=LocalDataProvider(Vault(root) { cleanImage(it,85) },changed=::update)
        } catch(e:Exception) {
            val quarantine=File(filesDir,"recovery-"+uid())
            if(!root.renameTo(quarantine)) { toast("Storage recovery required. Keep app data.");finish();return }
            local=LocalDataProvider(Vault(root) { cleanImage(it,85) },changed=::update)
            toast("Damaged data preserved. Restore a backup from the setup screen.")
        }
        admin=Administration(local,Access(credentials),::cleanImage) { cloud!=null }
        val layout=FrameLayout(this)
        display=web(false)
        panel=web(true)
        layout.addView(display)
        layout.addView(panel)
        setContentView(layout)
        credentials.get("origin")?.let { connect(CloudDataProvider(it,credentials)) }
        display.loadUrl("$HOME/tv/?online")
        if(local.ready || cloud!=null) hidePanel() else if(admin.access.initialized) {
            hidePanel()
            authorize { showPanel() }
        } else showPanel()
        validateTime()
        main.postDelayed(monitor,5000)
    }
    private fun connect(remote:CloudDataProvider) {
        shutdown()
        val identity=credentials.get("device")!!.toByteArray().sha()
        cloud=HybridDataProvider(remote,File(filesDir,"sync/$identity"),::update)
    }
    private fun validateTime() {
        val diff=System.currentTimeMillis()-SystemClock.elapsedRealtime()
        if(kotlin.math.abs(diff-baseline)>120000) warning=true
        baseline=diff
        val old=local.clockWarning
        local.clockWarning=warning || LocalDate.now().year !in 2025..2189 || System.currentTimeMillis()<BuildConfig.BUILD_TIME-86400000L
        if(old!=local.clockWarning) update()
    }
    private val monitor=object:Runnable {
        override fun run() {
            validateTime()
            server?.let {
                if(it.host!=localAddress(this@MainActivity) || admin.access.stale(local.timeout())) shutdown()
            }
            if(panel.visibility==View.VISIBLE && local.ready && SystemClock.elapsedRealtime()>unlockedUntil) hidePanel()
            main.postDelayed(this,5000)
        }
    }
    override fun onWindowFocusChanged(focus:Boolean) {
        super.onWindowFocusChanged(focus)
        if(focus) window.decorView.systemUiVisibility=View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
    }
    private fun showPanel() {
        unlockedUntil=SystemClock.elapsedRealtime()+600000
        panel.visibility=View.VISIBLE
        panel.loadUrl("$HOME/?tv"+if(!local.ready && cloud==null) "&setup" else "")
        panel.requestFocus()
    }
    private fun hidePanel() {
        panel.visibility=View.GONE
        panel.loadUrl("about:blank")
        unlockedUntil=0
        display.requestFocus()
    }
    private fun web(isAdmin:Boolean):WebView=WebView(this).apply {
        setBackgroundColor(Color.rgb(6,24,35))
        settings.javaScriptEnabled=true
        settings.domStorageEnabled=true
        settings.allowFileAccess=false
        settings.allowContentAccess=false
        settings.mediaPlaybackRequiresUserGesture=false
        settings.mixedContentMode=WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.setGeolocationEnabled(false)
        addJavascriptInterface(Bridge(this,isAdmin),"MasjidDevice")
        webViewClient=object:WebViewClient() {
            override fun shouldOverrideUrlLoading(view:WebView,req:WebResourceRequest)=true
            override fun shouldInterceptRequest(view:WebView,req:WebResourceRequest):WebResourceResponse {
                val url=req.url
                return try {
                    require(url.scheme=="https" && url.authority=="appassets.androidplatform.net" && req.method=="GET")
                    val path=url.path!!
                    if(path.startsWith("/api/image/")) {
                        val bytes=provider.media(path.substringAfterLast('/'))
                        WebResourceResponse(imageMime(bytes),null,bytes.inputStream())
                    } else {
                        val name=assetPath(path)
                        WebResourceResponse(mime(name),if(name.endsWith(".html") || name.endsWith(".js") || name.endsWith(".css")) "utf-8" else null,assets.open(name))
                    }
                } catch(_:Exception) {
                    WebResourceResponse("text/plain","UTF-8",404,"Not available",emptyMap(),ByteArrayInputStream(ByteArray(0)))
                }
            }
            override fun onRenderProcessGone(v:WebView,detail:RenderProcessGoneDetail):Boolean {
                (v.parent as? ViewGroup)?.removeView(v)
                v.destroy()
                recreate()
                return true
            }
        }
        if(isAdmin) webChromeClient=object:WebChromeClient() {
            override fun onShowFileChooser(view:WebView,cb:ValueCallback<Array<Uri>>,p:FileChooserParams):Boolean {
                upload?.onReceiveValue(null)
                upload=cb
                if(!pick(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"),10)) { upload=null;cb.onReceiveValue(null) }
                return true
            }
        }
    }
    private fun pick(intent:Intent,code:Int):Boolean=try {
        startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE),code)
        chooser=true
        true
    } catch(_:ActivityNotFoundException) { toast("No file picker. Use phone administration.");false }
    override fun onActivityResult(requestCode:Int,resultCode:Int,data:Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        chooser=false
        val uri=data?.data?.takeIf { resultCode==RESULT_OK && it.scheme=="content" }
        if(requestCode==10) { upload?.onReceiveValue(uri?.let { arrayOf(it) });upload=null;return }
        val pin=restorePin
        restorePin=""
        if(uri!=null) worker.execute {
            try {
                if(requestCode==11) contentResolver.openOutputStream(uri)!!.use(local::backup)
                else contentResolver.openInputStream(uri)!!.use { admin.restore(pin,it) }
                toast("Transfer complete")
                main.post { if(requestCode==12) hidePanel() }
            } catch(_:Exception) { toast("Transfer failed. Check PIN, file and storage.") }
        }
    }
    inner class Bridge(val view:WebView,val management:Boolean) {
        @JavascriptInterface fun invoke(seq:Int,method:String,raw:String) {
            if(raw.length>16*MB) return
            val queue=if(method.startsWith("cloud.")) network else worker
            queue.execute {
                val result=try {
                    val b=J(raw)
                    val value=if(management) {
                        require(SystemClock.elapsedRealtime()<unlockedUntil) { "Reopen settings" }
                        when(method) {
                            "hotspot" -> { main.post { hotspot() };J() }
                            "back" -> { main.post { hidePanel() };J() }
                            "backup" -> { main.post { pick(Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/zip").putExtra(Intent.EXTRA_TITLE,"smart-masjid.zip"),11) };J() }
                            "restore" -> { restorePin=b.getString("pin");main.post { pick(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"),12) };J() }
                            "upload" -> {
                                val bytes=Base64.getDecoder().decode(b.remove("file") as String)
                                admin.call("content",b,bytes)
                            }
                            "cloud.begin" -> {
                                if(!admin.access.initialized) admin.access.setPin(b.getString("pin")) else admin.access.check(b.getString("pin"))
                                pending=CloudDataProvider(b.getString("origin"),credentials)
                                pending!!.begin()
                            }
                            "cloud.claim" -> obj("paired" to pending!!.claim())
                            "cloud.confirm" -> {
                                require(b.getBoolean("confirm"))
                                val next=pending!!
                                next.enable()
                                pending=null
                                main.post { connect(next);hidePanel();display.reload() }
                                J()
                            }
                            "identity" -> obj("linked" to (cloud!=null),"pinSet" to admin.access.initialized,"version" to BuildConfig.VERSION_NAME)
                            else -> admin.call(method,b)
                        }
                    } else when {
                        method=="sync" -> if(local.clockWarning) obj("invalidClock" to true) else provider.sync()
                        method=="heartbeat" -> { provider.report(b); J() }
                        method=="cloud.capture" -> { requireNotNull(cloud).capture(b.getString("id"),screenshot());J() }
                        method.startsWith("commands/") -> { provider.ack(method.substringAfter('/'),b);J() }
                        else -> error("Unsupported operation")
                    }
                    obj("value" to value)
                } catch(e:Exception) { obj("error" to (e.message ?: "Check settings").take(200)) }
                script(view,"window.masjidReply?.($seq,"+J.quote(result.toString())+")")
            }
        }
    }
    private fun authorize(after:()->Unit) {
        if(!admin.access.initialized) { after();return }
        val input=EditText(this).apply { inputType=InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD }
        AlertDialog.Builder(this).setTitle("Administrator PIN").setView(input).setNegativeButton("Cancel",null)
            .setPositiveButton("Continue") { _,_ ->
                val pin=input.text.toString()
                worker.execute { try { admin.access.check(pin); main.post { after() } } catch(_:Exception) { toast("Check PIN or wait a minute") } }
            }.show()
    }
    private fun menu() {
        val actions=linkedMapOf<String,()->Unit>()
        if(cloud==null) {
            if(server==null) actions["Local administration"]={ authorize { hotspot() } }
            else actions["Stop local administration"]={ shutdown() }
            actions["Settings on TV"]={ authorize { showPanel() } }
        } else actions["Disconnect cloud and return to standalone"]={ authorize {
            AlertDialog.Builder(this).setMessage("Disconnect and use the separate local installation? Revoke this TV on the server too.")
                .setPositiveButton("Disconnect") { _,_ ->
                    cloud?.close();cloud=null
                    credentials.set("origin",null);credentials.set("device",null)
                    display.reload()
                    if(!local.ready) showPanel()
                }.setNegativeButton("Cancel",null).show()
        } }
        actions["Android date and time"]={ runCatching { startActivity(Intent(Settings.ACTION_DATE_SETTINGS)) };Unit }
        actions["Clock is correct · resume alerts"]={ authorize { warning=false;validateTime();display.reload() } }
        actions["Close app"]={ finish() }
        AlertDialog.Builder(this).setTitle("Smart Masjid  "+BuildConfig.VERSION_NAME)
            .setItems(actions.keys.toTypedArray()) { _,i -> actions.values.elementAt(i)() }.show()
    }
    private fun screenshot():ByteArray {
        val task=FutureTask {
            val scale=minOf(1f,1280f/maxOf(display.width,display.height))
            val bmp=Bitmap.createBitmap((display.width*scale).toInt(),(display.height*scale).toInt(),Bitmap.Config.ARGB_8888)
            val canvas=Canvas(bmp)
            canvas.scale(scale,scale)
            display.draw(canvas)
            bmp
        }
        main.post(task)
        val bitmap=task.get(3,TimeUnit.SECONDS)
        return try { ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.JPEG,80,it) }.toByteArray() } finally { bitmap.recycle() }
    }
    private fun hotspot() {
        if(server!=null || cloud!=null) return
        val ip=localAddress(this) ?: return toast("Connect TV to a private hotspot or Wi-Fi first")
        lateinit var h:Hotspot
        h=Hotspot(ip,8080,admin,{ assets.open(it).use { stream->stream.readBytes() } },
            { main.postDelayed({ if(server===h) shutdown() },400) },::screenshot)
        server=h
        network.execute {
            try {
                val code=h.start()
                val image=qr(h.origin)
                main.post {
                    if(server!==h) return@post
                    val size=(resources.displayMetrics.heightPixels*0.38).toInt()
                    val iv=ImageView(this).apply { setImageBitmap(image);adjustViewBounds=true;maxHeight=size }
                    pairing=AlertDialog.Builder(this).setTitle("Local administration")
                        .setMessage("Scan on private Wi-Fi or open "+h.origin+"\nSingle-use code   "+code+"   ·   5 minutes")
                        .setView(iv).setPositiveButton("Keep running",null)
                        .setNegativeButton("Stop") { _,_-> shutdown() }.show()
                }
            } catch(_:Exception) { main.post { shutdown();toast("Cannot start local server. Check Wi-Fi and port 8080.") } }
        }
    }
    private fun shutdown() {
        val h=server ?: return
        server=null
        pairing?.dismiss();pairing=null
        admin.access.close()
        network.execute { h.stop() }
    }
    override fun dispatchKeyEvent(event:KeyEvent):Boolean {
        val key=event.keyCode
        if(event.action==KeyEvent.ACTION_DOWN && event.repeatCount==0 && (key==KeyEvent.KEYCODE_MENU ||
            (panel.visibility!=View.VISIBLE && key in listOf(KeyEvent.KEYCODE_DPAD_CENTER,KeyEvent.KEYCODE_ENTER,KeyEvent.KEYCODE_BACK)))) {
            menu();return true
        }
        return super.dispatchKeyEvent(event)
    }
    override fun onBackPressed() { if(panel.visibility==View.VISIBLE && local.ready) hidePanel() else menu() }
    override fun onUserInteraction() {
        super.onUserInteraction()
        if(unlockedUntil>0) unlockedUntil=SystemClock.elapsedRealtime()+600000
    }
    override fun onStop() {
        if(!chooser) { shutdown(); if(panel.visibility==View.VISIBLE && admin.access.initialized) hidePanel() }
        super.onStop()
    }
    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        shutdown()
        cloud?.close(); network.shutdown();worker.shutdown()
        if(::display.isInitialized) { display.destroy();panel.destroy() }
        super.onDestroy()
    }
}
