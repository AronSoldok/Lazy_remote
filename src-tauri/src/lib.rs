mod pairing_store;
mod tv;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().manage(tv::TvState::default());
    #[cfg(any(target_os = "android", windows))]
    let builder = builder.on_window_event(tv::window_activity);
    builder
        .invoke_handler(tauri::generate_handler![
            tv::tv_discover,
            tv::tv_connect,
            tv::tv_finish_pairing,
            tv::tv_restore,
            tv::tv_status,
            tv::tv_suspend,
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
