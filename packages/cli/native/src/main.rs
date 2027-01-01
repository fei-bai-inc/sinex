#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
#[cfg(not(target_os = "android"))]
fn main() {
    let mut args = std::env::args().skip(1);
    let exe = std::env::current_exe().unwrap();
    let default = exe.with_file_name("app.js");
    let path = if default.is_file() {
        default
    } else {
        exe.parent().unwrap().join("../Resources/app.js")
    };
    let command = args.next();
    #[cfg(not(target_os = "ios"))]
    if command.as_deref() == Some("--probe-trace") {
        let path = args.next().expect("script path");
        return sinex::probe_trace(path.as_ref());
    }
    if command.as_deref() == Some("--probe-until") {
        let path = args.next().expect("script path");
        let label = args.next().expect("expected label");
        let count = args
            .next()
            .and_then(|n| n.parse().ok())
            .unwrap_or(1usize)
            .max(1);
        sinex::probe_until(path.as_ref(), &label, count);
    } else if matches!(command.as_deref(), Some("--probe" | "--probe-window")) {
        let path = args.next().expect("script path");
        let target = args.next();
        let count = args
            .next()
            .and_then(|n| n.parse().ok())
            .unwrap_or(1000usize)
            .max(1);
        sinex::probe(
            path.as_ref(),
            target.as_deref(),
            count,
            command.as_deref() == Some("--probe-window"),
        );
    } else {
        sinex::launch(&path)
    }
}
#[cfg(target_os = "android")]
fn main() {}
