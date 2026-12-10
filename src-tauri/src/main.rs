// main.rs — Vision VPN desktop binary entry point.
// Thin wrapper that delegates to the library's run() function.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    vision_lib::run()
}
