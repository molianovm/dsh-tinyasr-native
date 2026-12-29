//! wav-convert: конвертер аудиофикстур в формат адаптера — WAV 16 kHz, mono, 16-bit PCM.
//!
//! ffmpeg в окружении нет, поэтому конвертер свой (решение зафиксировано в README):
//! принимает WAV с PCM16 или float32, любое число каналов и частоту дискретизации;
//! даунмикс до моно (усреднение каналов), линейная ресемплиция до 16 kHz,
//! запись PCM16 LE. Используется скриптом подготовки фикстур test/fixtures.
//!
//! Разбор WAV-чанков общий с адаптером (tinyasr_adapter::wav::parse — lib-target
//! крейта, finding S7 фикс-ревью): здесь парсер используется без ограничений
//! формата (PCM16/float32, любое число каналов и частот).
//!
//! Запуск: wav-convert <input.wav> <output.wav>

use tinyasr_adapter::wav;
use std::path::Path;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() != 2 {
        eprintln!("usage: wav-convert <input.wav> <output.wav>");
        std::process::exit(2);
    }
    match convert(Path::new(&args[0]), Path::new(&args[1])) {
        Ok(()) => {}
        Err(e) => {
            eprintln!("wav-convert: {e}");
            std::process::exit(1);
        }
    }
}

const TARGET_RATE: u32 = 16_000;

fn convert(input: &Path, output: &Path) -> Result<(), String> {
    let bytes = std::fs::read(input).map_err(|e| format!("не удалось прочитать {}: {e}", input.display()))?;
    let parsed = wav::parse(&bytes)?;
    if parsed.channels == 0 {
        return Err("каналов: 0".into());
    }
    let samples: Vec<f32> = match (parsed.format, parsed.bits) {
        (1, 16) => wav::pcm16_to_f32(&parsed.data),
        (3, 32) => parsed.data
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect(),
        (f, b) => return Err(format!(
            "поддерживаются только PCM16 (format=1, bits=16) и float32 (format=3, bits=32), \
             получено format={f}, bits={b}")),
    };

    // Даунмикс до моно.
    let mono: Vec<f32> = match parsed.channels {
        1 => samples.clone(),
        n => samples
            .chunks(n as usize)
            .map(|frame| frame.iter().sum::<f32>() / n as f32)
            .collect(),
    };

    // Линейная ресемплиция до 16 kHz (фикстуры FLEURS уже 16 kHz — преобразование только формата).
    let resampled = if parsed.sample_rate == TARGET_RATE {
        mono
    } else {
        resample_linear(&mono, parsed.sample_rate, TARGET_RATE)
    };

    // float32 [-1, 1] -> int16 (clamp).
    let pcm16: Vec<i16> = resampled
        .iter()
        .map(|s| (s.clamp(-1.0, 1.0) * 32767.0).round() as i16)
        .collect();

    write_wav16(output, &pcm16)?;
    println!(
        "wav-convert: {} -> {} (16 kHz mono PCM16, {:.2} c)",
        input.display(),
        output.display(),
        pcm16.len() as f64 / TARGET_RATE as f64
    );
    Ok(())
}

fn resample_linear(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if input.is_empty() || from == to {
        return input.to_vec();
    }
    let n = (input.len() as f64 * to as f64 / from as f64).round() as usize;
    (0..n)
        .map(|i| {
            let src = i as f64 * from as f64 / to as f64;
            let i0 = src.floor() as usize;
            let i1 = (i0 + 1).min(input.len() - 1);
            let frac = (src - i0 as f64) as f32;
            input[i0.min(input.len() - 1)] * (1.0 - frac) + input[i1] * frac
        })
        .collect()
}

fn write_wav16(path: &Path, pcm: &[i16]) -> Result<(), String> {
    let mut out: Vec<u8> = Vec::with_capacity(44 + pcm.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((36 + pcm.len() * 2) as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&TARGET_RATE.to_le_bytes());
    out.extend_from_slice(&(TARGET_RATE * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&((pcm.len() * 2) as u32).to_le_bytes());
    for s in pcm {
        out.extend_from_slice(&s.to_le_bytes());
    }
    std::fs::write(path, out).map_err(|e| format!("не удалось записать {}: {e}", path.display()))
}
