// Run against the local TV asset server with npm run test:electron.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const { secureDisplay } = require('../electron/display');
const url = 'http://127.0.0.1:4173/?online';
app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({
      width: 600,
      height: 900,
      show: false,
      webPreferences: {
        partition: 'capture-test',
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: path.resolve(__dirname, '../electron/preload.js'),
      },
    });
    const page = window.webContents;
    secureDisplay(page, url);
    page.session.webRequest.onBeforeRequest(
      { urls: ['https://*/*'] },
      (_, done) => done({ cancel: true }),
    );
    await window.loadURL(url);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const jpeg = await page.executeJavaScript('window.kioskCapture.capture()');
    assert(jpeg.length > 1000);
    assert.equal(jpeg[0], 255);
    assert.equal(jpeg[1], 216);
    await window.loadURL('http://127.0.0.1:4173/');
    await assert.rejects(
      page.executeJavaScript('window.kioskCapture.capture()'),
      /Capture denied/,
    );
    window.destroy();
    console.log('Display capture and origin guard passed');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
