const { ipcMain } = require('electron');

function secureDisplay(page, url) {
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  for (const name of ['will-navigate', 'will-redirect']) {
    page.on(name, (event, next) => {
      if (next !== url) event.preventDefault();
    });
  }
  ipcMain.handle('capture-display', async (event) => {
    if (
      event.sender !== page ||
      event.senderFrame !== page.mainFrame ||
      page.getURL() !== url
    ) {
      throw new Error('Capture denied');
    }
    return (await page.capturePage()).toJPEG(85);
  });
  page.once('destroyed', () => ipcMain.removeHandler('capture-display'));
}
module.exports = { secureDisplay };
