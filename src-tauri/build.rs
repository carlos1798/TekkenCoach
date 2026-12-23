fn main() {
    // Declaring the commands generates the `allow-*` permissions that capabilities/ grants.
    let commands = tauri_build::AppManifest::new().commands(&[
        "restart_backend",
        "check_for_updates",
        "open_or_download_update",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands))
        .expect("failed to run tauri-build");
}
