// The prototype exposes no network, filesystem or shell commands to the frontend.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Unable to start Lazy Remote");
}
