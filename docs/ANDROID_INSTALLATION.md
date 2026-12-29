# Install Smart Masjid on a TV

## Before going to the Masjid

- Use a TV or box running **Android TV or Google TV** that permits APK installation. Samsung Tizen and LG webOS require a separate compatible Android box. Minimum OS is Android 8. The TV also needs a recent functioning Android System WebView. Test the exact model. The interface uses container units, modern JavaScript and local fonts. Older system images can fail even when they install the APK.
- Bring the signed file `Smart-Masjid-TV-1.0.0.apk`, the Masjid's latitude, longitude, time zone, official prayer timetable and agreed Iqamat rules. Plan a private PIN and a safe place for backups. The same file works for different Masjids.
- If copying from Windows, insert a USB drive. Run from the project folder, check the removable drive letter and enter it when prompted.

```powershell
Get-Volume | Select-Object DriveLetter,FileSystemLabel,DriveType
$usb = Read-Host 'USB drive root, for example E:\'
$apk = '.\dist\Smart-Masjid-TV-1.0.0.apk'
Copy-Item -LiteralPath $apk -Destination $usb
Get-FileHash -LiteralPath $apk
Get-FileHash -LiteralPath (Join-Path $usb 'Smart-Masjid-TV-1.0.0.apk')
```

Compare both hashes and safely eject the drive.

## Fit and configure

1. Insert the drive in the TV. Open its file manager, select the APK and choose **Install**. When prompted, allow that file manager to install unknown apps temporarily. Turn the permission off again afterward. Some TVs restrict USB installation or omit a file manager. Ask the device manager to use [ADB](../android-tv/README.md) if available.
2. Open **Smart Masjid** from Apps. Set Android's date and clock first. Choose **Standalone setup** with the remote. For easier typing, use **Connect phone** and follow the [private network guide](LOCAL_ADMINISTRATION.md). No cloud owner email is needed.
3. Enter the Masjid details, coordinates and time zone. Choose the calculation method, Asr school, Friday settings and Iqamat rules. Choose the screen orientation, theme, language, alerts and Dhikr. Set a private 6–16 digit PIN.
4. Select **Generate prayer times**. Review the proposed years against your official calendar. [Adjust and approve](PRAYER_TIMINGS.md) only after review. Confirm the clock, today's times and next prayer on the display.
5. Press OK or Menu for settings. Test a poster and stop local administration. Switch off Wi-Fi, close and reopen the app, then restart the TV. Check the date, clock, timetable and poster again. Save an [off-device backup](BACKUP_RESTORE.md).

## Operation and updates

Keep the dashboard in the foreground. Android can restrict automatic startup, background apps, external drives and rotation. Enable the device's own startup app option if present or open Smart Masjid from Apps after power returns. Check power-saving and sleep timers. Portrait rotates the content for a mounted display. It cannot rotate the Android home screen.

Back up **before** updating. Copy the newer signed universal APK and choose **Update** over the installed version. Keep the existing package, signing identity and app data. If Android rejects an update, stop and check the signing certificate and version with your installer. Uninstalling, clearing storage or a factory reset can erase the Masjid's data. See [troubleshooting](TROUBLESHOOTING.md).
