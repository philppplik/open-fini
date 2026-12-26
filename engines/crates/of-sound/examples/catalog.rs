//! Prints the list of effects, drums and controls (scripts/build-engines.mjs writes it to the app).
fn main() {
    print!("{}", of_sound::catalog::json());
}
