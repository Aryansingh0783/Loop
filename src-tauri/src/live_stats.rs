//! Live machine load for the status bar while a chat runs: processor, memory and graphics card.
//!
//! Every number is `None` when this machine cannot tell: no graphics-card figure on a card the driver tools
//! do not report (only NVIDIA, through `nvidia-smi`, and AMD through the kernel's sysfs files on Linux, are
//! read), and no first processor figure until a second sample exists, because load is a difference between
//! two readings.
use serde::Serialize;

/// One reading of the machine. Memory is in MiB; the percentages are 0 to 100.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveStats {
    pub cpu_pct: Option<f32>,
    pub ram_used_mib: Option<u64>,
    pub ram_total_mib: Option<u64>,
    pub gpu_pct: Option<f32>,
    pub vram_used_mib: Option<u64>,
    pub vram_total_mib: Option<u64>,
}

/// Cumulative processor time as (busy + idle, idle); load is the busy share of the change between two readings.
type CpuTimes = (u64, u64);

/// Busy share, in percent, between two cumulative readings. `None` when no time passed.
#[cfg_attr(not(any(windows, target_os = "linux", test)), allow(dead_code))]
fn cpu_pct(prev: CpuTimes, now: CpuTimes) -> Option<f32> {
    let total = now.0.checked_sub(prev.0)?;
    let idle = now.1.checked_sub(prev.1)?;
    if total == 0 {
        return None;
    }
    Some((100.0 * (total.saturating_sub(idle)) as f32 / total as f32).clamp(0.0, 100.0))
}

/// First line of `/proc/stat`: `cpu  user nice system idle iowait irq softirq steal ...`.
#[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
fn parse_proc_stat(text: &str) -> Option<CpuTimes> {
    let line = text.lines().next()?.strip_prefix("cpu")?;
    let n: Vec<u64> = line.split_whitespace().take(8).filter_map(|v| v.parse().ok()).collect();
    if n.len() < 5 {
        return None;
    }
    Some((n.iter().sum(), n[3] + n[4]))
}

/// `(total, available)` in MiB from `/proc/meminfo`.
#[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
fn parse_meminfo_mib(text: &str) -> Option<(u64, u64)> {
    let kb = |key: &str| -> Option<u64> { text.lines().find_map(|l| l.strip_prefix(key))?.split_whitespace().next()?.parse().ok() };
    Some((kb("MemTotal:")? / 1024, kb("MemAvailable:")? / 1024))
}

/// `nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits`: one line per
/// card. Several cards read as one GPU: the busiest card's load, and the memory of all of them added up, so the
/// figures never describe a card the work is not on.
#[cfg_attr(not(any(windows, target_os = "linux", test)), allow(dead_code))]
fn parse_nvidia_load(text: &str) -> Option<(f32, u64, u64)> {
    let mut best: Option<(f32, u64, u64)> = None;
    for line in text.lines() {
        let f: Vec<&str> = line.split(',').map(str::trim).collect();
        if f.len() < 3 {
            continue;
        }
        let (Ok(pct), Ok(used), Ok(total)) = (f[0].parse::<f32>(), f[1].parse::<u64>(), f[2].parse::<u64>()) else { continue };
        if total > 0 {
            best = Some(merge_gpu(best, pct, used.min(total), total));
        }
    }
    best
}

/// Add one card to the running figure: busiest load, memory summed.
#[cfg_attr(not(any(windows, target_os = "linux", test)), allow(dead_code))]
fn merge_gpu(acc: Option<(f32, u64, u64)>, pct: f32, used: u64, total: u64) -> (f32, u64, u64) {
    let pct = pct.clamp(0.0, 100.0);
    match acc {
        Some((p, u, t)) => (p.max(pct), u + used, t + total),
        None => (pct, used, total),
    }
}

#[cfg(target_os = "linux")]
static PREV_CPU: std::sync::Mutex<Option<CpuTimes>> = std::sync::Mutex::new(None);
#[cfg(windows)]
static PREV_CPU: std::sync::Mutex<Option<CpuTimes>> = std::sync::Mutex::new(None);

#[cfg(any(windows, target_os = "linux"))]
fn sample_cpu(now: CpuTimes) -> Option<f32> {
    let mut prev = PREV_CPU.lock().ok()?;
    let out = prev.and_then(|p| cpu_pct(p, now));
    *prev = Some(now);
    out
}

#[cfg(target_os = "linux")]
fn cpu_and_ram() -> (Option<f32>, Option<(u64, u64)>) {
    let cpu = std::fs::read_to_string("/proc/stat").ok().and_then(|t| parse_proc_stat(&t)).and_then(sample_cpu);
    let ram = std::fs::read_to_string("/proc/meminfo").ok().and_then(|t| parse_meminfo_mib(&t));
    (cpu, ram.map(|(total, avail)| (total, total.saturating_sub(avail))))
}

#[cfg(windows)]
fn cpu_and_ram() -> (Option<f32>, Option<(u64, u64)>) {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::GetSystemTimes;
    let ft = |f: FILETIME| (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime);
    let mut cpu = None;
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: the three pointers are to live locals.
    if unsafe { GetSystemTimes(Some(&mut idle as *mut _), Some(&mut kernel as *mut _), Some(&mut user as *mut _)) }.is_ok() {
        // kernel time already includes idle time
        cpu = sample_cpu((ft(kernel) + ft(user), ft(idle)));
    }
    let mut ram = None;
    let mut status = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // SAFETY: `status` is initialised with its own length, as the call requires.
    if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() {
        let total = status.ullTotalPhys / (1024 * 1024);
        ram = Some((total, total.saturating_sub(status.ullAvailPhys / (1024 * 1024))));
    }
    (cpu, ram)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn cpu_and_ram() -> (Option<f32>, Option<(u64, u64)>) {
    (None, None)
}

/// AMD cards on Linux: the kernel driver's own files, no tool needed. Returns (busy %, used MiB, total MiB).
#[cfg(target_os = "linux")]
fn amd_load() -> Option<(f32, u64, u64)> {
    let mut best: Option<(f32, u64, u64)> = None;
    for entry in std::fs::read_dir("/sys/class/drm").ok()?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        // card0, card1 ... but not card0-DP-1 (an output on a card)
        if !name.starts_with("card") || name.contains('-') {
            continue;
        }
        let dir = entry.path().join("device");
        let read = |f: &str| std::fs::read_to_string(dir.join(f)).ok()?.trim().parse::<u64>().ok();
        let (Some(busy), Some(used), Some(total)) = (read("gpu_busy_percent"), read("mem_info_vram_used"), read("mem_info_vram_total")) else { continue };
        let total_mib = total / (1024 * 1024);
        if total_mib > 0 {
            best = Some(merge_gpu(best, busy as f32, (used / (1024 * 1024)).min(total_mib), total_mib));
        }
    }
    best
}

#[cfg(not(target_os = "linux"))]
fn amd_load() -> Option<(f32, u64, u64)> {
    None
}

fn gpu_load() -> Option<(f32, u64, u64)> {
    crate::system_profile::nvidia_smi_query("utilization.gpu,memory.used,memory.total").and_then(|t| parse_nvidia_load(&t)).or_else(amd_load)
}

/// One reading. Blocking (it may run `nvidia-smi`), so call it off the UI thread.
pub fn read() -> LiveStats {
    let (cpu, ram) = cpu_and_ram();
    let gpu = gpu_load();
    LiveStats {
        cpu_pct: cpu,
        ram_used_mib: ram.map(|r| r.1),
        ram_total_mib: ram.map(|r| r.0),
        gpu_pct: gpu.map(|g| g.0),
        vram_used_mib: gpu.map(|g| g.1),
        vram_total_mib: gpu.map(|g| g.2),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_load_is_the_busy_share_of_the_change() {
        assert_eq!(cpu_pct((1000, 800), (1100, 850)), Some(50.0));
        assert_eq!(cpu_pct((1000, 800), (1000, 800)), None, "no time passed");
        assert_eq!(cpu_pct((1000, 800), (900, 850)), None, "a counter that went backwards");
        assert_eq!(cpu_pct((0, 0), (100, 100)), Some(0.0));
    }

    #[test]
    fn reads_proc_stat_and_meminfo() {
        let stat = "cpu  100 10 50 800 40 5 5 0 0 0\ncpu0 1 1 1 1 1 1 1 0 0 0\n";
        assert_eq!(parse_proc_stat(stat), Some((1010, 840)));
        assert_eq!(parse_proc_stat("garbage"), None);
        let mem = "MemTotal:       16384000 kB\nMemFree: 1 kB\nMemAvailable:    8192000 kB\n";
        assert_eq!(parse_meminfo_mib(mem), Some((16000, 8000)));
        assert_eq!(parse_meminfo_mib("MemTotal: 5 kB\n"), None);
    }

    #[test]
    fn several_nvidia_cards_read_as_one_gpu() {
        // busiest load, memory added up
        let text = "7, 900, 2048\n83, 10240, 12288\n";
        assert_eq!(parse_nvidia_load(text), Some((83.0, 11140, 14336)));
        assert_eq!(parse_nvidia_load("40, 100, 200"), Some((40.0, 100, 200)));
        assert_eq!(parse_nvidia_load("not a number, 1, 2"), None);
        assert_eq!(parse_nvidia_load(""), None);
    }

    #[test]
    fn this_machine_reports_memory() {
        if cfg!(any(windows, target_os = "linux")) {
            let s = read();
            assert!(s.ram_total_mib.unwrap_or(0) > 0);
            assert!(s.ram_used_mib.unwrap_or(0) <= s.ram_total_mib.unwrap_or(0));
        }
    }
}
