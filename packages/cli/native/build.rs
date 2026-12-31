use std::env;
use std::path::Path;
fn main() {
    println!("cargo:rerun-if-env-changed=SINEX_FONTS");
    if env::var_os("SINEX_FONTS").is_none() {
        let path = Path::new("../../../node_modules/@expo-google-fonts/manrope")
            .canonicalize()
            .expect("npm ci or set SINEX_FONTS");
        println!("cargo:rustc-env=SINEX_FONTS={}", path.display());
    }
}
