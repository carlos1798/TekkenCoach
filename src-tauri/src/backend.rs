//! Starts, watches and stops the local Node server, which in turn owns the Python bridge and overlay.

use std::{
    env,
    fs::{self, File},
    io,
    net::{Ipv4Addr, TcpListener},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager};

use crate::{http, layout::Layout, window};

pub const DEFAULT_PORT: u16 = 4780;
const FALLBACK_PORTS: u16 = 20;
const START_TIMEOUT: Duration = Duration::from_secs(30);
const STOP_TIMEOUT: Duration = Duration::from_secs(2);

struct Server {
    child: Child,
    /// The server quits when this pipe closes.
    stdin: Option<ChildStdin>,
    #[cfg(windows)]
    job: crate::job::Job,
}

impl Server {
    fn spawn(layout: &Layout, port: u16) -> Result<Self, String> {
        let log = open_log(layout)
            .map_err(|e| format!("No se puede escribir en {}: {e}", layout.data.display()))?;
        let mut command = Command::new(node_binary());
        command
            .args(&layout.node_args)
            .current_dir(&layout.root)
            .env("PORT", port.to_string())
            .env("TEKKENCOACH_ROOT", &layout.root)
            .env("TEKKENCOACH_DATA_DIR", &layout.data)
            .env("TEKKENCOACH_DESKTOP", "1")
            .stdin(Stdio::piped())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log);
        if layout.installed {
            command.env("PYTHONDONTWRITEBYTECODE", "1"); // Leaves nothing behind for the uninstaller
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = command.spawn().map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => {
                "No se encuentra Node.js. Instala Node 20 o posterior desde \
                https://nodejs.org y vuelve a intentarlo."
                    .to_string()
            }
            _ => format!("No se puede ejecutar Node.js: {e}"),
        })?;
        // Node needs far longer than this to boot, so it cannot start Python outside the job.
        #[cfg(windows)]
        let job = crate::job::Job::for_child(&child).map_err(|e| {
            let _ = child.kill();
            format!("No se puede aislar el servidor local: {e}")
        })?;
        Ok(Self {
            stdin: child.stdin.take(),
            child,
            #[cfg(windows)]
            job,
        })
    }

    fn exited(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }

    /// Asks the server to quit, then kills whatever is left of its process tree.
    fn stop(mut self) {
        drop(self.stdin.take());
        let deadline = Instant::now() + STOP_TIMEOUT;
        while !self.exited() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        #[cfg(windows)]
        drop(self.job);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Default)]
struct State {
    /// Bumped by every start and by quitting, so older launches notice and give up.
    generation: u64,
    quitting: bool,
    server: Option<Server>,
    /// Set while a healthy server, ours or an existing one, is in use.
    port: Option<u16>,
}

#[derive(Default)]
pub struct Backend {
    state: Mutex<State>,
    /// Only one launch at a time touches the port.
    launching: Mutex<()>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

enum LaunchError {
    /// A newer launch, or quitting, took over.
    Superseded,
    Failed(String),
}

impl Backend {
    pub fn port(&self) -> Option<u16> {
        lock(&self.state).port
    }

    /// Stops the server for good.
    pub fn shutdown(&self) {
        let server = {
            let mut state = lock(&self.state);
            state.quitting = true;
            state.generation += 1;
            state.port = None;
            state.server.take()
        };
        if let Some(server) = server {
            server.stop();
        }
    }

    /// Runs `action` only while `generation` is still the current launch.
    fn current<T>(
        &self,
        generation: u64,
        action: impl FnOnce(&mut State) -> T,
    ) -> Result<T, LaunchError> {
        let mut state = lock(&self.state);
        if state.generation != generation {
            return Err(LaunchError::Superseded);
        }
        Ok(action(&mut state))
    }

    fn launch(&self, app: &AppHandle, generation: u64) -> Result<u16, LaunchError> {
        let _guard = lock(&self.launching);
        if let Some(old) = self.current(generation, |state| state.server.take())? {
            old.stop();
        }
        let ready = |port| {
            self.current(generation, |state| {
                state.port = Some(port);
                port
            })
        };
        let port = match choose_port() {
            Port::Free(port) => port,
            // `npm start` is already running: use it, and leave it running when we close.
            Port::TekkenCoach(port) => return ready(port),
        };
        let app_data = app
            .path()
            .app_local_data_dir()
            .map_err(|e| LaunchError::Failed(e.to_string()))?;
        let layout = Layout::locate(app_data).map_err(LaunchError::Failed)?;
        // Spawning under the lock means shutdown() always sees the child.
        self.current(generation, |state| {
            Server::spawn(&layout, port).map(|server| state.server = Some(server))
        })?
        .map_err(LaunchError::Failed)?;

        let deadline = Instant::now() + START_TIMEOUT;
        let problem = loop {
            if self.current(generation, |state| {
                state.server.as_mut().is_none_or(Server::exited)
            })? {
                break "El servidor se ha cerrado al arrancar.";
            }
            if is_tekkencoach(port, Duration::from_secs(1)) {
                return ready(port);
            }
            if Instant::now() > deadline {
                break "El servidor no responde.";
            }
            thread::sleep(Duration::from_millis(60));
        };
        if let Some(server) = self.current(generation, |state| state.server.take())? {
            server.stop();
        }
        Err(LaunchError::Failed(with_log_tail(&layout, problem)))
    }

    /// Blocks until our server crashes. Returns false if it was replaced, stopped or never ours.
    fn wait_for_crash(&self, generation: u64) -> bool {
        loop {
            let crashed = self.current(generation, |state| {
                let crashed = state.server.as_mut()?.exited();
                if crashed {
                    state.server = None;
                    state.port = None;
                }
                Some(crashed)
            });
            match crashed {
                Ok(Some(true)) => return true,
                Ok(Some(false)) => thread::sleep(Duration::from_secs(1)),
                Ok(None) | Err(_) => return false,
            }
        }
    }
}

/// Starts or restarts the server in the background, with the splash screen up until it is ready.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    thread::spawn(move || {
        let backend = app.state::<Backend>();
        let generation = {
            let mut state = lock(&backend.state);
            if state.quitting {
                return;
            }
            state.generation += 1;
            state.port = None;
            state.generation
        };
        window::show_splash(&app, None);
        match backend.launch(&app, generation) {
            Ok(port) => {
                window::show_app(&app, port);
                if backend.wait_for_crash(generation) {
                    let message = "El servidor local se ha cerrado de forma inesperada.";
                    window::show_splash(&app, Some(message));
                }
            }
            Err(LaunchError::Failed(message)) => window::show_splash(&app, Some(&message)),
            Err(LaunchError::Superseded) => {}
        }
    });
}

pub fn toggle_overlay(app: &AppHandle) {
    if let Some(port) = app.state::<Backend>().port() {
        thread::spawn(move || {
            http::request("POST", port, "/api/overlay/toggle", Duration::from_secs(3))
        });
    }
}

enum Port {
    Free(u16),
    TekkenCoach(u16),
}

/// Prefers `PORT` or 4780, and moves to a nearby port only if another program holds it.
fn choose_port() -> Port {
    let preferred = env::var("PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .filter(|&port| port != 0)
        .unwrap_or(DEFAULT_PORT);
    for port in preferred..=preferred.saturating_add(FALLBACK_PORTS) {
        // Binding is instant, while connecting to a closed port can take Windows two seconds.
        if TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok() {
            return Port::Free(port);
        }
        // Servers older than ?quick=1 check the Codex CLI first, which can take several seconds.
        if is_tekkencoach(port, Duration::from_secs(8)) {
            return Port::TekkenCoach(port);
        }
    }
    Port::Free(preferred) // The server will report the conflict
}

fn is_tekkencoach(port: u16, timeout: Duration) -> bool {
    http::request("GET", port, "/api/health?quick=1", timeout)
        .is_some_and(|health| health["ok"] == true && health["characterId"].is_string())
}

/// `TEKKENCOACH_NODE`, then PATH, then the official installer's location.
fn node_binary() -> PathBuf {
    if let Some(path) = env::var_os("TEKKENCOACH_NODE").filter(|path| !path.is_empty()) {
        return path.into();
    }
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    let on_path = env::var_os("PATH")
        .is_some_and(|path| env::split_paths(&path).any(|dir| dir.join(name).is_file()));
    let default = env::var_os("ProgramFiles")
        .map(|dir| Path::new(&dir).join("nodejs").join(name))
        .filter(|path| !on_path && path.is_file());
    default.unwrap_or_else(|| name.into())
}

fn log_path(layout: &Layout) -> PathBuf {
    layout.data.join("desktop-server.log")
}

fn open_log(layout: &Layout) -> io::Result<File> {
    fs::create_dir_all(&layout.data)?;
    File::create(log_path(layout))
}

fn with_log_tail(layout: &Layout, problem: &str) -> String {
    let path = log_path(layout);
    let raw = fs::read(&path).unwrap_or_default();
    let text = String::from_utf8_lossy(&raw);
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let tail = lines[lines.len().saturating_sub(12)..].join("\n");
    format!("{problem}\n\n{tail}\n\n{}", path.display())
}
