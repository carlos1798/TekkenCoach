//! Finds newer releases on GitHub and installs them when the user asks.
//!
//! There is no signing key: trust comes from HTTPS, a fixed repository, and the SHA-256 that GitHub publishes for
//! each file. The web UI never supplies a URL, it can only ask for the release found here.

use std::{
    env,
    fs::{self, File},
    io::{self, Read, Write},
    path::PathBuf,
    process::Command,
    sync::{Mutex, MutexGuard, PoisonError},
    thread,
    time::Duration,
};

use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use ureq::{
    tls::{RootCerts, TlsConfig, TlsProvider},
    Agent, ResponseExt,
};

use crate::window;

const LATEST: &str = "https://api.github.com/repos/carlos1798/TekkenCoach/releases/latest";
const RELEASES: &str = "https://github.com/carlos1798/TekkenCoach/releases";
const INSTALLER_SUFFIX: &str = "_x64-setup.exe";
const EVENT: &str = "update-status";
const STARTUP_DELAY: Duration = Duration::from_secs(4);
const CHECK_TIMEOUT: Duration = Duration::from_secs(6);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_INSTALLER_BYTES: u64 = 400 << 20;

#[derive(Clone, Debug, PartialEq)]
struct Installer {
    url: String,
    size: u64,
    /// Lowercase hex. Files uploaded before GitHub added digests have none.
    sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq)]
struct Release {
    version: Version,
    page: String,
    installer: Option<Installer>,
}

#[derive(Default)]
struct State {
    /// The newer release found by the last successful check.
    newer: Option<Release>,
    downloading: bool,
    /// Runs once the local server has stopped.
    ready: Option<PathBuf>,
}

#[derive(Default)]
pub struct Updater(Mutex<State>);

fn state(app: &AppHandle) -> MutexGuard<'_, State> {
    app.state::<Updater>()
        .inner()
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// Accepts `1.2.3` and `v1.2.3`.
fn parse_version(tag: &str) -> Option<Version> {
    Version::parse(tag.strip_prefix(['v', 'V']).unwrap_or(tag)).ok()
}

fn is_newer(candidate: &Version, current: &Version) -> bool {
    candidate.cmp_precedence(current).is_gt()
}

/// Only `<releases>/download/<tag>/<file>.exe` of this repository, with nothing left to normalize or decode.
fn is_trusted_installer_url(url: &str) -> bool {
    let plain = |part: &str| {
        !part.starts_with('.')
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-_+".contains(&b))
    };
    url.strip_prefix(RELEASES)
        .and_then(|rest| rest.strip_prefix("/download/"))
        .and_then(|rest| rest.split_once('/'))
        .is_some_and(|(tag, file)| {
            !tag.is_empty()
                && plain(tag)
                && plain(file)
                && file.strip_suffix(".exe").is_some_and(|n| !n.is_empty())
        })
}

/// GitHub serves release files from its own storage domain, so the final address is checked too.
fn is_trusted_download_host(scheme: Option<&str>, host: Option<&str>) -> bool {
    scheme == Some("https")
        && host.is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"))
}

fn parse_release(body: &Value) -> Option<Release> {
    if body["draft"] == true || body["prerelease"] == true {
        return None;
    }
    let tag = body["tag_name"].as_str()?;
    let version = parse_version(tag)?;
    let installer = body["assets"].as_array().and_then(|assets| {
        assets.iter().find_map(|asset| {
            let url = asset["browser_download_url"].as_str()?;
            if !url.ends_with(INSTALLER_SUFFIX) || !is_trusted_installer_url(url) {
                return None;
            }
            Some(Installer {
                url: url.into(),
                size: asset["size"].as_u64()?,
                sha256: asset["digest"]
                    .as_str()
                    .and_then(|digest| digest.strip_prefix("sha256:"))
                    .map(str::to_ascii_lowercase),
            })
        })
    });
    Some(Release {
        version,
        page: format!("{RELEASES}/tag/{tag}"),
        installer,
    })
}

fn agent(app: &AppHandle, timeout: Duration) -> Agent {
    Agent::config_builder()
        .https_only(true)
        .user_agent(format!("TekkenCoach/{}", app.package_info().version))
        .timeout_connect(Some(CHECK_TIMEOUT))
        .timeout_global(Some(timeout))
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .new_agent()
}

/// Asks GitHub and remembers a newer release. An error means that we could not find out.
fn check(app: &AppHandle) -> Result<Option<Release>, String> {
    let response = agent(app, CHECK_TIMEOUT)
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .call();
    let release = match response {
        Ok(mut response) => {
            let body = response
                .body_mut()
                .read_to_string()
                .map_err(|e| e.to_string())?;
            let body = serde_json::from_str(&body).map_err(|e| e.to_string())?;
            parse_release(&body)
        }
        Err(ureq::Error::StatusCode(404)) => None, // Nothing published yet
        Err(error) => return Err(error.to_string()),
    };
    let newer = release.filter(|r| is_newer(&r.version, &app.package_info().version));
    state(app).newer.clone_from(&newer);
    Ok(newer)
}

/// What the web UI needs to know, or null when there is no newer release.
fn describe(app: &AppHandle, release: Option<&Release>) -> Value {
    release.map_or(Value::Null, |release| {
        json!({
            "version": release.version.to_string(),
            "currentVersion": app.package_info().version.to_string(),
            "installable": release.installer.is_some(),
        })
    })
}

/// Checks once, shortly after startup. Being offline or rate limited changes nothing on screen.
pub fn check_in_background(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(STARTUP_DELAY);
        if let Ok(Some(release)) = check(&app) {
            let update = describe(&app, Some(&release));
            let _ = app.emit(EVENT, json!({ "update": update, "manual": false }));
        }
    });
}

/// The user is waiting for an answer here, so "up to date" and failures are reported as well.
pub fn check_from_tray(app: &AppHandle) {
    window::focus(app);
    let app = app.clone();
    thread::spawn(move || {
        let result = check(&app);
        let update = describe(&app, result.as_ref().ok().and_then(Option::as_ref));
        let failed = result.is_err();
        let status = json!({ "update": update, "manual": true, "failed": failed });
        let _ = app.emit(EVENT, status);
    });
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| e.to_string())?
}

/// Without `force`, returns what the startup check already found and never touches the network.
#[tauri::command]
pub async fn check_for_updates(app: AppHandle, force: Option<bool>) -> Result<Value, String> {
    if force != Some(true) {
        let newer = state(&app).newer.clone();
        return Ok(describe(&app, newer.as_ref()));
    }
    blocking(move || check(&app).map(|newer| describe(&app, newer.as_ref()))).await
}

/// `install` downloads and runs the installer, closing the app. Otherwise opens the release page.
#[tauri::command]
pub async fn open_or_download_update(app: AppHandle, install: bool) -> Result<(), String> {
    let release = state(&app).newer.clone().ok_or("No hay actualizaciones")?;
    if !install {
        return open::that_detached(release.page).map_err(|e| e.to_string());
    }
    let installer = release
        .installer
        .ok_or("Esta versión no incluye instalador")?;
    if std::mem::replace(&mut state(&app).downloading, true) {
        return Err("La descarga ya está en marcha".into());
    }
    blocking(move || {
        let result = download(&app, &installer);
        let mut state = state(&app);
        state.downloading = false;
        state.ready = Some(result?);
        drop(state);
        window::hide(&app); // Stopping the server can take a moment
        app.exit(0);
        Ok(())
    })
    .await
}

fn download(app: &AppHandle, installer: &Installer) -> Result<PathBuf, String> {
    if !is_trusted_installer_url(&installer.url) {
        return Err("Dirección de descarga no válida".into());
    }
    let mut response = agent(app, DOWNLOAD_TIMEOUT)
        .get(&installer.url)
        .call()
        .map_err(|e| format!("No se pudo descargar: {e}"))?;
    let address = response.get_uri();
    if !is_trusted_download_host(address.scheme_str(), address.host()) {
        return Err("La descarga lleva a un servidor desconocido".into());
    }
    let path = env::temp_dir().join("TekkenCoach-update.exe");
    let body = response
        .body_mut()
        .with_config()
        .limit(MAX_INSTALLER_BYTES)
        .reader();
    let result = File::create(&path)
        .map_err(|e| e.to_string())
        .and_then(|file| save_verified(body, file, installer));
    match result {
        Ok(()) => Ok(path),
        Err(error) => {
            let _ = fs::remove_file(&path);
            Err(format!("No se pudo descargar: {error}"))
        }
    }
}

/// Writes the installer, failing unless it is exactly the file that GitHub described.
fn save_verified(
    mut source: impl Read,
    mut target: impl Write,
    expected: &Installer,
) -> Result<(), String> {
    let mut hasher = Sha256::new();
    let mut size = 0;
    let mut buffer = vec![0; 64 << 10];
    loop {
        let read = match source.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.to_string()),
        };
        hasher.update(&buffer[..read]);
        target
            .write_all(&buffer[..read])
            .map_err(|e| e.to_string())?;
        size += read as u64;
    }
    target.flush().map_err(|e| e.to_string())?;
    if size != expected.size {
        return Err("el archivo está incompleto".into());
    }
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if expected.sha256.as_ref().is_some_and(|sha| *sha != digest) {
        return Err("el archivo no coincide con el publicado".into());
    }
    Ok(())
}

/// Starts a downloaded installer. Call it last, so that no file of the app is still in use.
pub fn launch_pending(app: &AppHandle) {
    let Some(path) = state(app).ready.take() else {
        return;
    };
    let mut command = Command::new(path);
    // An installed copy updates in place and reopens. Any other copy gets the full wizard.
    let installed =
        env::current_exe().is_ok_and(|exe| exe.with_file_name("uninstall.exe").is_file());
    if installed {
        command.args(["/P", "/R", "/UPDATE"]);
    }
    if command.spawn().is_err() {
        let _ = open::that_detached(format!("{RELEASES}/latest"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOWNLOAD: &str = "https://github.com/carlos1798/TekkenCoach/releases/download";

    fn newer(candidate: &str, current: &str) -> bool {
        is_newer(
            &parse_version(candidate).unwrap(),
            &parse_version(current).unwrap(),
        )
    }

    #[test]
    fn compares_versions_numerically() {
        assert!(newer("0.1.1", "0.1.0"));
        assert!(newer("v0.10.0", "0.9.9"));
        assert!(newer("1.0.0", "1.0.0-beta.2"));
        assert!(!newer("0.1.0", "0.1.0"));
        assert!(!newer("v0.1.0", "0.1.1"));
        assert!(!newer("1.0.0-rc.1", "1.0.0"));
        assert!(!newer("0.1.0+build.5", "0.1.0"));
    }

    #[test]
    fn rejects_tags_that_are_not_versions() {
        for tag in [
            "",
            "v",
            "latest",
            "0.1",
            "v1.2.3.4",
            "vv1.2.3",
            "1.2.3/../x",
        ] {
            assert_eq!(parse_version(tag), None, "{tag}");
        }
    }

    #[test]
    fn trusts_only_installers_of_this_repository() {
        assert!(is_trusted_installer_url(&format!(
            "{DOWNLOAD}/v0.1.1/TekkenCoach_0.1.1_x64-setup.exe"
        )));
        for path in [
            "/v0.1.1/TekkenCoach.msi",
            "/v0.1.1/setup.exe.zip",
            "/v0.1.1/setup.exe?x=1",
            "/v0.1.1/setup.exe#x",
            "/v0.1.1/.exe",
            "/v0.1.1/a/setup.exe",
            "/v0.1.1/%2e%2e/setup.exe",
            "/v0.1.1/..\\setup.exe",
            "/../setup.exe",
            "//setup.exe",
            "/setup.exe",
        ] {
            assert!(
                !is_trusted_installer_url(&format!("{DOWNLOAD}{path}")),
                "{path}"
            );
        }
        for url in [
            "http://github.com/carlos1798/TekkenCoach/releases/download/v1/a.exe",
            "https://github.com/carlos1798/TekkenCoach.evil/releases/download/v1/a.exe",
            "https://github.com/someone/TekkenCoach/releases/download/v1/a.exe",
            "https://github.com.evil.com/carlos1798/TekkenCoach/releases/download/v1/a.exe",
            "https://github.com@evil.com/carlos1798/TekkenCoach/releases/download/v1/a.exe",
            "https://github.com/carlos1798/TekkenCoach/releases/downloads/v1/a.exe",
            "",
        ] {
            assert!(!is_trusted_installer_url(url), "{url}");
        }
    }

    #[test]
    fn follows_redirects_only_within_github() {
        let trusted = |host| is_trusted_download_host(Some("https"), Some(host));
        assert!(trusted("release-assets.githubusercontent.com"));
        assert!(trusted("github.com"));
        assert!(!trusted("githubusercontent.com.evil.com"));
        assert!(!trusted("evilgithubusercontent.com"));
        assert!(!is_trusted_download_host(Some("http"), Some("github.com")));
        assert!(!is_trusted_download_host(Some("https"), None));
    }

    #[test]
    fn picks_the_setup_instead_of_the_portable_exe() {
        let setup = format!("{DOWNLOAD}/v0.2.0/TekkenCoach_0.2.0_x64-setup.exe");
        let body = json!({
            "tag_name": "v0.2.0",
            "assets": [
                { "browser_download_url": format!("{DOWNLOAD}/v0.2.0/tekkencoach.exe"), "size": 5 },
                { "browser_download_url": "https://evil.com/TekkenCoach_0.2.0_x64-setup.exe", "size": 6 },
                { "browser_download_url": setup, "size": 7, "digest": "sha256:ABCD" },
            ],
        });
        let release = parse_release(&body).unwrap();
        assert_eq!(release.version, Version::new(0, 2, 0));
        assert_eq!(
            release.page,
            "https://github.com/carlos1798/TekkenCoach/releases/tag/v0.2.0"
        );
        let installer = release.installer.unwrap();
        assert_eq!((installer.url, installer.size), (setup, 7));
        assert_eq!(installer.sha256.as_deref(), Some("abcd"));
    }

    #[test]
    fn tolerates_releases_without_installer_and_unexpected_answers() {
        let release = parse_release(&json!({ "tag_name": "v0.2.0", "assets": [] })).unwrap();
        assert_eq!(release.installer, None);
        for body in [
            json!({ "message": "API rate limit exceeded" }),
            json!({ "tag_name": "nightly" }),
            json!({ "tag_name": "v0.2.0", "prerelease": true }),
            json!([]),
        ] {
            assert_eq!(parse_release(&body), None);
        }
    }

    #[test]
    fn verifies_size_and_digest() {
        let sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // "abc"
        let save = |size, sha256: Option<&str>| {
            let expected = Installer {
                url: String::new(),
                size,
                sha256: sha256.map(Into::into),
            };
            let mut saved = Vec::new();
            save_verified(&b"abc"[..], &mut saved, &expected).map(|()| saved)
        };
        assert_eq!(save(3, Some(sha)).unwrap(), b"abc");
        assert!(save(3, None).is_ok());
        assert!(save(4, Some(sha)).is_err());
        assert!(save(3, Some("00")).is_err());
    }
}
