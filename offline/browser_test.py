"""Real Ktor server, disposable files and desktop Chrome. A bridge simulates the Android WebView."""
import base64, json, sys, urllib.request, urllib.error, zipfile
from pathlib import Path
from playwright.sync_api import sync_playwright

origin,code=sys.argv[1:]
root=Path(__file__).resolve().parent
def invoke(cmd,body=None):
    print(json.dumps(dict(cmd=cmd,body=body or {})),flush=True)
    return json.loads(input())
def log(*text):
    print(*text,file=sys.stderr,flush=True)

for path,headers,expected in [('/api/backup',{},401),('/api/login',{'Origin':'http://invalid.local','X-Masjid':'1'},403)]:
    try:
        urllib.request.urlopen(urllib.request.Request(origin+path,b'{}' if headers else None,headers),timeout=4)
        raise AssertionError('access allowed')
    except urllib.error.HTTPError as err:
        assert err.code==expected,err

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome')
    phone=browser.new_page(viewport={'width':390,'height':844})
    phone.set_default_timeout(10000)
    errors=[]
    phone.on('pageerror',lambda e:errors.append(str(e)))
    phone.on('response',lambda r:errors.append((r.url,r.status)) if r.status>=400 and '/api/' not in r.url else None)
    phone.on('dialog',lambda d:d.accept())
    def click(name):
        phone.get_by_role('button',name=name,exact=True).first.click()
    def fill(name,value):
        phone.locator('[name="'+name+'"]').first.fill(value)
    try:
        phone.goto(origin)
        fill('code',code)
        click('Connect')
        click('Standalone setup')
        fill('name','Test Masjid')
        fill('city','Sample')
        fill('latitude','11.0315')
        fill('longitude','75.951')
        for _ in range(5):
            click('Continue')
        phone.get_by_placeholder('6–16 digits').fill('482176')
        click('Generate prayer times')
        phone.get_by_text('Review timetable',exact=True).wait_for(timeout=45000)
        click('Approve all drafts')
        phone.locator('.hero').wait_for(timeout=30000)
        log('PASS first setup, generation, approval')
        csrf=phone.evaluate('sessionStorage.csrf')
        headers={'Origin':origin,'X-Masjid':'1','X-CSRF':csrf,
                 'X-Item':base64.b64encode(b'{"item":{"kind":"poster","title":"bad"}}').decode()}
        for invalid in (b"invalid-image",bytes(10*1024*1024+1)):
            res=phone.request.post(origin+'/api/upload',headers=headers,data=invalid)
            assert res.status==400,(res.status,res.text())
            if len(invalid)>10*1024*1024:assert 'size' in res.text()
        log('PASS rejected invalid and oversized uploads')
        click('Settings')
        phone.get_by_role('button',name='Add rule to list').click()
        click('Save all settings')
        phone.get_by_text('Saved on this TV',exact=True).wait_for(timeout=20000)
        click('Library')
        fill('title','Local poster')
        phone.locator('input[type=file]').set_input_files(str(root.parent/'admin-web/public/icon-192.png'))
        click('Add to library')
        click('Display / schedule')
        fill('duration','120')
        click('Display now')
        phone.get_by_text('Playback history',exact=True).wait_for()
        snap=invoke('sync')
        assert len(snap['commands'])==1
        job=snap['commands'][0]
        image=phone.request.get(origin+'/api/image/'+job['content']['id']).body()
        assert image[:4]==bytes.fromhex('89504e47'),image[:40]
        log('PASS settings, poster upload, immediate schedule, authorized download')
        invoke('heartbeat',{'state':'POSTER','content_id':job['content']['id']})
        click('Preview')
        phone.frame_locator('iframe').locator('#access-gate.hidden').wait_for(state='attached')
        click('Backup')
        with phone.expect_download() as download:
            phone.get_by_text('Download full ZIP backup',exact=True).click()
        with zipfile.ZipFile(download.value.path()) as z:
            assert 'manifest.json' in z.namelist() and any(x.startswith('media/') for x in z.namelist())
        assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
        log('PASS synchronized preview, full backup and mobile layout')
        click('Stop local administration')
        phone.get_by_text('Local administration stopped.',exact=False).wait_for()
        invoke('startOffline')
        tv=browser.new_page(viewport={'width':1600,'height':900})
        tv.on('pageerror',lambda e:errors.append(str(e)))
        tv.expose_function('bridge',invoke)
        tv.add_init_script("""window.MasjidDevice={invoke(id,cmd,raw){window.bridge(cmd,JSON.parse(raw))
            .then(value=>window.masjidReply(id,JSON.stringify({value})))}}""")
        def serve(route):
            from urllib.parse import urlparse
            path=urlparse(route.request.url).path.lstrip('/')
            if path.startswith('api/image/'):
                route.fulfill(content_type='image/png',body=image)
            else:
                file=root/'dist'/path
                if path.endswith('/'):file=file/'index.html'
                if file.is_file():route.fulfill(path=file)
                else:route.abort()
        tv.route('**/*',serve)
        tv.goto('https://appassets.androidplatform.net/tv/?online')
        tv.locator('#access-gate.hidden').wait_for(state='attached',timeout=7000)
        assert tv.locator('#masjid-name-display').inner_text()=='TEST MASJID'
        if tv.locator('#overlay-adhan.hidden, #overlay-saf.hidden, #overlay-screensaver.hidden, #iqamah-countdown-badge.hidden').count()==4:
            tv.locator('#managed-content img').wait_for(timeout=6000)
            assert tv.locator('#managed-content img').evaluate('i=>i.naturalWidth>0')
            log('PASS offline poster drawing')
        assert not errors,errors
        log('PASS offline cold start with native bridge substitute after server shutdown')
    except Exception:
        log('UI failure',phone.locator('body').inner_text()[:600],errors)
        for frame in phone.frames[1:]:
            log('Frame',frame.url,frame.locator('body').inner_text()[:180])
        raise
    finally:
        browser.close()
