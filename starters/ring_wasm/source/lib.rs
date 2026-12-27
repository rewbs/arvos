//! The mathematics of the ring in Rust. Built with:
//!   rustc --target wasm32-unknown-unknown -C opt-level=3 -C panic=abort --crate-type cdylib -o ../ring.bin lib.rs
#![no_std]

const POINTS: usize = 48 * 220;
const MOST_KICKS: usize = 2048;
static mut KICKS: [f32; MOST_KICKS * 2] = [0.0; MOST_KICKS * 2];
static mut PLACES: [f32; POINTS * 4] = [0.0; POINTS * 4];

#[panic_handler]
fn stop(_: &core::panic::PanicInfo) -> ! { loop {} }

#[no_mangle] pub extern "C" fn kicks() -> *mut f32 { &raw mut KICKS as *mut f32 }
#[no_mangle] pub extern "C" fn places() -> *const f32 { &raw const PLACES as *const f32 }
#[no_mangle] pub extern "C" fn points() -> u32 { POINTS as u32 }

/// Good enough for a picture: a parabola through each half wave, corrected once.
fn sin(x: f32) -> f32 {
    let turns = x * 0.159_154_94;
    let t = turns - (turns + if turns >= 0.0 { 0.5 } else { -0.5 }) as i32 as f32;
    let y = 8.0 * t - 16.0 * t * if t < 0.0 { -t } else { t };
    0.225 * (y * if y < 0.0 { -y } else { y } - y) + y
}
fn cos(x: f32) -> f32 { sin(x + 1.570_796_4) }
fn fade(age: f32, slow: f32) -> f32 { let u = 1.0 + age / slow * 0.25; 1.0 / (u * u * u * u) }

/// Places every grain for the second `now`. Each kick sends a wave from the middle of the ring outwards.
#[no_mangle]
pub extern "C" fn place(now: f32, count: u32, push: f32, bass: f32) {
    let kicks = unsafe { &*(&raw const KICKS) };
    let places = unsafe { &mut *(&raw mut PLACES) };
    let count = (count as usize).min(MOST_KICKS);
    for i in 0..POINTS {
        let (arm, along) = ((i % 48) as f32, (i / 48) as f32 / 220.0);
        let own = 0.5 + 0.5 * sin(arm * 2.399 + now * 0.6);
        let mut lift = 0.0;
        for k in 0..count {
            let age = now - kicks[k * 2] - along * 0.22;
            if age > -0.15 && age < 1.5 {
                lift += kicks[k * 2 + 1] * if age < 0.0 { -0.4 * (1.0 + age / 0.15) } else { fade(age, 0.4) };
            }
        }
        // Many kicks at once push hardly further than one, so a fast roll doesn't make the ring flicker.
        if lift > 0.0 { lift = 1.4 * lift / (1.4 + lift); }
        lift *= push;
        let far = 0.24 + along * (0.3 + 0.12 * own + 0.25 * lift) + 0.08 * lift;
        let angle = arm * 0.130_899_7 + now * 0.11 + along * (0.5 + bass) + 0.02 * sin(i as f32 * 12.9);
        places[i * 4] = cos(angle) * far;
        places[i * 4 + 1] = sin(angle) * far;
        places[i * 4 + 2] = lift * (1.0 - along) + 0.05 * sin(i as f32 * 78.2);
        places[i * 4 + 3] = along;
    }
}
