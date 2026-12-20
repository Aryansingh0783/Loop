//! Finds model files (GGUF) already on this PC, whoever downloaded them, so they can be run with a plain
//! llama.cpp build: no LM Studio and no Ollama needed.
//!
//! The scan reads directory listings, file sizes and the first 8 bytes of each model file (its GGUF header). It never
//! runs or uploads a file.

use crate::lock::LockExt;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Found {
    pub path: String,
    pub name: String,
    pub bytes: u64,
    pub quant: String,
    /// Where it was found, for the list ("LM Studio", "Hugging Face cache", "Downloads", …).
    pub source: String,
    /// Why llama.cpp cannot load this file (see `header_problem`); `None` for a usable model. Unreadable files are
    /// listed so the user can see why a file they have is not offered, but they never enter a model catalog.
    pub problem: Option<String>,
}

impl Found {
    pub fn usable(&self) -> bool {
        self.problem.is_none()
    }
}

/// Folders the user added; remembered for the model menu, which has no way to pass them.
static EXTRA: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn set_extra(folders: &[String]) {
    *EXTRA.lock_ok() = folders.iter().filter(|f| !f.trim().is_empty()).cloned().collect();
}

const MIN_BYTES: u64 = 50 * 1024 * 1024;
const MAX_FOUND: usize = 500;
/// Unreadable files listed at most, so a folder of broken downloads cannot crowd out the usable models.
const MAX_UNREADABLE: usize = 100;
const SKIP_DIRS: &[&str] = &[
    "node_modules", ".git", "target", "windows", "program files", "program files (x86)", "$recycle.bin", "system volume information",
    "appdata\\local\\temp", "proc", "sys", "dev", "__pycache__", ".cargo", ".rustup", ".npm", ".venv", "venv", "site-packages", "library",
];

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from)
}

/// The places model files usually live, whichever app put them there.
pub fn default_roots() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(h) = home() {
        for p in [
            ".lmstudio/models", ".cache/lm-studio/models", ".cache/huggingface/hub", ".cache/llama.cpp", "AppData/Local/llama.cpp", "jan/models",
            ".local/share/nomic.ai/GPT4All", "AppData/Local/nomic.ai/GPT4All", "models", "Models", "llama.cpp/models", "koboldcpp", "text-generation-webui/models",
            ".ezcli/models", "Downloads", "Documents", "Desktop",
        ] {
            v.push(h.join(p));
        }
    }
    if cfg!(windows) {
        for d in 'C'..='Z' {
            for sub in ["models", "Models", "AI", "LLM", "llm"] {
                v.push(PathBuf::from(format!("{d}:\\{sub}")));
            }
        }
    } else {
        for p in ["/models", "/opt/models", "/mnt", "/media", "/srv/models", "/usr/share/ollama"] {
            v.push(PathBuf::from(p));
        }
    }
    v
}

/// Every fixed drive (Windows) or the home folder and mounts (elsewhere), for a deeper search.
fn deep_roots() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        for d in 'C'..='Z' {
            let p = PathBuf::from(format!("{d}:\\"));
            if p.exists() {
                v.push(p);
            }
        }
    } else {
        if let Some(h) = home() {
            v.push(h);
        }
        for p in ["/mnt", "/media", "/opt", "/srv"] {
            v.push(PathBuf::from(p));
        }
    }
    v
}

fn source_of(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/").to_lowercase();
    for (needle, label) in [
        (".lmstudio", "LM Studio"),
        ("lm-studio", "LM Studio"),
        ("huggingface", "Hugging Face cache"),
        ("gpt4all", "GPT4All"),
        ("/jan/", "Jan"),
        ("koboldcpp", "KoboldCpp"),
        (".ezcli/models", "Downloaded in Loop"),
        ("llama.cpp", "llama.cpp"),
        ("/downloads/", "Downloads"),
        ("/documents/", "Documents"),
        ("/desktop/", "Desktop"),
    ] {
        if s.contains(needle) {
            return label.to_string();
        }
    }
    "Other".to_string()
}

/// `Q4_K_M`, `IQ3_XXS`, `Q8_0`, `F16`, `BF16`… read from the file name; empty when none is there.
pub fn quant_of(name: &str) -> String {
    let up = name.to_uppercase().replace(['-', '.'], "_");
    let toks: Vec<&str> = up.split('_').collect();
    for (i, t) in toks.iter().enumerate() {
        let is_q = (t.starts_with('Q') || t.starts_with("IQ")) && t.chars().nth(if t.starts_with("IQ") { 2 } else { 1 }).is_some_and(|c| c.is_ascii_digit());
        if is_q {
            let mut q = t.to_string();
            for next in toks.iter().skip(i + 1).take(2) {
                if matches!(*next, "K" | "M" | "S" | "L" | "XL" | "XS" | "XXS" | "0" | "1" | "NL") {
                    q.push('_');
                    q.push_str(next);
                } else {
                    break;
                }
            }
            return q;
        }
        if matches!(*t, "F16" | "BF16" | "F32" | "FP16") {
            return t.to_string();
        }
    }
    String::new()
}

/// A model llama.cpp can start from: not a vision projector, and for a model split into parts only the first.
pub fn usable(name: &str) -> bool {
    let l = name.to_lowercase();
    if !l.ends_with(".gguf") || l.contains("mmproj") {
        return false;
    }
    if let Some(i) = l.rfind("-of-") {
        // name-00002-of-00005.gguf: only part 1 starts the model
        let head = &l[..i];
        let part: String = head.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
        if !part.is_empty() && part.trim_start_matches('0') != "1" {
            return false;
        }
    }
    true
}

/// A path that can be handed to a program as one argument without being read as an option.
pub fn safe_path(p: &str) -> bool {
    !p.is_empty() && p.len() <= 1024 && !p.starts_with('-') && !p.chars().any(|c| c.is_control() || c == '"') && Path::new(p).is_absolute()
}

/// Why a file with the right name cannot be a model llama.cpp will load, read from its first 8 bytes:
/// the "GGUF" magic and a plausible little-endian format version (3 today; a later one is let through). A download that
/// was only pre-allocated, a renamed GGML file or an HTML error page saved as `.gguf` all fail here,
/// and each of them otherwise ends as a crash or a bare error inside llama.cpp.
pub fn header_problem(path: &Path) -> Option<&'static str> {
    use std::io::Read;
    let mut head = [0u8; 8];
    let Ok(mut f) = std::fs::File::open(path) else { return Some("the file cannot be opened") };
    if f.read_exact(&mut head).is_err() {
        return Some("the file is too short to be a model");
    }
    if &head[..4] != b"GGUF" {
        return Some("the file does not start with a GGUF header");
    }
    match u32::from_le_bytes([head[4], head[5], head[6], head[7]]) {
        1..=0xFFFF => None,
        _ => Some("the GGUF version field is not valid (a big-endian or damaged file)"),
    }
}

/// The few `general.*` facts read from a GGUF file's metadata.
#[derive(Debug, Default, PartialEq)]
struct Meta {
    arch: Option<String>,
    kind: Option<String>,
}

/// Read `general.architecture` and `general.type` from the metadata at the start of a GGUF (v2 or later) file.
/// Reads at most 4 MiB and stops at the first key it cannot step over, so a huge or odd file costs little.
fn read_meta(path: &Path) -> Option<Meta> {
    use std::io::Read;
    const LIMIT: u64 = 4 << 20;
    let f = std::fs::File::open(path).ok()?;
    let mut r = std::io::BufReader::new(f).take(LIMIT);
    let mut b8 = [0u8; 8];
    let mut b4 = [0u8; 4];
    r.read_exact(&mut b8).ok()?;
    if &b8[..4] != b"GGUF" || u32::from_le_bytes([b8[4], b8[5], b8[6], b8[7]]) < 2 {
        return None;
    }
    r.read_exact(&mut b8).ok()?; // tensor count
    r.read_exact(&mut b8).ok()?;
    let kv = u64::from_le_bytes(b8);
    let mut meta = Meta::default();
    fn u64_of(r: &mut impl Read) -> Option<u64> {
        let mut b = [0u8; 8];
        r.read_exact(&mut b).ok()?;
        Some(u64::from_le_bytes(b))
    }
    fn string(r: &mut impl Read) -> Option<String> {
        let n = u64_of(r)?;
        if n > 1 << 20 {
            return None;
        }
        let mut v = vec![0u8; n as usize];
        r.read_exact(&mut v).ok()?;
        Some(String::from_utf8_lossy(&v).into_owned())
    }
    /// Step over one value of type `t`.
    fn skip(r: &mut impl Read, t: u32) -> Option<()> {
        let fixed = match t {
            0 | 1 | 7 => 1,
            2 | 3 => 2,
            4..=6 => 4,
            10..=12 => 8,
            8 => {
                string(r)?;
                return Some(());
            }
            9 => {
                let mut b = [0u8; 4];
                r.read_exact(&mut b).ok()?;
                let inner = u32::from_le_bytes(b);
                let n = u64_of(r)?;
                for _ in 0..n {
                    skip(r, inner)?;
                }
                return Some(());
            }
            _ => return None,
        };
        std::io::copy(&mut r.take(fixed), &mut std::io::sink()).ok()?;
        Some(())
    }
    for _ in 0..kv.min(4096) {
        let Some(key) = string(&mut r) else { break };
        if r.read_exact(&mut b4).is_err() {
            break;
        }
        let t = u32::from_le_bytes(b4);
        if t == 8 && (key == "general.architecture" || key == "general.type") {
            let Some(v) = string(&mut r) else { break };
            if key == "general.architecture" { meta.arch = Some(v) } else { meta.kind = Some(v) }
            if meta.arch.is_some() && meta.kind.is_some() {
                break;
            }
        } else if skip(&mut r, t).is_none() {
            break;
        }
    }
    Some(meta)
}

/// Why a readable GGUF file still cannot be started as a chat model: a LoRA adapter (it only works on top of its base
/// model) or a file without a model type. Only what the file itself says is used, so a model type that a newer
/// llama.cpp knows is never hidden here.
fn meta_problem(path: &Path, name: &str) -> Option<String> {
    let meta = read_meta(path)?;
    let lora = meta.kind.as_deref() == Some("adapter")
        || (meta.kind.is_none() && { let l = name.to_lowercase(); l.contains("lora") || l.contains("adapter") });
    if lora {
        return Some("this is a LoRA adapter, not a whole model; it only works on top of its base model, so load the base model instead".into());
    }
    if meta.arch.as_deref().map_or(true, str::is_empty) {
        return Some("the file does not say which model type it is (no general.architecture), so llama.cpp cannot load it".into());
    }
    None
}

/// Everything that keeps a file from loading: a bad header first, then what its metadata says.
pub fn model_problem(path: &Path, name: &str) -> Option<String> {
    match header_problem(path) {
        Some(p) => Some(format!("{p}. Download it again, or delete it")),
        None => meta_problem(path, name),
    }
}

fn skip_dir(name: &str) -> bool {
    let l = name.to_lowercase();
    SKIP_DIRS.iter().any(|s| *s == l)
}

/// Only usable models count toward the cap: unreadable ones are capped on their own (`MAX_UNREADABLE`).
fn full(out: &[Found]) -> bool {
    out.iter().filter(|f| f.usable()).count() >= MAX_FOUND
}

fn walk(dir: &Path, depth: u32, started: &Instant, budget: Duration, seen_dirs: &mut HashSet<PathBuf>, out: &mut Vec<Found>) {
    if depth == 0 || full(out) || started.elapsed() > budget {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if full(out) || started.elapsed() > budget {
            return;
        }
        let path = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            // hidden folders are skipped, except the ones model apps use
            if skip_dir(&name) || (name.starts_with('.') && !matches!(name.as_str(), ".lmstudio" | ".cache" | ".local" | ".config")) {
                continue;
            }
            if seen_dirs.insert(path.clone()) {
                walk(&path, depth - 1, started, budget, seen_dirs, out);
            }
        } else if usable(&name) {
            // symlinks (Hugging Face cache snapshots) point at the real blob: read through them
            let Ok(meta) = std::fs::metadata(&path) else { continue };
            let p = path.to_string_lossy().to_string();
            if !safe_path(&p) {
                continue;
            }
            // a damaged or foreign file is listed with the reason, so it is never offered and then fails to load; a
            // small file is listed only then (a small readable one is a tokenizer test file, not a model)
            let problem = model_problem(&path, &name);
            let small = meta.len() < MIN_BYTES;
            if (small && problem.is_none()) || (problem.is_some() && out.iter().filter(|f| !f.usable()).count() >= MAX_UNREADABLE) {
                continue;
            }
            {
                out.push(Found { name: name.trim_end_matches(".gguf").trim_end_matches(".GGUF").to_string(), quant: quant_of(&name), source: source_of(&path), path: p, bytes: meta.len(), problem });
            }
        }
    }
}

/// Look for model files. `deep` also searches whole drives (slower, capped at about 40 seconds).
pub fn scan(deep: bool) -> Vec<Found> {
    let started = Instant::now();
    let budget = Duration::from_secs(if deep { 40 } else { 12 });
    let mut roots = default_roots();
    roots.extend(EXTRA.lock_ok().iter().map(PathBuf::from));
    if deep {
        roots.extend(deep_roots());
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for r in roots {
        // a disconnected network drive can make even "does this folder exist" slow: stop looking when time is up
        if started.elapsed() > budget {
            break;
        }
        if r.is_dir() && seen.insert(r.clone()) {
            walk(&r, if deep { 9 } else { 7 }, &started, budget, &mut seen, &mut out);
        }
    }
    // the same file can be reached by two routes (a shortcut, a nested root): keep one
    let mut keys = HashSet::new();
    out.retain(|f| keys.insert(std::fs::canonicalize(&f.path).map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|_| f.path.clone())));
    out.sort_by_cached_key(|f| f.name.to_lowercase());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantisation_is_read_from_the_file_name() {
        assert_eq!(quant_of("Qwen3-8B-Q4_K_M.gguf"), "Q4_K_M");
        assert_eq!(quant_of("llama-3.1-8b-instruct.Q8_0.gguf"), "Q8_0");
        assert_eq!(quant_of("model-IQ3_XXS.gguf"), "IQ3_XXS");
        assert_eq!(quant_of("gemma-2b-f16.gguf"), "F16");
        assert_eq!(quant_of("gemma-3-12b-it-UD-Q8_K_XL.gguf"), "Q8_K_XL");
        assert_eq!(quant_of("plain.gguf"), "");
    }

    #[test]
    fn only_startable_models_are_listed() {
        assert!(usable("a-Q4_K_M.gguf"));
        assert!(usable("big-00001-of-00004.gguf"));
        assert!(!usable("big-00002-of-00004.gguf"));
        assert!(!usable("mmproj-model-f16.gguf"));
        assert!(!usable("notes.txt"));
    }

    #[test]
    fn launch_paths_cannot_become_options_or_break_quoting() {
        assert!(safe_path(if cfg!(windows) { "C:\\models\\a.gguf" } else { "/home/u/models/a b.gguf" }));
        assert!(!safe_path("--help"));
        assert!(!safe_path("relative/a.gguf"));
        assert!(!safe_path("/x/\"a\".gguf"));
        assert!(!safe_path("/x/a\n.gguf"));
    }

    #[test]
    fn a_scan_finds_big_gguf_files_and_ignores_small_or_split_parts() {
        let dir = std::env::temp_dir().join(format!("ezcli-scan-{}", std::process::id()));
        let sub = dir.join("deep").join("er");
        std::fs::create_dir_all(&sub).unwrap();
        // sparse files: the size is real to the file system, only the header is written
        let big = |p: &Path, head: &[u8]| {
            use std::io::Write;
            let mut f = std::fs::File::create(p).unwrap();
            f.write_all(head).unwrap();
            f.set_len(MIN_BYTES + 1).unwrap();
        };
        let v3 = gguf(&[("general.architecture", "llama")]);
        big(&sub.join("good-Q4_K_M.gguf"), &v3);
        big(&sub.join("part-00002-of-00003.gguf"), &v3);
        big(&sub.join("preallocated-Q4_K_M.gguf"), b"");
        big(&sub.join("old-ggml-Q4_K_M.gguf"), b"ggjt\x03\x00\x00\x00");
        big(&sub.join("error-page-Q4_K_M.gguf"), b"<!DOCTYPE html>");
        big(&sub.join("big-endian-Q4_K_M.gguf"), b"GGUF\x00\x00\x00\x03");
        std::fs::write(sub.join("tiny.gguf"), b"x").unwrap();
        // small but readable: a tokenizer test file, not a model
        std::fs::write(sub.join("ggml-vocab-llama.gguf"), b"GGUF\x03\x00\x00\x00vocab").unwrap();
        let mut out = Vec::new();
        walk(&dir, 6, &Instant::now(), Duration::from_secs(5), &mut HashSet::new(), &mut out);
        let _ = std::fs::remove_dir_all(&dir);
        // only one file can be loaded; the five damaged ones (a small one too) are listed with their reason and never offered
        let usable: Vec<&Found> = out.iter().filter(|f| f.usable()).collect();
        assert_eq!(usable.len(), 1);
        assert_eq!(usable[0].name, "good-Q4_K_M");
        assert_eq!(usable[0].quant, "Q4_K_M");
        let mut bad: Vec<(String, String)> = out.iter().filter_map(|f| f.problem.clone().map(|p| (f.name.clone(), p))).collect();
        bad.sort();
        assert_eq!(bad.len(), 5, "{bad:?}");
        assert!(bad.iter().any(|(n, p)| n == "tiny" && p.contains("too short")));
        assert!(!out.iter().any(|f| f.name == "ggml-vocab-llama"));
        assert!(bad.iter().any(|(n, p)| n == "preallocated-Q4_K_M" && p.contains("GGUF header")));
        assert!(bad.iter().any(|(n, p)| n == "error-page-Q4_K_M" && p.contains("GGUF header")));
        assert!(bad.iter().any(|(n, p)| n == "big-endian-Q4_K_M" && p.contains("version")));
    }

    /// A minimal GGUF v3 file with the given string keys (and one u32 and one string-array key before them).
    fn gguf(keys: &[(&str, &str)]) -> Vec<u8> {
        let mut v = b"GGUF".to_vec();
        v.extend(3u32.to_le_bytes());
        v.extend(0u64.to_le_bytes());
        v.extend((keys.len() as u64 + 2).to_le_bytes());
        let s = |v: &mut Vec<u8>, t: &str| {
            v.extend((t.len() as u64).to_le_bytes());
            v.extend(t.as_bytes());
        };
        s(&mut v, "general.alignment");
        v.extend(4u32.to_le_bytes());
        v.extend(32u32.to_le_bytes());
        s(&mut v, "general.tags");
        v.extend(9u32.to_le_bytes());
        v.extend(8u32.to_le_bytes());
        v.extend(2u64.to_le_bytes());
        s(&mut v, "a");
        s(&mut v, "bc");
        for (k, val) in keys {
            s(&mut v, k);
            v.extend(8u32.to_le_bytes());
            s(&mut v, val);
        }
        v
    }

    #[test]
    fn lora_adapters_and_typeless_files_are_flagged_and_models_are_not() {
        let dir = std::env::temp_dir().join(format!("ezcli-meta-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let check = |name: &str, bytes: Vec<u8>| {
            let p = dir.join(name);
            std::fs::write(&p, bytes).unwrap();
            model_problem(&p, name)
        };
        assert_eq!(check("model.gguf", gguf(&[("general.architecture", "llama"), ("general.type", "model")])), None);
        assert_eq!(check("new.gguf", gguf(&[("general.architecture", "qwen9")])), None, "an unfamiliar type is left to llama.cpp");
        assert!(check("x.gguf", gguf(&[("general.architecture", "qwen4exp"), ("general.type", "adapter")])).unwrap().contains("LoRA"));
        assert!(check("Qwen-LoRA.gguf", gguf(&[("general.architecture", "qwen4exp")])).unwrap().contains("LoRA"));
        assert!(check("typeless.gguf", gguf(&[])).unwrap().contains("general.architecture"));
        assert!(check("zeros.gguf", vec![0u8; 64]).unwrap().contains("Download it again"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_header_is_judged_by_its_magic_and_version_and_never_panics_on_junk() {
        let dir = std::env::temp_dir().join(format!("ezcli-head-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let check = |name: &str, bytes: &[u8]| {
            let p = dir.join(name);
            std::fs::write(&p, bytes).unwrap();
            header_problem(&p)
        };
        assert_eq!(check("v1", b"GGUF\x01\x00\x00\x00"), None);
        assert_eq!(check("v3", b"GGUF\x03\x00\x00\x00rest of the file"), None);
        assert_eq!(check("later", b"GGUF\x04\x00\x00\x00"), None, "a newer format version must not hide the model");
        assert!(check("empty", b"").unwrap().contains("too short"));
        assert!(check("cut", b"GGUF\x03").unwrap().contains("too short"));
        assert!(check("zeros", &[0u8; 64]).unwrap().contains("GGUF header"));
        assert!(check("big-endian", b"GGUF\x00\x00\x00\x03").unwrap().contains("version"));
        assert!(check("v0", b"GGUF\x00\x00\x00\x00").unwrap().contains("version"));
        assert!(header_problem(&dir.join("missing")).unwrap().contains("cannot be opened"));
        assert!(header_problem(&dir).is_some(), "a folder is not a model");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
