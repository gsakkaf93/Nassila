use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;
use walkdir::WalkDir;

use crate::state::{AppState, ensure_subdir};

pub const AI_PROGRESS_EVENT: &str = "ai:download-progress";

const LLAMA_FALLBACK_TAG: &str = "b13723";
const LLAMA_LATEST_API_URL: &str = "https://api.github.com/repos/ggml-org/llama.cpp/releases/latest";
const LLAMA_WIN_VULKAN_FALLBACK_URL: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13723/llama-b13723-bin-win-vulkan-x64.zip";
const LLAMA_WIN_CPU_FALLBACK_URL: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13723/llama-b13723-bin-win-cpu-x64.zip";
const SANAD_7B_DKL_FILENAME: &str = "nassila-sanad-7b-dkl-5.6g.gguf";
const SANAD_7B_DKL_URL: &str = "https://huggingface.co/QinEmPeRoR93/nassila-sanad-7b/resolve/main/nassila-sanad-7b-dkl-5.6g.gguf";
const EMBED_GEMMA_FILENAME: &str = "embeddinggemma-300M-Q8_0.gguf";
const EMBED_GEMMA_URL: &str = "https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF/resolve/main/embeddinggemma-300M-Q8_0.gguf";
const BACKEND_MARKER_FILE: &str = "backend.txt";
const VERSION_MARKER_FILE: &str = "version.txt";

#[derive(Debug, Clone)]
pub struct LatestLlamaRelease {
    pub tag: String,
    pub vulkan_url: String,
    pub cpu_url: String,
}

pub fn parse_llama_release_json(json: &serde_json::Value) -> Option<LatestLlamaRelease> {
    let tag = json.get("tag_name")?.as_str()?.trim();
    if tag.is_empty() {
        return None;
    }
    let assets = json.get("assets")?.as_array()?;
    let mut vulkan_url: Option<String> = None;
    let mut cpu_url: Option<String> = None;
    for asset in assets {
        let Some(name) = asset.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(url) = asset.get("browser_download_url").and_then(|v| v.as_str()) else {
            continue;
        };
        if !url.starts_with("https://github.com/ggml-org/llama.cpp/releases/download/") {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if lower.ends_with("-bin-win-vulkan-x64.zip") {
            vulkan_url = Some(url.to_owned());
        } else if lower.ends_with("-bin-win-cpu-x64.zip") {
            cpu_url = Some(url.to_owned());
        }
    }
    Some(LatestLlamaRelease {
        tag: tag.to_owned(),
        vulkan_url: vulkan_url?,
        cpu_url: cpu_url?,
    })
}

fn fallback_llama_release() -> LatestLlamaRelease {
    LatestLlamaRelease {
        tag: LLAMA_FALLBACK_TAG.to_owned(),
        vulkan_url: LLAMA_WIN_VULKAN_FALLBACK_URL.to_owned(),
        cpu_url: LLAMA_WIN_CPU_FALLBACK_URL.to_owned(),
    }
}

async fn get_or_fetch_latest_llama(
    client: &reqwest::Client,
    ai: &ManagedAiState,
) -> Option<LatestLlamaRelease> {
    if let Ok(guard) = ai.latest_llama.lock()
        && let Some(cached) = guard.as_ref()
    {
        return Some(cached.clone());
    }
    let resp = client
        .get(LLAMA_LATEST_API_URL)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", format!("Nassila/{}", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(4))
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: serde_json::Value = resp.json().await.ok()?;
    let parsed = parse_llama_release_json(&json)?;
    if let Ok(mut guard) = ai.latest_llama.lock() {
        *guard = Some(parsed.clone());
    }
    Some(parsed)
}
const LINKED_PATHS_FILE: &str = "paths.json";
const MIN_SANAD_GGUF_BYTES: u64 = 500 * 1024 * 1024;
const MIN_EMBED_GGUF_BYTES: u64 = 50 * 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 4;
const MAX_SCAN_ENTRIES: usize = 4_000;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiLinkedPaths {
    pub engine_bin: Option<String>,
    pub sanad_model: Option<String>,
    pub embed_model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFolderScanResult {
    pub root: Option<String>,
    pub engine_bin: Option<String>,
    pub engine_backend: Option<String>,
    pub sanad_model: Option<String>,
    pub sanad_bytes: u64,
    pub embed_model: Option<String>,
    pub embed_bytes: u64,
}

#[cfg(windows)]
mod win_job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    type Handle = *mut c_void;
    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x0000_2000;

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *mut c_void, lp_name: *const u16) -> Handle;
        fn SetInformationJobObject(
            h_job: Handle,
            job_object_info_class: u32,
            lp_job_object_info: *const c_void,
            cb_job_object_info_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: Handle, h_process: Handle) -> i32;
        fn CloseHandle(h_object: Handle) -> i32;
    }

    pub struct KillOnCloseJob(Handle);

    // SAFETY: Windows Job Object handles are kernel handles safe to send across threads.
    unsafe impl Send for KillOnCloseJob {}

    impl KillOnCloseJob {
        pub fn new() -> Option<Self> {
            unsafe {
                let job = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
                if job.is_null() {
                    return None;
                }
                let mut info = JobObjectExtendedLimitInformation::default();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    job,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    (&raw const info).cast::<c_void>(),
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if ok == 0 {
                    CloseHandle(job);
                    return None;
                }
                Some(Self(job))
            }
        }

        pub fn assign(&self, child: &Child) {
            unsafe {
                let proc_handle = child.as_raw_handle();
                let _ = AssignProcessToJobObject(self.0, proc_handle);
            }
        }
    }

    impl Drop for KillOnCloseJob {
        fn drop(&mut self) {
            unsafe {
                if !self.0.is_null() {
                    CloseHandle(self.0);
                    self.0 = std::ptr::null_mut();
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub gpu_name: Option<String>,
    pub vram_gb: Option<f64>,
    pub ram_gb: Option<f64>,
    pub recommended_backend: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRuntimeStatusPayload {
    pub runtime_dir: String,
    pub llama_version: String,
    pub engine_ready: bool,
    pub engine_backend: Option<String>,
    pub engine_source: String,
    pub engine_path: Option<String>,
    pub sanad_model_ready: bool,
    pub sanad_model_bytes: u64,
    pub sanad_source: String,
    pub sanad_model_path: Option<String>,
    pub embed_model_ready: bool,
    pub embed_model_bytes: u64,
    pub embed_source: String,
    pub embed_model_path: Option<String>,
    pub sanad_running: bool,
    pub sanad_url: Option<String>,
    pub embed_running: bool,
    pub embed_url: Option<String>,
    pub hardware: HardwareInfo,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDownloadProgressPayload {
    pub component: String,
    pub stage: String,
    pub bytes_downloaded: u64,
    pub total_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiEnsureStartedResult {
    pub sanad_url: Option<String>,
    pub embed_url: Option<String>,
}

struct ManagedProc {
    child: Child,
    port: u16,
    #[cfg(windows)]
    _job: Option<win_job::KillOnCloseJob>,
}

impl ManagedProc {
    fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    fn kill_and_wait(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct ManagedAiState {
    sanad: Mutex<Option<ManagedProc>>,
    embed: Mutex<Option<ManagedProc>>,
    hardware: Mutex<Option<HardwareInfo>>,
    latest_llama: Mutex<Option<LatestLlamaRelease>>,
    cancel_download: AtomicBool,
}

impl ManagedAiState {
    pub fn new() -> Self {
        Self {
            sanad: Mutex::new(None),
            embed: Mutex::new(None),
            hardware: Mutex::new(None),
            latest_llama: Mutex::new(None),
            cancel_download: AtomicBool::new(false),
        }
    }

    pub fn stop_all(&self) {
        if let Ok(mut guard) = self.sanad.lock()
            && let Some(mut proc) = guard.take()
        {
            proc.kill_and_wait();
        }
        if let Ok(mut guard) = self.embed.lock()
            && let Some(mut proc) = guard.take()
        {
            proc.kill_and_wait();
        }
    }
}

pub fn resolve_ai_runtime_dir() -> Result<PathBuf, String> {
    ensure_subdir("ai-runtime")
}

fn engine_bin_path(root: &Path) -> PathBuf {
    let exe = if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    root.join("bin").join(exe)
}

fn sanad_model_path(root: &Path) -> PathBuf {
    root.join("models").join(SANAD_7B_DKL_FILENAME)
}

fn embed_model_path(root: &Path) -> PathBuf {
    root.join("models").join(EMBED_GEMMA_FILENAME)
}

fn file_size_if_exists(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn read_engine_backend(root: &Path) -> Option<String> {
    let marker = root.join("bin").join(BACKEND_MARKER_FILE);
    fs::read_to_string(marker)
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

fn linked_paths_file(root: &Path) -> PathBuf {
    root.join(LINKED_PATHS_FILE)
}

fn load_linked_paths(root: &Path) -> AiLinkedPaths {
    let path = linked_paths_file(root);
    let Ok(raw) = fs::read_to_string(path) else {
        return AiLinkedPaths::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_linked_paths(root: &Path, links: &AiLinkedPaths) -> Result<(), String> {
    fs::create_dir_all(root)
        .map_err(|e| format!("Failed to create AI runtime directory {}: {e}", root.display()))?;
    let json = serde_json::to_string_pretty(links)
        .map_err(|e| format!("Failed to serialize linked AI paths: {e}"))?;
    fs::write(linked_paths_file(root), json)
        .map_err(|e| format!("Failed to save linked AI paths: {e}"))
}

fn expected_engine_filename() -> &'static str {
    if cfg!(windows) {
        "llama-server.exe"
    } else {
        "llama-server"
    }
}

pub fn detect_engine_backend_from_dir(bin_path: &Path) -> String {
    let Some(dir) = bin_path.parent() else {
        return "cpu".to_owned();
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return "cpu".to_owned();
    };
    let mut has_cuda = false;
    let mut has_vulkan = false;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if name == "ggml-cuda.dll"
            || (name.starts_with("cudart64_") && name.ends_with(".dll"))
            || name.starts_with("libggml-cuda.so")
            || name.starts_with("libcudart.so")
        {
            has_cuda = true;
        } else if name == "ggml-vulkan.dll" || name.starts_with("libggml-vulkan.so") {
            has_vulkan = true;
        }
    }
    if has_cuda {
        "cuda".to_owned()
    } else if has_vulkan {
        "vulkan".to_owned()
    } else {
        "cpu".to_owned()
    }
}

pub fn has_gguf_magic(path: &Path) -> bool {
    use std::io::Read;
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    f.read_exact(&mut magic).is_ok() && &magic == b"GGUF"
}

pub fn validate_engine_bin(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Err(format!("Engine binary does not exist: {}", path.display()));
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if name != expected_engine_filename() {
        return Err(format!(
            "Selected file must be {} (got {}).",
            expected_engine_filename(),
            if name.is_empty() { "unknown" } else { &name }
        ));
    }
    Ok(detect_engine_backend_from_dir(path))
}

pub fn validate_gguf_model_with_min(path: &Path, min_bytes: u64, label: &str) -> Result<u64, String> {
    if !path.is_file() {
        return Err(format!("{label} model file does not exist: {}", path.display()));
    }
    let is_gguf = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("gguf"));
    if !is_gguf {
        return Err(format!("{label} model must be a .gguf file."));
    }
    if !has_gguf_magic(path) {
        return Err(format!("{label} file is not a valid GGUF binary (missing GGUF header)."));
    }
    let size = file_size_if_exists(path);
    if size < min_bytes {
        return Err(format!(
            "{label} file looks too small ({} MB; expected at least {} MB).",
            size / (1024 * 1024),
            min_bytes / (1024 * 1024)
        ));
    }
    Ok(size)
}

fn validate_model_for_component(component: &str, path: &Path) -> Result<u64, String> {
    match component {
        "sanad_7b" => validate_gguf_model_with_min(path, MIN_SANAD_GGUF_BYTES, "Sanad 7B"),
        "embed_gemma" => {
            validate_gguf_model_with_min(path, MIN_EMBED_GGUF_BYTES, "EmbeddingGemma")
        }
        other => Err(format!("Unsupported model component: {other}")),
    }
}

fn resolve_component_path(
    linked: Option<&str>,
    managed: PathBuf,
) -> (PathBuf, &'static str) {
    if let Some(raw) = linked.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(raw);
        if p.is_file() {
            return (p, "linked");
        }
    }
    if managed.is_file() {
        (managed, "managed")
    } else {
        (managed, "missing")
    }
}

fn resolve_engine_bin(root: &Path, links: &AiLinkedPaths) -> (PathBuf, &'static str) {
    resolve_component_path(links.engine_bin.as_deref(), engine_bin_path(root))
}

fn resolve_sanad_model(root: &Path, links: &AiLinkedPaths) -> (PathBuf, &'static str) {
    resolve_component_path(links.sanad_model.as_deref(), sanad_model_path(root))
}

fn resolve_embed_model(root: &Path, links: &AiLinkedPaths) -> (PathBuf, &'static str) {
    resolve_component_path(links.embed_model.as_deref(), embed_model_path(root))
}

fn effective_engine_backend(root: &Path, bin: &Path, source: &str) -> Option<String> {
    match source {
        "linked" => Some(detect_engine_backend_from_dir(bin)),
        "managed" => read_engine_backend(root).or_else(|| Some(detect_engine_backend_from_dir(bin))),
        _ => None,
    }
}

fn stop_service_slot(slot: &Mutex<Option<ManagedProc>>) {
    if let Ok(mut g) = slot.lock()
        && let Some(mut p) = g.take()
    {
        p.kill_and_wait();
    }
}

fn file_path_to_string(fp: FilePath) -> Option<String> {
    fp.into_path().ok().map(|p| p.to_string_lossy().into_owned())
}

fn rank_backend(backend: &str) -> u8 {
    match backend {
        "cuda" => 3,
        "vulkan" => 2,
        _ => 1,
    }
}

fn rank_sanad_filename(name_lower: &str) -> u8 {
    if name_lower.contains("dkl-5.6g") || name_lower.contains("dkl") {
        3
    } else if name_lower.contains("q8_0") {
        2
    } else {
        1
    }
}

fn rank_embed_filename(name_lower: &str) -> u8 {
    if name_lower.contains("q8_0") { 3 } else { 1 }
}

pub fn scan_ai_folder_with_mins(
    root: &Path,
    min_sanad_bytes: u64,
    min_embed_bytes: u64,
) -> AiFolderScanResult {
    let mut best_engine: Option<(u8, usize, PathBuf, String)> = None;
    let mut best_sanad: Option<(u8, u64, PathBuf)> = None;
    let mut best_embed: Option<(u8, u64, PathBuf)> = None;
    let engine_name = expected_engine_filename();

    for (visited, entry) in WalkDir::new(root)
        .max_depth(MAX_SCAN_DEPTH)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .enumerate()
    {
        if visited >= MAX_SCAN_ENTRIES {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let name_lower = entry.file_name().to_string_lossy().to_ascii_lowercase();

        if name_lower == engine_name {
            let backend = detect_engine_backend_from_dir(path);
            let score = rank_backend(&backend);
            let depth = entry.depth();
            let better = best_engine
                .as_ref()
                .is_none_or(|(s, d, _, _)| score > *s || (score == *s && depth < *d));
            if better {
                best_engine = Some((score, depth, path.to_path_buf(), backend));
            }
            continue;
        }

        if !name_lower.ends_with(".gguf") {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let size = meta.len();

        if name_lower.contains("sanad") && size >= min_sanad_bytes && has_gguf_magic(path) {
            let score = rank_sanad_filename(&name_lower);
            let better = best_sanad
                .as_ref()
                .is_none_or(|(s, sz, _)| score > *s || (score == *s && size > *sz));
            if better {
                best_sanad = Some((score, size, path.to_path_buf()));
            }
        } else if (name_lower.contains("embeddinggemma")
            || (name_lower.contains("embed") && name_lower.contains("gemma")))
            && size >= min_embed_bytes
            && has_gguf_magic(path)
        {
            let score = rank_embed_filename(&name_lower);
            let better = best_embed
                .as_ref()
                .is_none_or(|(s, sz, _)| score > *s || (score == *s && size > *sz));
            if better {
                best_embed = Some((score, size, path.to_path_buf()));
            }
        }
    }

    AiFolderScanResult {
        root: Some(root.to_string_lossy().into_owned()),
        engine_bin: best_engine
            .as_ref()
            .map(|(_, _, p, _)| p.to_string_lossy().into_owned()),
        engine_backend: best_engine.map(|(_, _, _, b)| b),
        sanad_model: best_sanad
            .as_ref()
            .map(|(_, _, p)| p.to_string_lossy().into_owned()),
        sanad_bytes: best_sanad.map(|(_, sz, _)| sz).unwrap_or(0),
        embed_model: best_embed
            .as_ref()
            .map(|(_, _, p)| p.to_string_lossy().into_owned()),
        embed_bytes: best_embed.map(|(_, sz, _)| sz).unwrap_or(0),
    }
}

fn apply_links_inner(
    root: &Path,
    ai: &ManagedAiState,
    incoming: AiLinkedPaths,
) -> Result<AiRuntimeStatusPayload, String> {
    let mut links = load_linked_paths(root);

    if let Some(raw) = incoming.engine_bin.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = Path::new(raw);
        validate_engine_bin(p)?;
        let canonical = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        ai.stop_all();
        links.engine_bin = Some(strip_win_extended_prefix(canonical));
    }
    if let Some(raw) = incoming.sanad_model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = Path::new(raw);
        validate_model_for_component("sanad_7b", p)?;
        let canonical = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        stop_service_slot(&ai.sanad);
        links.sanad_model = Some(strip_win_extended_prefix(canonical));
    }
    if let Some(raw) = incoming.embed_model.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = Path::new(raw);
        validate_model_for_component("embed_gemma", p)?;
        let canonical = fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        stop_service_slot(&ai.embed);
        links.embed_model = Some(strip_win_extended_prefix(canonical));
    }

    save_linked_paths(root, &links)?;
    collect_status(ai)
}

fn unlink_inner(
    root: &Path,
    ai: &ManagedAiState,
    component: &str,
) -> Result<AiRuntimeStatusPayload, String> {
    let mut links = load_linked_paths(root);
    match component.trim() {
        "engine" => {
            ai.stop_all();
            links.engine_bin = None;
        }
        "sanad_7b" => {
            stop_service_slot(&ai.sanad);
            links.sanad_model = None;
        }
        "embed_gemma" => {
            stop_service_slot(&ai.embed);
            links.embed_model = None;
        }
        "all" => {
            ai.stop_all();
            links = AiLinkedPaths::default();
        }
        other => return Err(format!("Unknown AI component to unlink: {other}")),
    }
    save_linked_paths(root, &links)?;
    collect_status(ai)
}

fn strip_win_extended_prefix(path: PathBuf) -> String {
    let s = path.to_string_lossy().into_owned();
    if cfg!(windows)
        && let Some(stripped) = s.strip_prefix(r"\\?\")
    {
        return stripped.to_owned();
    }
    s
}

pub fn pick_free_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("Failed to reserve free local port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to inspect reserved port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

pub fn parse_hardware_probe_output(raw: &str) -> HardwareInfo {
    let mut gpu_name: Option<String> = None;
    let mut vram_gb: Option<f64> = None;
    let mut ram_gb: Option<f64> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("GPU=") {
            let v = rest.trim();
            if !v.is_empty() {
                gpu_name = Some(v.to_owned());
            }
        } else if let Some(rest) = trimmed.strip_prefix("VRAM_MB=") {
            if let Ok(mb) = rest.trim().parse::<f64>()
                && mb > 0.0
            {
                vram_gb = Some((mb / 1024.0 * 10.0).round() / 10.0);
            }
        } else if let Some(rest) = trimmed.strip_prefix("RAM_GB=")
            && let Ok(gb) = rest.trim().parse::<f64>()
            && gb > 0.0
        {
            ram_gb = Some((gb * 10.0).round() / 10.0);
        }
    }

    let has_discrete_or_vulkan_gpu = gpu_name.as_deref().is_some_and(|name| {
        let lower = name.to_ascii_lowercase();
        !lower.contains("microsoft basic") && !lower.contains("remote desktop")
    });
    let recommended_backend = if has_discrete_or_vulkan_gpu && vram_gb.unwrap_or(0.0) >= 4.0 {
        "vulkan"
    } else {
        "cpu"
    }
    .to_owned();

    HardwareInfo {
        gpu_name,
        vram_gb,
        ram_gb,
        recommended_backend,
    }
}

fn probe_hardware_blocking() -> HardwareInfo {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        // Try nvidia-smi first for accurate >4GB VRAM reporting (WMI AdapterRAM caps at 4 GiB).
        let mut out_buf = String::new();
        if let Ok(smi) = Command::new("nvidia-smi")
            .args([
                "--query-gpu=name,memory.total",
                "--format=csv,noheader,nounits",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            && smi.status.success()
        {
            let text = String::from_utf8_lossy(&smi.stdout);
            if let Some(first) = text.lines().next() {
                let mut parts = first.split(',');
                if let Some(name) = parts.next() {
                    out_buf.push_str(&format!("GPU={}\n", name.trim()));
                }
                if let Some(mb) = parts.next() {
                    out_buf.push_str(&format!("VRAM_MB={}\n", mb.trim()));
                }
            }
        }

        // Query system RAM (and fallback GPU name if no NVIDIA GPU was detected).
        let ps = r#"$ram=[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1); Write-Output "RAM_GB=$ram"; $g=Get-CimInstance Win32_VideoController | Select-Object -First 1; if($g){ Write-Output "GPU_FALLBACK=$($g.Name)"; Write-Output "VRAM_FALLBACK_MB=$([math]::Round($g.AdapterRAM/1MB,0))" }"#;
        if let Ok(ps_out) = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", ps])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            && ps_out.status.success()
        {
            let text = String::from_utf8_lossy(&ps_out.stdout);
            for line in text.lines() {
                if line.starts_with("RAM_GB=") {
                    out_buf.push_str(line);
                    out_buf.push('\n');
                } else if !out_buf.contains("GPU=")
                    && let Some(g) = line.strip_prefix("GPU_FALLBACK=")
                {
                    out_buf.push_str(&format!("GPU={g}\n"));
                } else if !out_buf.contains("VRAM_MB=")
                    && let Some(v) = line.strip_prefix("VRAM_FALLBACK_MB=")
                {
                    out_buf.push_str(&format!("VRAM_MB={v}\n"));
                }
            }
        }
        parse_hardware_probe_output(&out_buf)
    }

    #[cfg(not(windows))]
    {
        HardwareInfo {
            gpu_name: None,
            vram_gb: None,
            ram_gb: None,
            recommended_backend: "cpu".to_owned(),
        }
    }
}

fn get_or_probe_hardware(state: &ManagedAiState) -> HardwareInfo {
    if let Ok(guard) = state.hardware.lock()
        && let Some(hw) = guard.as_ref()
    {
        return hw.clone();
    }
    let hw = probe_hardware_blocking();
    if let Ok(mut guard) = state.hardware.lock() {
        *guard = Some(hw.clone());
    }
    hw
}

fn collect_status(state: &ManagedAiState) -> Result<AiRuntimeStatusPayload, String> {
    let root = resolve_ai_runtime_dir()?;
    let links = load_linked_paths(&root);
    let (bin, engine_source) = resolve_engine_bin(&root, &links);
    let (sanad_path, sanad_source) = resolve_sanad_model(&root, &links);
    let (embed_path, embed_source) = resolve_embed_model(&root, &links);
    let hardware = get_or_probe_hardware(state);

    let (sanad_running, sanad_url) = {
        let mut guard = state
            .sanad
            .lock()
            .map_err(|_| "Internal lock error reading Sanad state".to_owned())?;
        let alive_port = guard
            .as_mut()
            .and_then(|proc| proc.is_alive().then_some(proc.port));
        match alive_port {
            Some(port) => (true, Some(format!("http://127.0.0.1:{port}"))),
            None => {
                *guard = None;
                (false, None)
            }
        }
    };

    let (embed_running, embed_url) = {
        let mut guard = state
            .embed
            .lock()
            .map_err(|_| "Internal lock error reading Embed state".to_owned())?;
        let alive_port = guard
            .as_mut()
            .and_then(|proc| proc.is_alive().then_some(proc.port));
        match alive_port {
            Some(port) => (true, Some(format!("http://127.0.0.1:{port}"))),
            None => {
                *guard = None;
                (false, None)
            }
        }
    };

    let engine_ready = engine_source != "missing";
    let sanad_model_ready = sanad_source != "missing";
    let embed_model_ready = embed_source != "missing";

    let llama_version = state
        .latest_llama
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|r| r.tag.clone()))
        .or_else(|| {
            fs::read_to_string(root.join("bin").join(VERSION_MARKER_FILE))
                .ok()
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "latest".to_owned());

    Ok(AiRuntimeStatusPayload {
        runtime_dir: root.to_string_lossy().into_owned(),
        llama_version,
        engine_ready,
        engine_backend: effective_engine_backend(&root, &bin, engine_source),
        engine_source: engine_source.to_owned(),
        engine_path: engine_ready.then(|| bin.to_string_lossy().into_owned()),
        sanad_model_ready,
        sanad_model_bytes: if sanad_model_ready {
            file_size_if_exists(&sanad_path)
        } else {
            0
        },
        sanad_source: sanad_source.to_owned(),
        sanad_model_path: sanad_model_ready.then(|| sanad_path.to_string_lossy().into_owned()),
        embed_model_ready,
        embed_model_bytes: if embed_model_ready {
            file_size_if_exists(&embed_path)
        } else {
            0
        },
        embed_source: embed_source.to_owned(),
        embed_model_path: embed_model_ready.then(|| embed_path.to_string_lossy().into_owned()),
        sanad_running,
        sanad_url,
        embed_running,
        embed_url,
        hardware,
    })
}

pub async fn warm_latest_llama_release(client: reqwest::Client, ai: std::sync::Arc<ManagedAiState>) {
    let _ = get_or_fetch_latest_llama(&client, &ai).await;
}

#[tauri::command]
pub async fn ai_runtime_status(
    state: State<'_, AppState>,
) -> Result<AiRuntimeStatusPayload, String> {
    let ai = state.ai_runtime.clone();
    let _ = get_or_fetch_latest_llama(&state.http_client, &ai).await;
    tauri::async_runtime::spawn_blocking(move || collect_status(&ai))
        .await
        .map_err(|e| format!("AI runtime status task failed: {e}"))?
}

fn emit_progress(
    app: &AppHandle,
    component: &str,
    stage: &str,
    bytes_downloaded: u64,
    total_bytes: Option<u64>,
) {
    let _ = app.emit(
        AI_PROGRESS_EVENT,
        AiDownloadProgressPayload {
            component: component.to_owned(),
            stage: stage.to_owned(),
            bytes_downloaded,
            total_bytes,
        },
    );
}

async fn download_resumable_file(
    app: &AppHandle,
    client: &reqwest::Client,
    cancel: &AtomicBool,
    component: &str,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
    }
    let part = dest.with_extension("part");
    let existing_bytes = file_size_if_exists(&part);

    let mut req = client.get(url);
    if existing_bytes > 0 {
        req = req.header("Range", format!("bytes={existing_bytes}-"));
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("Download request failed for {component}: {e}"))?;

    let status = resp.status();
    if !status.is_success() && status.as_u16() != 206 {
        return Err(format!("Download failed for {component}: HTTP {status}"));
    }

    let resumed = status.as_u16() == 206 && existing_bytes > 0;
    let total_bytes = resp
        .content_length()
        .map(|len| if resumed { len + existing_bytes } else { len });
    let mut downloaded = if resumed { existing_bytes } else { 0 };
    let mut last_emit = downloaded;

    let mut out = if resumed {
        OpenOptions::new()
            .append(true)
            .open(&part)
            .map_err(|e| format!("Failed to resume partial download: {e}"))?
    } else {
        File::create(&part).map_err(|e| format!("Failed to create download file: {e}"))?
    };

    emit_progress(app, component, "downloading", downloaded, total_bytes);
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if cancel.load(Ordering::SeqCst) {
            emit_progress(app, component, "cancelled", downloaded, total_bytes);
            return Err("Download cancelled".to_owned());
        }
        let chunk = chunk_res.map_err(|e| format!("Stream error for {component}: {e}"))?;
        out.write_all(&chunk)
            .map_err(|e| format!("Disk write error for {component}: {e}"))?;
        downloaded += chunk.len() as u64;
        if downloaded - last_emit >= 524_288 || total_bytes == Some(downloaded) {
            last_emit = downloaded;
            emit_progress(app, component, "downloading", downloaded, total_bytes);
        }
    }
    out.flush()
        .map_err(|e| format!("Failed to flush {component}: {e}"))?;
    drop(out);

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&part, dest)
        .map_err(|e| format!("Failed to finalize {}: {e}", dest.display()))?;
    Ok(())
}

fn extract_llama_zip_safely(
    zip_path: &Path,
    bin_dir: &Path,
    backend: &str,
    version_tag: &str,
) -> Result<(), String> {
    fs::create_dir_all(bin_dir)
        .map_err(|e| format!("Failed to create bin dir {}: {e}", bin_dir.display()))?;
    let file = File::open(zip_path).map_err(|e| format!("Failed to open llama.cpp zip: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid llama.cpp zip archive: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry {i}: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(enclosed) = entry.enclosed_name() else {
            continue;
        };
        let Some(file_name) = enclosed.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = file_name.to_ascii_lowercase();
        let keep = lower == "llama-server.exe" || lower.ends_with(".dll");
        if !keep {
            continue;
        }
        let target = bin_dir.join(file_name);
        let mut out = File::create(&target)
            .map_err(|e| format!("Failed to extract {}: {e}", target.display()))?;
        io::copy(&mut entry, &mut out)
            .map_err(|e| format!("Failed writing {}: {e}", target.display()))?;
    }

    if !bin_dir.join("llama-server.exe").is_file() {
        return Err("Extracted llama.cpp archive did not contain llama-server.exe".to_owned());
    }
    fs::write(bin_dir.join(BACKEND_MARKER_FILE), format!("{backend}\n"))
        .map_err(|e| format!("Failed to record engine backend: {e}"))?;
    let _ = fs::write(bin_dir.join(VERSION_MARKER_FILE), format!("{version_tag}\n"));
    Ok(())
}

pub fn validate_component_name(raw: &str) -> Result<&'static str, String> {
    match raw.trim() {
        "engine_vulkan" => Ok("engine_vulkan"),
        "engine_cpu" => Ok("engine_cpu"),
        "sanad_7b" => Ok("sanad_7b"),
        "embed_gemma" => Ok("embed_gemma"),
        "all" => Ok("all"),
        other => Err(format!("Unknown AI runtime component: {other}")),
    }
}

async fn download_one_component(
    app: &AppHandle,
    client: &reqwest::Client,
    ai: &ManagedAiState,
    root: &Path,
    component: &str,
) -> Result<(), String> {
    match component {
        "engine_vulkan" | "engine_cpu" => {
            if !cfg!(windows) {
                return Err("Managed llama-server downloads are currently Windows x64 only.".to_owned());
            }
            let release = get_or_fetch_latest_llama(client, ai)
                .await
                .unwrap_or_else(fallback_llama_release);
            let backend = if component == "engine_vulkan" {
                "vulkan"
            } else {
                "cpu"
            };
            let url = if backend == "vulkan" {
                release.vulkan_url.as_str()
            } else {
                release.cpu_url.as_str()
            };
            let zip_dest = root.join(format!("llama-{}-{backend}.zip", release.tag));
            ai.stop_all();
            download_resumable_file(app, client, &ai.cancel_download, component, url, &zip_dest)
                .await?;
            emit_progress(app, component, "extracting", 0, None);
            let bin_dir = root.join("bin");
            let zip_for_extract = zip_dest.clone();
            let backend_owned = backend.to_owned();
            let tag_owned = release.tag.clone();
            tauri::async_runtime::spawn_blocking(move || {
                extract_llama_zip_safely(&zip_for_extract, &bin_dir, &backend_owned, &tag_owned)
            })
            .await
            .map_err(|e| format!("Extraction task failed: {e}"))??;
            let _ = fs::remove_file(&zip_dest);
            emit_progress(app, component, "ready", 0, None);
            Ok(())
        }
        "sanad_7b" => {
            let dest = sanad_model_path(root);
            if !dest.is_file() {
                download_resumable_file(
                    app,
                    client,
                    &ai.cancel_download,
                    component,
                    SANAD_7B_DKL_URL,
                    &dest,
                )
                .await?;
            }
            emit_progress(app, component, "ready", file_size_if_exists(&dest), None);
            Ok(())
        }
        "embed_gemma" => {
            let dest = embed_model_path(root);
            if !dest.is_file() {
                download_resumable_file(
                    app,
                    client,
                    &ai.cancel_download,
                    component,
                    EMBED_GEMMA_URL,
                    &dest,
                )
                .await?;
            }
            emit_progress(app, component, "ready", file_size_if_exists(&dest), None);
            Ok(())
        }
        other => Err(format!("Unsupported AI runtime component: {other}")),
    }
}

#[tauri::command]
pub async fn ai_runtime_download(
    app: AppHandle,
    state: State<'_, AppState>,
    component: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let comp = validate_component_name(&component)?;
    let root = resolve_ai_runtime_dir()?;
    let ai = state.ai_runtime.clone();
    ai.cancel_download.store(false, Ordering::SeqCst);

    let client = reqwest::Client::builder()
        .redirect(Policy::limited(8))
        .connect_timeout(Duration::from_secs(20))
        .user_agent(format!("Nassila/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("Failed to initialize download client: {e}"))?;

    if comp == "all" {
        let links = load_linked_paths(&root);
        let (_, eng_src) = resolve_engine_bin(&root, &links);
        let (_, sanad_src) = resolve_sanad_model(&root, &links);
        let (_, embed_src) = resolve_embed_model(&root, &links);
        let hw = get_or_probe_hardware(&ai);
        let engine_comp = if hw.recommended_backend == "vulkan" {
            "engine_vulkan"
        } else {
            "engine_cpu"
        };
        if eng_src == "missing" {
            download_one_component(&app, &client, &ai, &root, engine_comp).await?;
        }
        if embed_src == "missing" {
            download_one_component(&app, &client, &ai, &root, "embed_gemma").await?;
        }
        if sanad_src == "missing" {
            download_one_component(&app, &client, &ai, &root, "sanad_7b").await?;
        }
    } else {
        download_one_component(&app, &client, &ai, &root, comp).await?;
    }

    collect_status(&ai)
}

#[tauri::command]
pub fn ai_runtime_cancel_download(state: State<'_, AppState>) -> Result<(), String> {
    state
        .ai_runtime
        .cancel_download
        .store(true, Ordering::SeqCst);
    Ok(())
}

fn spawn_llama_server(
    bin: &Path,
    args: &[String],
    port: u16,
) -> Result<ManagedProc, String> {
    let mut cmd = Command::new(bin);
    if let Some(parent) = bin.parent() {
        cmd.current_dir(parent);
    }
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to launch local AI engine {}: {e}", bin.display()))?;

    #[cfg(windows)]
    let job = {
        let j = win_job::KillOnCloseJob::new();
        if let Some(ref handle) = j {
            handle.assign(&child);
        }
        j
    };

    Ok(ManagedProc {
        child,
        port,
        #[cfg(windows)]
        _job: job,
    })
}

async fn wait_for_server_health(
    client: &reqwest::Client,
    slot: &Mutex<Option<ManagedProc>>,
    port: u16,
    label: &str,
    timeout: Duration,
) -> Result<(), String> {
    let url = format!("http://127.0.0.1:{port}/health");
    let start = Instant::now();
    while start.elapsed() < timeout {
        {
            let mut guard = slot
                .lock()
                .map_err(|_| format!("Internal lock error checking {label}"))?;
            match guard.as_mut() {
                Some(proc) => {
                    if !proc.is_alive() {
                        *guard = None;
                        return Err(format!(
                            "{label} exited while starting (check available GPU/RAM or try CPU engine)."
                        ));
                    }
                }
                None => return Err(format!("{label} was stopped while starting.")),
            }
        }

        if let Ok(resp) = client
            .get(&url)
            .timeout(Duration::from_millis(800))
            .send()
            .await
            && resp.status().is_success()
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    Err(format!(
        "Timed out waiting for {label} to become ready on 127.0.0.1:{port}."
    ))
}

async fn ensure_service_running(
    client: &reqwest::Client,
    ai: &ManagedAiState,
    service: &str,
) -> Result<String, String> {
    let root = resolve_ai_runtime_dir()?;
    let links = load_linked_paths(&root);
    let (bin, engine_source) = resolve_engine_bin(&root, &links);
    if engine_source == "missing" {
        return Err("Local AI engine is not installed or linked yet. Click Install or Locate file in Settings → Local Models.".to_owned());
    }
    let backend =
        effective_engine_backend(&root, &bin, engine_source).unwrap_or_else(|| "cpu".to_owned());

    let slot = match service {
        "sanad" => &ai.sanad,
        "embed" => &ai.embed,
        other => return Err(format!("Unknown AI service: {other}")),
    };

    // Fast path: already running.
    {
        let mut guard = slot
            .lock()
            .map_err(|_| format!("Lock error checking {service}"))?;
        if let Some(proc) = guard.as_mut() {
            if proc.is_alive() {
                return Ok(format!("http://127.0.0.1:{}", proc.port));
            }
            *guard = None;
        }
    }

    let port = pick_free_loopback_port()?;
    let (args, label, timeout) = match service {
        "embed" => {
            let (model, embed_source) = resolve_embed_model(&root, &links);
            if embed_source == "missing" {
                return Err("EmbeddingGemma model is not installed or linked yet.".to_owned());
            }
            // Dual-Process Split: EmbeddingGemma runs on CPU (~380 MB RAM, 0 MB VRAM)
            // so it never collides with Sanad 7B's ~5.6 GB VRAM footprint on 8 GB GPUs.
            let args = vec![
                "-m".to_owned(),
                model.to_string_lossy().into_owned(),
                "--host".to_owned(),
                "127.0.0.1".to_owned(),
                "--port".to_owned(),
                port.to_string(),
                "--embeddings".to_owned(),
                "--pooling".to_owned(),
                "mean".to_owned(),
                "--ctx-size".to_owned(),
                "2048".to_owned(),
                "--n-gpu-layers".to_owned(),
                "0".to_owned(),
                "--threads".to_owned(),
                "4".to_owned(),
            ];
            (args, "EmbeddingGemma server", Duration::from_secs(30))
        }
        "sanad" => {
            let (model, sanad_source) = resolve_sanad_model(&root, &links);
            if sanad_source == "missing" {
                return Err("Sanad 7B model is not installed or linked yet.".to_owned());
            }
            let gpu_layers = if backend == "vulkan" || backend == "cuda" {
                "99"
            } else {
                "0"
            };
            let args = vec![
                "-m".to_owned(),
                model.to_string_lossy().into_owned(),
                "--host".to_owned(),
                "127.0.0.1".to_owned(),
                "--port".to_owned(),
                port.to_string(),
                "--alias".to_owned(),
                "nassila-sanad-7b".to_owned(),
                "--ctx-size".to_owned(),
                "8192".to_owned(),
                "--n-gpu-layers".to_owned(),
                gpu_layers.to_owned(),
                "--flash-attn".to_owned(),
                "auto".to_owned(),
            ];
            (args, "Sanad 7B server", Duration::from_secs(60))
        }
        _ => unreachable!(),
    };

    let proc = spawn_llama_server(&bin, &args, port)?;
    {
        let mut guard = slot
            .lock()
            .map_err(|_| format!("Lock error storing {service}"))?;
        *guard = Some(proc);
    }

    if let Err(e) = wait_for_server_health(client, slot, port, label, timeout).await {
        if let Ok(mut guard) = slot.lock()
            && let Some(mut p) = guard.take()
        {
            p.kill_and_wait();
        }
        return Err(e);
    }

    Ok(format!("http://127.0.0.1:{port}"))
}

#[tauri::command]
pub async fn ai_runtime_start(
    state: State<'_, AppState>,
    service: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let ai = state.ai_runtime.clone();
    match service.trim() {
        "sanad" => {
            ensure_service_running(&state.http_client, &ai, "sanad").await?;
        }
        "embed" => {
            ensure_service_running(&state.http_client, &ai, "embed").await?;
        }
        "all" => {
            let root = resolve_ai_runtime_dir()?;
            let links = load_linked_paths(&root);
            if resolve_embed_model(&root, &links).1 != "missing" {
                ensure_service_running(&state.http_client, &ai, "embed").await?;
            }
            if resolve_sanad_model(&root, &links).1 != "missing" {
                ensure_service_running(&state.http_client, &ai, "sanad").await?;
            }
        }
        other => return Err(format!("Unknown AI service: {other}")),
    }
    collect_status(&ai)
}

#[tauri::command]
pub async fn ai_runtime_ensure_started(
    state: State<'_, AppState>,
    need_sanad: bool,
    need_embed: bool,
) -> Result<AiEnsureStartedResult, String> {
    let ai = state.ai_runtime.clone();
    let root = resolve_ai_runtime_dir()?;
    let links = load_linked_paths(&root);
    let engine_ready = resolve_engine_bin(&root, &links).1 != "missing";
    let mut embed_url = None;
    let mut sanad_url = None;

    if need_embed && engine_ready && resolve_embed_model(&root, &links).1 != "missing" {
        embed_url = Some(ensure_service_running(&state.http_client, &ai, "embed").await?);
    }
    if need_sanad && engine_ready && resolve_sanad_model(&root, &links).1 != "missing" {
        sanad_url = Some(ensure_service_running(&state.http_client, &ai, "sanad").await?);
    }

    Ok(AiEnsureStartedResult {
        sanad_url,
        embed_url,
    })
}

#[tauri::command]
pub async fn ai_runtime_stop(
    state: State<'_, AppState>,
    service: Option<String>,
) -> Result<AiRuntimeStatusPayload, String> {
    let ai = state.ai_runtime.clone();
    match service.as_deref().unwrap_or("all") {
        "sanad" => {
            if let Ok(mut g) = ai.sanad.lock()
                && let Some(mut p) = g.take()
            {
                p.kill_and_wait();
            }
        }
        "embed" => {
            if let Ok(mut g) = ai.embed.lock()
                && let Some(mut p) = g.take()
            {
                p.kill_and_wait();
            }
        }
        _ => ai.stop_all(),
    }
    collect_status(&ai)
}

#[tauri::command]
pub async fn ai_runtime_pick_and_link(
    app: AppHandle,
    state: State<'_, AppState>,
    component: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let comp = match component.trim() {
        "engine" => "engine",
        "sanad_7b" => "sanad_7b",
        "embed_gemma" => "embed_gemma",
        other => return Err(format!("Unknown AI component to link: {other}")),
    };
    let ai = state.ai_runtime.clone();
    let (filter_name, exts, title): (&str, Vec<&str>, &str) = if comp == "engine" {
        let ext = if cfg!(windows) { "exe" } else { "" };
        (
            "llama-server executable",
            if ext.is_empty() { vec!["*"] } else { vec![ext] },
            "Locate llama-server executable",
        )
    } else {
        (
            "GGUF model",
            vec!["gguf"],
            if comp == "sanad_7b" {
                "Locate Sanad 7B GGUF model"
            } else {
                "Locate EmbeddingGemma GGUF model"
            },
        )
    };

    let (tx, rx) = oneshot::channel();
    let mut dialog = app.dialog().file().set_title(title);
    if !exts.contains(&"*") {
        dialog = dialog.add_filter(filter_name, &exts);
    }
    dialog.pick_file(move |selected| {
        let _ = tx.send(selected.and_then(file_path_to_string));
    });

    let Some(selected_path) = rx
        .await
        .map_err(|_| "File dialog cancelled unexpectedly".to_owned())?
    else {
        return collect_status(&ai);
    };

    let root = resolve_ai_runtime_dir()?;
    let incoming = match comp {
        "engine" => AiLinkedPaths {
            engine_bin: Some(selected_path),
            ..Default::default()
        },
        "sanad_7b" => AiLinkedPaths {
            sanad_model: Some(selected_path),
            ..Default::default()
        },
        _ => AiLinkedPaths {
            embed_model: Some(selected_path),
            ..Default::default()
        },
    };
    tauri::async_runtime::spawn_blocking(move || apply_links_inner(&root, &ai, incoming))
        .await
        .map_err(|e| format!("Link task failed: {e}"))?
}

#[tauri::command]
pub async fn ai_runtime_scan_folder(app: AppHandle) -> Result<AiFolderScanResult, String> {
    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .set_title("Scan folder for existing local AI files")
        .pick_folder(move |selected| {
            let _ = tx.send(selected.and_then(file_path_to_string));
        });

    let Some(folder) = rx
        .await
        .map_err(|_| "Folder dialog cancelled unexpectedly".to_owned())?
    else {
        return Ok(AiFolderScanResult {
            root: None,
            engine_bin: None,
            engine_backend: None,
            sanad_model: None,
            sanad_bytes: 0,
            embed_model: None,
            embed_bytes: 0,
        });
    };

    tauri::async_runtime::spawn_blocking(move || {
        scan_ai_folder_with_mins(Path::new(&folder), MIN_SANAD_GGUF_BYTES, MIN_EMBED_GGUF_BYTES)
    })
    .await
    .map_err(|e| format!("Folder scan task failed: {e}"))
}

#[tauri::command]
pub async fn ai_runtime_apply_links(
    state: State<'_, AppState>,
    links: AiLinkedPaths,
) -> Result<AiRuntimeStatusPayload, String> {
    let root = resolve_ai_runtime_dir()?;
    let ai = state.ai_runtime.clone();
    tauri::async_runtime::spawn_blocking(move || apply_links_inner(&root, &ai, links))
        .await
        .map_err(|e| format!("Apply links task failed: {e}"))?
}

#[tauri::command]
pub async fn ai_runtime_unlink(
    state: State<'_, AppState>,
    component: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let root = resolve_ai_runtime_dir()?;
    let ai = state.ai_runtime.clone();
    unlink_inner(&root, &ai, &component)
}

#[tauri::command]
pub async fn ai_runtime_remove(
    state: State<'_, AppState>,
    component: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let root = resolve_ai_runtime_dir()?;
    let links = load_linked_paths(&root);
    let ai = state.ai_runtime.clone();
    match component.trim() {
        "sanad_7b" => {
            if resolve_sanad_model(&root, &links).1 == "linked" {
                return unlink_inner(&root, &ai, "sanad_7b");
            }
            stop_service_slot(&ai.sanad);
            let p = sanad_model_path(&root);
            if p.is_file() {
                let _ = fs::remove_file(&p);
            }
            let _ = fs::remove_file(p.with_extension("part"));
        }
        "embed_gemma" => {
            if resolve_embed_model(&root, &links).1 == "linked" {
                return unlink_inner(&root, &ai, "embed_gemma");
            }
            stop_service_slot(&ai.embed);
            let p = embed_model_path(&root);
            if p.is_file() {
                let _ = fs::remove_file(&p);
            }
            let _ = fs::remove_file(p.with_extension("part"));
        }
        "engine" => {
            if resolve_engine_bin(&root, &links).1 == "linked" {
                return unlink_inner(&root, &ai, "engine");
            }
            ai.stop_all();
            let bin_dir = root.join("bin");
            if bin_dir.is_dir() {
                let _ = fs::remove_dir_all(&bin_dir);
            }
        }
        "all" => {
            ai.stop_all();
            if root.is_dir() {
                let _ = fs::remove_dir_all(&root);
                let _ = fs::create_dir_all(&root);
            }
        }
        other => return Err(format!("Unknown AI component to remove: {other}")),
    }
    collect_status(&ai)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_free_loopback_port_returns_nonzero_ephemeral_port() {
        let port = pick_free_loopback_port().expect("free port");
        assert!(port >= 1024);
    }

    #[test]
    fn hardware_probe_parser_recommends_vulkan_on_8gb_gpu_and_cpu_otherwise() {
        let rtx = parse_hardware_probe_output("GPU=NVIDIA GeForce RTX 4060 Laptop GPU\nVRAM_MB=8188\nRAM_GB=16.0\n");
        assert_eq!(rtx.gpu_name.as_deref(), Some("NVIDIA GeForce RTX 4060 Laptop GPU"));
        assert_eq!(rtx.vram_gb, Some(8.0));
        assert_eq!(rtx.ram_gb, Some(16.0));
        assert_eq!(rtx.recommended_backend, "vulkan");

        let basic = parse_hardware_probe_output("GPU=Microsoft Basic Display Adapter\nVRAM_MB=0\nRAM_GB=8.0\n");
        assert_eq!(basic.recommended_backend, "cpu");
    }

    #[test]
    fn validate_component_name_accepts_known_and_rejects_unknown() {
        assert_eq!(validate_component_name("engine_vulkan").unwrap(), "engine_vulkan");
        assert_eq!(validate_component_name("sanad_7b").unwrap(), "sanad_7b");
        assert_eq!(validate_component_name("embed_gemma").unwrap(), "embed_gemma");
        assert_eq!(validate_component_name("all").unwrap(), "all");
        assert!(validate_component_name("bogus").is_err());
    }

    #[test]
    fn gguf_validation_checks_extension_magic_and_size() {
        let dir = tempfile::tempdir().expect("tempdir");
        let fake = dir.path().join("bad.gguf");
        fs::write(&fake, b"NOPE1234567890").expect("write");
        assert!(validate_gguf_model_with_min(&fake, 4, "Test").is_err());

        let wrong_ext = dir.path().join("model.bin");
        fs::write(&wrong_ext, b"GGUF\x03\x00\x00\x00").expect("write");
        assert!(validate_gguf_model_with_min(&wrong_ext, 4, "Test").is_err());

        let valid = dir.path().join("nassila-sanad-7b-q8_0.gguf");
        fs::write(&valid, b"GGUF\x03\x00\x00\x00paddingbytes").expect("write");
        assert!(validate_gguf_model_with_min(&valid, 8, "Sanad").is_ok());
        assert!(validate_gguf_model_with_min(&valid, 1024, "Sanad").is_err());
    }

    #[test]
    fn backend_detection_prefers_cuda_then_vulkan_then_cpu() {
        let dir = tempfile::tempdir().expect("tempdir");
        let exe = dir.path().join(expected_engine_filename());
        fs::write(&exe, b"bin").expect("write");
        assert_eq!(detect_engine_backend_from_dir(&exe), "cpu");

        let vulkan_dll = if cfg!(windows) {
            "ggml-vulkan.dll"
        } else {
            "libggml-vulkan.so"
        };
        fs::write(dir.path().join(vulkan_dll), b"dll").expect("write");
        assert_eq!(detect_engine_backend_from_dir(&exe), "vulkan");

        let cuda_dll = if cfg!(windows) {
            "ggml-cuda.dll"
        } else {
            "libggml-cuda.so"
        };
        fs::write(dir.path().join(cuda_dll), b"dll").expect("write");
        assert_eq!(detect_engine_backend_from_dir(&exe), "cuda");
    }

    #[test]
    fn folder_scan_prioritizes_cuda_dkl_and_q8_embed() {
        let dir = tempfile::tempdir().expect("tempdir");
        let cpu_dir = dir.path().join("cpu");
        let cuda_dir = dir.path().join("cuda");
        let models_dir = dir.path().join("models");
        fs::create_dir_all(&cpu_dir).unwrap();
        fs::create_dir_all(&cuda_dir).unwrap();
        fs::create_dir_all(&models_dir).unwrap();

        fs::write(cpu_dir.join(expected_engine_filename()), b"cpu").unwrap();
        fs::write(cuda_dir.join(expected_engine_filename()), b"cuda").unwrap();
        fs::write(
            cuda_dir.join(if cfg!(windows) { "ggml-cuda.dll" } else { "libggml-cuda.so" }),
            b"dll",
        )
        .unwrap();

        let sanad_q6 = models_dir.join("nassila-sanad-7b-q6_k.gguf");
        let sanad_dkl = models_dir.join("nassila-sanad-7b-dkl-5.6g.gguf");
        let embed_q4 = models_dir.join("embeddinggemma-300M-Q4_K_M.gguf");
        let embed_q8 = models_dir.join("embeddinggemma-300M-Q8_0.gguf");
        fs::write(&sanad_q6, b"GGUF0123456789abcdef").unwrap();
        fs::write(&sanad_dkl, b"GGUF01234567").unwrap();
        fs::write(&embed_q4, b"GGUF0123456789abcdef").unwrap();
        fs::write(&embed_q8, b"GGUF01234567").unwrap();

        let res = scan_ai_folder_with_mins(dir.path(), 8, 8);
        assert_eq!(res.engine_backend.as_deref(), Some("cuda"));
        assert!(res.engine_bin.unwrap().contains("cuda"));
        assert!(res.sanad_model.unwrap().ends_with("nassila-sanad-7b-dkl-5.6g.gguf"));
        assert!(res.embed_model.unwrap().ends_with("embeddinggemma-300M-Q8_0.gguf"));
    }

    #[test]
    fn linked_paths_save_and_clear_without_deleting_user_file() {
        let root = tempfile::tempdir().expect("root");
        let user_dir = tempfile::tempdir().expect("user_dir");
        let model = user_dir.path().join("nassila-sanad-7b-q8_0.gguf");
        fs::write(&model, b"GGUF\x03\x00\x00\x00data").unwrap();
        let links = AiLinkedPaths {
            engine_bin: None,
            sanad_model: Some(model.to_string_lossy().into_owned()),
            embed_model: None,
        };
        save_linked_paths(root.path(), &links).unwrap();
        let loaded = load_linked_paths(root.path());
        assert_eq!(loaded.sanad_model.as_deref(), links.sanad_model.as_deref());
        save_linked_paths(root.path(), &AiLinkedPaths::default()).unwrap();
        assert!(load_linked_paths(root.path()).sanad_model.is_none());
        assert!(model.is_file(), "unlinking must never delete the user's file");
    }

    #[test]
    fn parse_llama_release_json_extracts_tag_and_win_assets() {
        let payload = serde_json::json!({
            "tag_name": "b14001",
            "assets": [
                {
                    "name": "llama-b14001-bin-win-vulkan-x64.zip",
                    "browser_download_url": "https://github.com/ggml-org/llama.cpp/releases/download/b14001/llama-b14001-bin-win-vulkan-x64.zip"
                },
                {
                    "name": "llama-b14001-bin-win-cpu-x64.zip",
                    "browser_download_url": "https://github.com/ggml-org/llama.cpp/releases/download/b14001/llama-b14001-bin-win-cpu-x64.zip"
                }
            ]
        });
        let parsed = parse_llama_release_json(&payload).expect("valid release");
        assert_eq!(parsed.tag, "b14001");
        assert!(parsed.vulkan_url.ends_with("win-vulkan-x64.zip"));
        assert!(parsed.cpu_url.ends_with("win-cpu-x64.zip"));
    }
}
