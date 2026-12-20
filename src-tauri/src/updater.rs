//! Update check and install from GitHub Releases.
//!
//! The check reads the public "latest release" API. An update is installed
//! only when the release also publishes `<installer>.sha256` and the
//! downloaded file matches it; otherwise the UI offers the release page.
//! Requests go through the system curl with the user's curl config disabled,
//! the same way the Ollama Cloud catalog is fetched.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::process::{Command, Stdio};

/// The repository was renamed from ezCLI to Loop; GitHub redirects the old name, but release asset URLs now
/// carry the new one.
const LATEST_URL: &str = "https://api.github.com/repos/Aryansingh0783/Loop/releases/latest";
const MAX_INSTALLER_BYTES: u64 = 300 * 1024 * 1024;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub available: bool,
    pub page_url: String,
    pub notes: String,
    /// Installer for this platform, when the release has one.
    pub installer_url: Option<String>,
    pub installer_name: Option<String>,
    pub installer_size: u64,
    /// Present only when the release publishes a checksum for the installer.
    pub checksum_url: Option<String>,
    /// How the update is applied: "msi", "dmg", "appimage" or "deb". None when this copy of Loop
    /// was installed some other way (Arch package, source build) and must be updated by hand.
    pub method: Option<String>,
}

fn curl() -> Result<String, String> {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").ok_or("SystemRoot is unavailable.")?;
        let path = PathBuf::from(root).join("System32").join("curl.exe");
        if path.is_file() {
            return Ok(path.to_string_lossy().into_owned());
        }
        Err("Windows system curl.exe is unavailable.".into())
    }
    #[cfg(not(windows))]
    {
        for p in ["/usr/bin/curl", "/bin/curl", "/usr/local/bin/curl"] {
            if std::path::Path::new(p).is_file() {
                return Ok(p.into());
            }
        }
        Err("curl is required to check for updates.".into())
    }
}

fn run_curl(args: &[&str]) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new(curl()?);
    cmd.args(["--disable", "--fail", "--silent", "--show-error", "--location"])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().map_err(|e| format!("could not run curl: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("download failed: {}", err.lines().next().unwrap_or("curl error").trim()));
    }
    Ok(out.stdout)
}

/// "v1.4.0" or "1.4.0" -> [1, 4, 0]. Pre-release suffixes are ignored.
fn parse_version(v: &str) -> Vec<u64> {
    v.trim()
        .trim_start_matches(['v', 'V'])
        .split(['.', '-', '+'])
        .take(3)
        .map(|p| p.parse().unwrap_or(0))
        .collect()
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    let (mut a, mut b) = (parse_version(latest), parse_version(current));
    a.resize(3, 0);
    b.resize(3, 0);
    a > b
}

/// The path of the running binary. After a package upgrade replaces it, Linux reports the old
/// inode as "<path> (deleted)"; the new file sits at the same path.
#[cfg(all(unix, not(target_os = "macos")))]
fn exe_path() -> Option<PathBuf> {
    let p = std::env::current_exe().ok()?;
    let s = p.to_string_lossy();
    Some(PathBuf::from(s.strip_suffix(" (deleted)").unwrap_or(&s)))
}

/// The AppImage file this process runs from, if any (the AppImage runtime sets $APPIMAGE).
#[cfg(all(unix, not(target_os = "macos")))]
fn appimage_path() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var_os("APPIMAGE")?);
    p.is_file().then_some(p)
}

/// True when dpkg owns the running binary, i.e. Loop was installed from the .deb.
#[cfg(all(unix, not(target_os = "macos")))]
fn installed_by_dpkg() -> bool {
    let Some(exe) = exe_path() else { return false };
    Command::new("dpkg-query")
        .arg("-S")
        .arg(&exe)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// The update method for this copy of Loop. Linux has to match how it was installed: an AppImage
/// is replaced in place, a .deb install is upgraded through the package manager, and anything else
/// (pacman, a source build) is left to the user, since installing a .deb or AppImage beside it
/// would leave two copies.
fn method() -> Option<&'static str> {
    #[cfg(windows)]
    {
        Some("msi")
    }
    #[cfg(target_os = "macos")]
    {
        Some("dmg")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        // The releases only carry x86-64 Linux builds; any other machine updates by hand.
        if std::env::consts::ARCH != "x86_64" {
            None
        } else if appimage_path().is_some() {
            Some("appimage")
        } else if installed_by_dpkg() {
            Some("deb")
        } else {
            None
        }
    }
}

fn pick(release: Release, current: &str, method: Option<&str>) -> UpdateInfo {
    let suffix = method.map(|m| format!(".{m}"));
    let installer = suffix
        .as_deref()
        .and_then(|sfx| release.assets.iter().find(|a| a.name.to_ascii_lowercase().ends_with(sfx)));
    let checksum_url = installer.and_then(|i| {
        let want = format!("{}.sha256", i.name);
        release.assets.iter().find(|a| a.name == want).map(|a| a.browser_download_url.clone())
    });
    let notes: String = release.body.unwrap_or_default().chars().take(4000).collect();
    UpdateInfo {
        current: current.into(),
        available: is_newer(&release.tag_name, current),
        latest: release.tag_name.trim_start_matches('v').into(),
        page_url: release.html_url,
        notes,
        installer_url: installer.map(|i| i.browser_download_url.clone()),
        installer_name: installer.map(|i| i.name.clone()),
        installer_size: installer.map_or(0, |i| i.size),
        checksum_url,
        method: installer.and(method).map(str::to_string),
    }
}

pub fn check() -> Result<UpdateInfo, String> {
    let body = run_curl(&[
        "--max-time",
        "20",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "User-Agent: ezCLI-updater",
        LATEST_URL,
    ])?;
    let release: Release = serde_json::from_slice(&body).map_err(|_| "GitHub returned an unexpected reply.".to_string())?;
    Ok(pick(release, env!("CARGO_PKG_VERSION"), method()))
}

/// Only GitHub release downloads are accepted, so the webview cannot turn
/// this command into a general downloader.
fn trusted(url: &str) -> bool {
    ["https://github.com/Aryansingh0783/Loop/releases/download/", "https://github.com/Aryansingh0783/ezCLI/releases/download/"]
        .iter()
        .any(|p| url.starts_with(p))
}

/// Where updates are downloaded. On Linux and macOS this is a folder only this account can open
/// (not the shared /tmp), so no other user can swap the verified file before it is installed,
/// which on Linux happens as root. Windows' temp folder is already per-user.
fn update_dir() -> Result<PathBuf, String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
        let base = std::env::var_os("XDG_CACHE_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
            .ok_or("Could not find your home folder to download the update into.")?;
        let dir = base.join("loop-update");
        std::fs::create_dir_all(&base).map_err(|e| e.to_string())?;
        // SAFETY: getuid has no preconditions and cannot fail.
        let uid = unsafe { libc::getuid() };
        // The folder that holds it must be ours (or root's) and closed to others too, or someone could
        // rename our folder away and put their own in its place.
        let parent = std::fs::metadata(&base).map_err(|e| e.to_string())?;
        if !parent.is_dir() || (parent.uid() != uid && parent.uid() != 0) || parent.mode() & 0o022 != 0 {
            return Err(format!("{} can be changed by other users, so the update was not downloaded there.", base.display()));
        }
        if let Err(e) = std::fs::DirBuilder::new().mode(0o700).create(&dir) {
            if e.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(e.to_string());
            }
        }
        let meta = std::fs::symlink_metadata(&dir).map_err(|e| e.to_string())?;
        if !meta.is_dir() || meta.uid() != uid {
            return Err(format!("{} is not a folder owned by you, so the update was not downloaded.", dir.display()));
        }
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
        Ok(dir)
    }
    #[cfg(not(unix))]
    {
        let dir = std::env::temp_dir().join("ezcli-update");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }
}

/// Download the installer and its checksum, verify, and return the local path.
pub fn download(installer_url: &str, checksum_url: &str, name: &str) -> Result<String, String> {
    if !trusted(installer_url) || !trusted(checksum_url) {
        return Err("Refusing to download from outside this app's GitHub releases.".into());
    }
    let safe_name: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
    if safe_name.is_empty() {
        return Err("The installer has no usable file name.".into());
    }
    let expected = String::from_utf8_lossy(&run_curl(&["--max-time", "30", checksum_url])?)
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if expected.len() != 64 || !expected.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("The release checksum is not a SHA-256 hash.".into());
    }
    let dir = update_dir()?;
    let path = dir.join(&safe_name);
    let path_s = path.to_string_lossy().into_owned();
    run_curl(&["--max-time", "900", "--max-filesize", &MAX_INSTALLER_BYTES.to_string(), "-o", &path_s, installer_url])?;
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let actual: String = Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect();
    if actual != expected {
        let _ = std::fs::remove_file(&path);
        return Err("The download did not match the published checksum, so it was deleted.".into());
    }
    Ok(path_s)
}

/// Apply the verified update. Returns true when the caller should quit: on Windows and macOS the
/// installer takes over from here; on Linux the update is already in place and a new copy of Loop
/// has been started. On error nothing was changed and Loop keeps running.
pub fn install(path: &str) -> Result<bool, String> {
    let p = PathBuf::from(path);
    let in_update_dir = update_dir().is_ok_and(|d| p.parent() == Some(d.as_path()));
    if !in_update_dir || !p.is_file() {
        return Err("Only a downloaded update can be installed.".into());
    }
    #[cfg(windows)]
    {
        Command::new("msiexec").args(["/i", path, "/passive"]).spawn().map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(path).spawn().map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let lower = path.to_ascii_lowercase();
        let relaunch = if lower.ends_with(".appimage") {
            replace_appimage(&p)?
        } else if lower.ends_with(".deb") {
            install_deb(path)?;
            exe_path().ok_or("The update is installed. Start Loop again to use it.")?
        } else {
            return Err("This update file cannot be installed here.".into());
        };
        // Start the new copy only once this one has exited: Loop allows a single running copy, so a
        // copy started earlier would hand itself to this one and close, leaving no Loop open.
        Command::new("sh")
            .args(["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec \"$2\"", "sh"])
            .arg(std::process::id().to_string())
            .arg(&relaunch)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("The update is installed, but Loop could not restart ({e}). Start it again to use it."))?;
        Ok(true)
    }
}

/// Swap the running AppImage for the new one. Linux keeps the running file's data alive, so the
/// rename is safe while Loop runs; the copy goes next to the target first so the rename is atomic.
#[cfg(all(unix, not(target_os = "macos")))]
fn replace_appimage(new: &std::path::Path) -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;
    let target = appimage_path().ok_or("Loop is not running from an AppImage, so it cannot replace one.")?;
    let staged = target.with_extension("update-tmp");
    let fail = |e: std::io::Error| {
        let _ = std::fs::remove_file(&staged);
        format!("Could not replace {}: {e}", target.display())
    };
    std::fs::copy(new, &staged).map_err(fail)?;
    std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755)).map_err(fail)?;
    std::fs::rename(&staged, &target).map_err(fail)?;
    let _ = std::fs::remove_file(new);
    Ok(target)
}

/// Upgrade the .deb through the system package manager, behind the desktop's password prompt
/// (pkexec). Waits for it to finish so a cancelled or failed install leaves Loop open.
#[cfg(all(unix, not(target_os = "macos")))]
fn install_deb(path: &str) -> Result<(), String> {
    let manual = format!("Run this in a terminal instead: sudo apt install {path}");
    let have = |c: &str| ["/usr/bin/", "/bin/"].iter().any(|d| std::path::Path::new(&format!("{d}{c}")).is_file());
    if !have("pkexec") {
        return Err(format!("This system has no graphical password prompt (pkexec). {manual}"));
    }
    let mut cmd = Command::new("pkexec");
    cmd.args(["env", "DEBIAN_FRONTEND=noninteractive"]);
    if have("apt-get") {
        cmd.args(["apt-get", "install", "-y", "--reinstall", "--allow-downgrades", path]);
    } else {
        cmd.args(["dpkg", "-i", path]);
    }
    let out = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Could not start the installer: {e}. {manual}"))?;
    match out.status.code() {
        Some(0) => {
            let _ = std::fs::remove_file(path);
            Ok(())
        }
        // pkexec: 126 = the password prompt was dismissed, 127 = not authorized.
        Some(126) | Some(127) => Err("The update was not installed: the password prompt was cancelled or refused.".into()),
        _ => {
            let err = String::from_utf8_lossy(&out.stderr);
            let line = err.lines().rev().find(|l| !l.trim().is_empty() && !l.starts_with("W:")).unwrap_or("unknown error");
            Err(format!("The package manager could not install the update ({}). {manual}", line.trim()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_numerically() {
        assert!(is_newer("v1.10.0", "1.9.9"));
        assert!(is_newer("2.0.0", "1.4.0"));
        assert!(!is_newer("v1.4.0", "1.4.0"));
        assert!(!is_newer("1.3.9", "1.4.0"));
    }

    #[test]
    fn release_picks_platform_installer_and_its_checksum() {
        let r: Release = serde_json::from_str(
            r#"{"tag_name":"v9.0.0","html_url":"https://github.com/x","body":"notes","assets":[
            {"name":"ezCLI_9.0.0_x64_en-US.msi","browser_download_url":"https://github.com/Aryansingh0783/ezCLI/releases/download/v9.0.0/ezCLI_9.0.0_x64_en-US.msi","size":5},
            {"name":"ezCLI_9.0.0_x64_en-US.msi.sha256","browser_download_url":"https://github.com/Aryansingh0783/ezCLI/releases/download/v9.0.0/ezCLI_9.0.0_x64_en-US.msi.sha256","size":1},
            {"name":"ezCLI_9.0.0_aarch64.dmg","browser_download_url":"https://github.com/Aryansingh0783/ezCLI/releases/download/v9.0.0/ezCLI_9.0.0_aarch64.dmg","size":5}]}"#,
        )
        .unwrap();
        let info = pick(r, "1.0.0", Some("msi"));
        assert!(info.available);
        assert_eq!(info.latest, "9.0.0");
        assert!(info.installer_name.as_deref().unwrap().ends_with(".msi"));
        assert!(info.checksum_url.as_deref().unwrap().ends_with(".msi.sha256"));
        assert_eq!(info.method.as_deref(), Some("msi"));
    }

    fn linux_release() -> Release {
        serde_json::from_str(
            r#"{"tag_name":"v9.0.0","html_url":"https://github.com/x","assets":[
            {"name":"Loop_9.0.0_amd64.AppImage","browser_download_url":"https://github.com/Aryansingh0783/Loop/releases/download/v9.0.0/Loop_9.0.0_amd64.AppImage","size":5},
            {"name":"Loop_9.0.0_amd64.AppImage.sha256","browser_download_url":"https://github.com/Aryansingh0783/Loop/releases/download/v9.0.0/Loop_9.0.0_amd64.AppImage.sha256","size":1},
            {"name":"Loop_9.0.0_amd64.deb","browser_download_url":"https://github.com/Aryansingh0783/Loop/releases/download/v9.0.0/Loop_9.0.0_amd64.deb","size":5},
            {"name":"Loop_9.0.0_amd64.deb.sha256","browser_download_url":"https://github.com/Aryansingh0783/Loop/releases/download/v9.0.0/Loop_9.0.0_amd64.deb.sha256","size":1}]}"#,
        )
        .unwrap()
    }

    #[test]
    fn linux_update_matches_how_loop_was_installed() {
        // A .deb install must get the .deb, not the AppImage that sorts first in the release.
        let deb = pick(linux_release(), "1.0.0", Some("deb"));
        assert_eq!(deb.installer_name.as_deref(), Some("Loop_9.0.0_amd64.deb"));
        assert!(deb.checksum_url.as_deref().unwrap().ends_with(".deb.sha256"));
        assert_eq!(deb.method.as_deref(), Some("deb"));

        let app = pick(linux_release(), "1.0.0", Some("appimage"));
        assert_eq!(app.installer_name.as_deref(), Some("Loop_9.0.0_amd64.AppImage"));
        assert_eq!(app.method.as_deref(), Some("appimage"));

        // Arch package or source build: no installer, so the UI sends the user to the release page.
        let other = pick(linux_release(), "1.0.0", None);
        assert!(other.available);
        assert!(other.installer_url.is_none() && other.checksum_url.is_none() && other.method.is_none());
    }

    #[test]
    fn downloads_are_limited_to_this_repo() {
        assert!(trusted("https://github.com/Aryansingh0783/ezCLI/releases/download/v1/x.msi"));
        assert!(trusted("https://github.com/Aryansingh0783/Loop/releases/download/v1/x.msi"));
        assert!(!trusted("https://github.com/Aryansingh0783/Loopy/releases/download/v1/x.msi"));
        assert!(!trusted("https://evil.example/ezCLI.msi"));
        assert!(!trusted("https://github.com/someone/else/releases/download/v1/x.msi"));
        assert!(download("https://evil.example/a.msi", "https://evil.example/a.sha256", "a.msi").is_err());
        assert!(install("C:\\Windows\\notepad.exe").is_err());
    }

    #[test]
    #[ignore = "reads the live GitHub release API"]
    fn real_latest_release_is_readable() {
        let info = check().expect("GitHub reachable");
        eprintln!("{info:?}");
        assert!(!info.latest.is_empty());
    }
}
