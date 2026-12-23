//! TekkenCoach desktop shell: one window, a tray icon and the lifecycle of the local server.

mod backend;
mod http;
#[cfg(windows)]
mod job;
mod layout;
mod updater;
mod window;

use tauri::{
    include_image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, RunEvent,
};

use backend::Backend;
use updater::Updater;

#[tauri::command]
fn restart_backend(app: AppHandle) {
    backend::start(&app);
}

pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin, so a second copy exits before doing anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            window::focus(app)
        }))
        .manage(Backend::default())
        .manage(Updater::default())
        // build.rs and capabilities/ list these too
        .invoke_handler(tauri::generate_handler![
            restart_backend,
            updater::check_for_updates,
            updater::open_or_download_update
        ])
        .setup(|app| {
            window::create(app.handle())?;
            create_tray(app)?;
            backend::start(app.handle());
            updater::check_in_background(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building TekkenCoach")
        .run(|app, event| {
            // Reached both by closing the window and by the tray.
            if let RunEvent::Exit = event {
                app.state::<Backend>().shutdown();
                updater::launch_pending(app);
            }
        });
}

fn create_tray(app: &App) -> tauri::Result<()> {
    let item = |id, text| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &item("open", "Abrir TekkenCoach")?,
            &item("overlay", "Toggle Overlay en Tekken (F7)")?,
            &PredefinedMenuItem::separator(app)?,
            &item("hide", "Ocultar a bandeja")?,
            &item("restart", "Reiniciar Backend")?,
            &item("update", "Buscar actualizaciones")?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", "Salir de TekkenCoach")?,
        ],
    )?;
    TrayIconBuilder::with_id("main")
        .icon(include_image!("icons/32x32.png"))
        .tooltip("TekkenCoach")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => window::focus(app),
            "overlay" => backend::toggle_overlay(app),
            "hide" => window::hide(app),
            "restart" => backend::start(app),
            "update" => updater::check_from_tray(app),
            "quit" => {
                window::hide(app); // Stopping the server can take a moment
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                window::focus(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}
