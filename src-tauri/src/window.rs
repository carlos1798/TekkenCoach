//! The main window: splash screen first, then the web UI served by the local server.

use std::{
    net::{TcpStream, ToSocketAddrs},
    thread,
    time::{Duration, Instant},
};

use tauri::{
    include_image, webview::NewWindowResponse, AppHandle, Manager, Url, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::backend::{Backend, DEFAULT_PORT};

const SPLASH: &str = if cfg!(windows) {
    "http://tauri.localhost/index.html"
} else {
    "tauri://localhost/index.html"
};
const VITE_PORT: u16 = 5173;

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let config = &app.config().app.windows[0];
    let handle = app.clone();
    WebviewWindowBuilder::from_config(app, config)?
        .icon(include_image!("icons/128x128.png"))?
        .on_navigation(move |url| match url.host_str() {
            // Going back in history must not leave the user on the loading screen.
            Some("tauri.localhost") => handle.state::<Backend>().port().is_none(),
            Some("127.0.0.1" | "localhost") => true,
            _ if matches!(url.scheme(), "tauri" | "about") => true,
            _ => {
                open_external(url);
                false
            }
        })
        .on_new_window(|url, _| {
            open_external(&url);
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// Links leave the app and open in the default browser.
fn open_external(url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = open::that_detached(url.as_str());
    }
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

pub fn focus(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = main_window(app) {
        let _ = window.hide();
    }
}

pub fn show_splash(app: &AppHandle, error: Option<&str>) {
    let mut url = Url::parse(SPLASH).expect("valid splash URL");
    if let Some(message) = error {
        // The URL parser drops line breaks and leaves "%" alone, so encode those here.
        let fragment = message
            .replace('%', "%25")
            .replace('\r', "")
            .replace('\n', "%0A");
        url.set_fragment(Some(&fragment));
    }
    navigate(app, url);
}

pub fn show_app(app: &AppHandle, port: u16) {
    // Vite proxies the API to the default port only.
    let url = if tauri::is_dev() && port == DEFAULT_PORT && wait_for_vite() {
        format!("http://localhost:{VITE_PORT}/")
    } else {
        format!("http://127.0.0.1:{port}/")
    };
    navigate(app, Url::parse(&url).expect("valid app URL"));
}

fn navigate(app: &AppHandle, url: Url) {
    if let Some(window) = main_window(app) {
        let _ = window.navigate(url);
    }
}

fn wait_for_vite() -> bool {
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        // Vite may listen on ::1 or 127.0.0.1
        let up = ("localhost", VITE_PORT)
            .to_socket_addrs()
            .is_ok_and(|mut addrs| {
                addrs.any(|addr| {
                    TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok()
                })
            });
        if up {
            return true;
        }
        thread::sleep(Duration::from_millis(100));
    }
    false
}
