fn main() {
    // Run as standard user (asInvoker) just like Google Chrome — no UAC prompt on browser launch!
    // Elevation is only requested when starting the WinDivert-based Zapret driver.
    tauri_build::build();
}
