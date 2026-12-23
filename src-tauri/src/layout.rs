//! Finds the app files, both for an executable inside the repo and for an installed one.

use std::{
    env, fs,
    path::{Path, PathBuf},
};

const BUNDLE: &str = "dist-server/index.mjs";
const SOURCE: &str = "server/index.ts";

#[derive(Debug)]
pub struct Layout {
    /// Holds `dist/`, `data/`, `telemetry/` and the server.
    pub root: PathBuf,
    /// Progress, captures, caches and the server log.
    pub data: PathBuf,
    /// Arguments for `node`, relative to `root`.
    pub node_args: Vec<&'static str>,
    pub installed: bool,
}

impl Layout {
    /// `app_data` is used by installed copies. Inside the repo, progress is shared with `npm start`.
    pub fn locate(app_data: PathBuf) -> Result<Self, String> {
        let exe = env::current_exe().map_err(|e| e.to_string())?;
        let exe_dir = exe.parent().unwrap_or(Path::new("."));
        let env_path = |name| {
            env::var_os(name)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        };
        Self::resolve(
            exe_dir,
            env_path("TEKKENCOACH_ROOT"),
            env_path("TEKKENCOACH_DATA_DIR"),
            app_data,
            tauri::is_dev(),
        )
    }

    fn resolve(
        exe_dir: &Path,
        root_override: Option<PathBuf>,
        data_override: Option<PathBuf>,
        app_data: PathBuf,
        prefer_source: bool,
    ) -> Result<Self, String> {
        let checkout = root_override.or_else(|| {
            exe_dir
                .ancestors()
                .find(|dir| is_checkout(dir))
                .map(Path::to_path_buf)
        });
        let installed = checkout.is_none();
        let root = checkout.unwrap_or_else(|| exe_dir.to_path_buf());

        let bundled = root.join(BUNDLE).is_file();
        let source = root.join(SOURCE).is_file() && root.join("node_modules/tsx").is_dir();
        let node_args = if source && (prefer_source || !bundled) {
            vec!["--import", "tsx", SOURCE]
        } else if bundled {
            vec![BUNDLE]
        } else {
            return Err(format!(
                "Faltan los archivos del servidor en {}. Si usas la versión portable, extrae el .zip completo.",
                root.display()
            ));
        };
        let data = data_override.unwrap_or_else(|| {
            if installed {
                app_data
            } else {
                root.join(".cache")
            }
        });
        Ok(Self {
            root,
            data,
            node_args,
            installed,
        })
    }
}

fn is_checkout(dir: &Path) -> bool {
    dir.join(SOURCE).is_file()
        && fs::read_to_string(dir.join("package.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .is_some_and(|package| package["name"] == "tekkencoach")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(path: PathBuf, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    #[test]
    fn repo_build_shares_the_repo_and_installed_copy_does_not() {
        let tmp = env::temp_dir().join(format!("tekkencoach-layout-{}", std::process::id()));
        let app_data = tmp.join("appdata");
        let repo = tmp.join("repo");
        let exe_dir = repo.join("src-tauri/target/release");
        touch(repo.join("package.json"), r#"{"name":"tekkencoach"}"#);
        touch(repo.join(SOURCE), "");
        touch(repo.join(BUNDLE), "");
        touch(repo.join("node_modules/tsx/package.json"), "{}");
        touch(exe_dir.join(BUNDLE), ""); // Tauri also copies the resources next to the exe

        let resolve = |exe_dir: &Path, root, data, dev| {
            Layout::resolve(exe_dir, root, data, app_data.clone(), dev)
        };

        let release = resolve(&exe_dir, None, None, false).unwrap();
        assert_eq!(release.root, repo);
        assert_eq!(release.data, repo.join(".cache"));
        assert_eq!(release.node_args, [BUNDLE]);
        let dev = resolve(&exe_dir, None, None, true).unwrap();
        assert_eq!(dev.node_args, ["--import", "tsx", SOURCE]);

        // The installer and the portable .zip both put the resources next to the exe
        let install = tmp.join("installed");
        touch(install.join(BUNDLE), "");
        let installed = resolve(&install, None, None, false).unwrap();
        assert!(installed.installed);
        assert_eq!(installed.root, install);
        assert_eq!(installed.node_args, [BUNDLE]);
        assert_eq!(installed.data, app_data);

        let data = tmp.join("data");
        let custom = resolve(&install, Some(repo.clone()), Some(data.clone()), false).unwrap();
        assert_eq!(custom.root, repo);
        assert_eq!(custom.data, data);

        assert!(resolve(&tmp.join("empty"), None, None, false).is_err());
        fs::remove_dir_all(&tmp).unwrap();
    }
}
