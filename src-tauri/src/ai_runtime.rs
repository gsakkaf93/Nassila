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
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::state::{AppState, ensure_subdir};

pub const AI_PROGRESS_EVENT: &str = "ai:download-progress";

const LLAMA_CPP_TAG: &str = "b13723";
const LLAMA_WIN_VULKAN_URL: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13723/llama-b13723-bin-win-vulkan-x64.zip";
const LLAMA_WIN_CPU_URL: &str = "https://github.com/ggml-org/llama.cpp/releases/download/b13723/llama-b13723-bin-win-cpu-x64.zip";
const SANAD_7B_DKL_FILENAME: &str = "nassila-sanad-7b-dkl-5.6g.gguf";
const SANAD_7B_DKL_URL: &str = "https://huggingface.co/QinEmPeRoR93/nassila-sanad-7b/resolve/main/nassila-sanad-7b-dkl-5.6g.gguf";
const EMBED_GEMMA_FILENAME: &str = "embeddinggemma-300M-Q8_0.gguf";
const EMBED_GEMMA_URL: &str = "https://huggingface.co/ggml-org/embeddinggemma-300M-GGUF/resolve/main/embeddinggemma-300M-Q8_0.gguf";
const BACKEND_MARKER_FILE: &str = "backend.txt";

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
    pub sanad_model_ready: bool,
    pub sanad_model_bytes: u64,
    pub embed_model_ready: bool,
    pub embed_model_bytes: u64,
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
    cancel_download: AtomicBool,
}

impl ManagedAiState {
    pub fn new() -> Self {
        Self {
            sanad: Mutex::new(None),
            embed: Mutex::new(None),
            hardware: Mutex::new(None),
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
    let bin = engine_bin_path(&root);
    let sanad_path = sanad_model_path(&root);
    let embed_path = embed_model_path(&root);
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

    Ok(AiRuntimeStatusPayload {
        runtime_dir: root.to_string_lossy().into_owned(),
        llama_version: LLAMA_CPP_TAG.to_owned(),
        engine_ready: bin.is_file(),
        engine_backend: if bin.is_file() {
            read_engine_backend(&root)
        } else {
            None
        },
        sanad_model_ready: sanad_path.is_file(),
        sanad_model_bytes: file_size_if_exists(&sanad_path),
        embed_model_ready: embed_path.is_file(),
        embed_model_bytes: file_size_if_exists(&embed_path),
        sanad_running,
        sanad_url,
        embed_running,
        embed_url,
        hardware,
    })
}

#[tauri::command]
pub async fn ai_runtime_status(
    state: State<'_, AppState>,
) -> Result<AiRuntimeStatusPayload, String> {
    let ai = state.ai_runtime.clone();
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

fn extract_llama_zip_safely(zip_path: &Path, bin_dir: &Path, backend: &str) -> Result<(), String> {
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
            let backend = if component == "engine_vulkan" {
                "vulkan"
            } else {
                "cpu"
            };
            let url = if backend == "vulkan" {
                LLAMA_WIN_VULKAN_URL
            } else {
                LLAMA_WIN_CPU_URL
            };
            let zip_dest = root.join(format!("llama-{LLAMA_CPP_TAG}-{backend}.zip"));
            ai.stop_all();
            download_resumable_file(app, client, &ai.cancel_download, component, url, &zip_dest)
                .await?;
            emit_progress(app, component, "extracting", 0, None);
            let bin_dir = root.join("bin");
            let zip_for_extract = zip_dest.clone();
            let backend_owned = backend.to_owned();
            tauri::async_runtime::spawn_blocking(move || {
                extract_llama_zip_safely(&zip_for_extract, &bin_dir, &backend_owned)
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
        let hw = get_or_probe_hardware(&ai);
        let engine_comp = if hw.recommended_backend == "vulkan" {
            "engine_vulkan"
        } else {
            "engine_cpu"
        };
        if !engine_bin_path(&root).is_file() {
            download_one_component(&app, &client, &ai, &root, engine_comp).await?;
        }
        download_one_component(&app, &client, &ai, &root, "embed_gemma").await?;
        download_one_component(&app, &client, &ai, &root, "sanad_7b").await?;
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
    let bin = engine_bin_path(&root);
    if !bin.is_file() {
        return Err("Local AI engine is not installed yet. Click Install in Settings → Local Models.".to_owned());
    }
    let backend = read_engine_backend(&root).unwrap_or_else(|| "cpu".to_owned());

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
            let model = embed_model_path(&root);
            if !model.is_file() {
                return Err("EmbeddingGemma model is not installed yet.".to_owned());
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
            let model = sanad_model_path(&root);
            if !model.is_file() {
                return Err("Sanad 7B model is not installed yet.".to_owned());
            }
            let gpu_layers = if backend == "vulkan" { "99" } else { "0" };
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
            if embed_model_path(&root).is_file() {
                ensure_service_running(&state.http_client, &ai, "embed").await?;
            }
            if sanad_model_path(&root).is_file() {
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
    let mut embed_url = None;
    let mut sanad_url = None;

    if need_embed && engine_bin_path(&root).is_file() && embed_model_path(&root).is_file() {
        embed_url = Some(ensure_service_running(&state.http_client, &ai, "embed").await?);
    }
    if need_sanad && engine_bin_path(&root).is_file() && sanad_model_path(&root).is_file() {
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
pub async fn ai_runtime_remove(
    state: State<'_, AppState>,
    component: String,
) -> Result<AiRuntimeStatusPayload, String> {
    let root = resolve_ai_runtime_dir()?;
    let ai = state.ai_runtime.clone();
    match component.trim() {
        "sanad_7b" => {
            if let Ok(mut g) = ai.sanad.lock()
                && let Some(mut p) = g.take()
            {
                p.kill_and_wait();
            }
            let p = sanad_model_path(&root);
            if p.is_file() {
                let _ = fs::remove_file(&p);
            }
            let _ = fs::remove_file(p.with_extension("part"));
        }
        "embed_gemma" => {
            if let Ok(mut g) = ai.embed.lock()
                && let Some(mut p) = g.take()
            {
                p.kill_and_wait();
            }
            let p = embed_model_path(&root);
            if p.is_file() {
                let _ = fs::remove_file(&p);
            }
            let _ = fs::remove_file(p.with_extension("part"));
        }
        "engine" => {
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
}
