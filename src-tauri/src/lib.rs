mod tv;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(tv::TvState::default())
        .invoke_handler(tauri::generate_handler![
            tv::tv_discover,
            tv::tv_connect,
            tv::tv_finish_pairing,
            tv::tv_status,
            tv::tv_disconnect,
            tv::tv_send,
            tv::tv_tune_channel,
            tv::tv_set_volume,
            tv::tv_apps,
            tv::tv_launch_app,
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Lazy Remote");
}
