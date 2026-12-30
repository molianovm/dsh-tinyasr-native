//! Нативный адаптер локального движка распознавания tinyasr (тикет #3, dsh-tinyasr-native).
//!
//! Два режима:
//! - `transcribe` — разовый вызов: WAV-файл -> текст (JSON в stdout);
//! - `serve` — резидентный режим: модель грузится один раз, диктовки идут JSON-lines
//!   (запрос в stdin, ответ в stdout).
//!
//! Clean-room: код не скопирован из GPL-плагинов dsh-tinyasr; используется публичный Rust API
//! tinyasr (Apache-2.0) из закреплённой ревизии. Атрибуция — README.md и NOTICE.

use std::path::{Path, PathBuf};
use std::time::Instant;
// Общий WAV-модуль крейта (lib-target tinyasr_adapter, finding S7 фикс-ревью).
use tinyasr_adapter::wav;

/// Структура результата диктовки (контракт для плагина и тестов).
struct ResultJson {
    text: String,
    audio_seconds: f64,
    inference_seconds: f64,
    language: String,
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = run(&args);
    std::process::exit(code);
}

fn run(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("transcribe") => transcribe_cmd(&args[1..]),
        Some("serve") => serve_cmd(&args[1..]),
        Some(other) => fail(&format!("неизвестная команда: {other}; ожидается transcribe или serve")),
        None => fail("не указана команда; ожидается transcribe или serve"),
    }
}

fn fail(msg: &str) -> i32 {
    println!("{}", serde_json::json!({ "error": msg }));
    1
}

/// Общие настройки запуска (единые для обоих режимов).
#[derive(Clone)]
struct Settings {
    model: PathBuf,
    vad: PathBuf,
    lang: String,
    lid: Option<PathBuf>,
    beam: usize,
    threads: usize,
    /// Коды языков-кандидатов для определения tinylid (`--candidates`, провайдер
    /// передаёт полный список из 75 кодов каталога; P1 фикс-ревью). Пустой список —
    /// определение среди языков загруженной модели (ручной запуск без --candidates).
    candidates: Vec<String>,
}

fn parse_settings(args: &[String], need_audio: bool) -> Result<(Settings, Option<PathBuf>), String> {
    let mut model: Option<PathBuf> = None;
    let mut vad: Option<PathBuf> = None;
    let mut lang: Option<String> = None;
    let mut lid: Option<PathBuf> = None;
    let mut beam: Option<usize> = None;
    let mut threads: Option<usize> = None;
    let mut candidates: Vec<String> = Vec::new();
    let mut _audio: Option<PathBuf> = None;

    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        let mut value = |name: &str| -> Result<String, String> {
            i += 1;
            args.get(i).cloned().ok_or_else(|| format!("{name}: пропущено значение"))
        };
        match a {
            "--model" => model = Some(PathBuf::from(value("--model")?)),
            "--vad" => vad = Some(PathBuf::from(value("--vad")?)),
            "--lang" => lang = Some(value("--lang")?.to_lowercase()),
            "--lid" => lid = Some(PathBuf::from(value("--lid")?)),
            "--beam" => beam = Some(value("--beam")?.parse().map_err(|_| "--beam: ожидалось число")?),
            "--threads" => threads = Some(value("--threads")?.parse().map_err(|_| "--threads: ожидалось число")?),
            "--candidates" => candidates = value("--candidates")?
                .split(',')
                .map(|c| c.trim().to_lowercase())
                .filter(|c| !c.is_empty())
                .collect(),
            "--audio" if need_audio => _audio = Some(PathBuf::from(value("--audio")?)),
            other => return Err(format!("неизвестный аргумент: {other}")),
        }
        i += 1;
    }

    let lang = lang.ok_or_else(|| "--lang обязателен: код языка или auto".to_string())?;
    if lang != "auto" && lang.is_empty() {
        return Err("--lang: пустое значение".into());
    }
    if lang == "auto" && lid.is_none() {
        return Err("--lang auto требует --lid (файл tinylid.bin)".into());
    }
    Ok((Settings {
        model: model.ok_or_else(|| "--model обязателен (файл .tzf)".to_string())?,
        vad: vad.ok_or_else(|| "--vad обязателен (файл silero_vad.onnx)".to_string())?,
        lang,
        lid,
        beam: beam.unwrap_or(tinyasr::DEFAULT_BEAM),
        threads: threads.unwrap_or(1),
        candidates,
    }, _audio))
}

/// Загружает модели tinyasr из закреплённой ревизии (файлы уже распакованы из gzip).
fn load_models(s: &Settings) -> Result<tinyasr::Models, String> {
    let mut models = tinyasr::Models::load_file(&s.model, &s.vad).map_err(|e| format!("модели: {e}"))?;
    if s.threads > 1 {
        models.set_threads(s.threads);
    }
    Ok(models)
}

/// Результат автоопределения языка: язык, покрытый загруженной моделью, или язык
/// ВНЕ модели (P1 фикс-ревью: провайдер догружает семейство и повторяет диктовку).
enum AutoLang {
    Known(String),
    OutsideModel(String),
}

/// Определяет язык через tinylid. Кандидаты: `--candidates` (полный список от
/// провайдера — 75 кодов каталога, P1) либо, если не передан, языки загруженной
/// модели. Если детектированный язык НЕ входит в загруженную модель —
/// `OutsideModel` (serve отвечает статусом outside-model вместо текста).
fn detect_lang(models: &tinyasr::Models, s: &Settings, audio: &[f32]) -> Result<AutoLang, String> {
    let lid_path = s.lid.as_ref().ok_or_else(|| "--lang auto требует --lid (файл tinylid.bin)".to_string())?;
    let mut lid = tinyasr::lid::Model::from_file(lid_path).map_err(|e| format!("tinylid: {e}"))?;
    let vad_bytes = std::fs::read(&s.vad).map_err(|e| format!("vad: не удалось прочитать: {e}"))?;
    lid.set_vad(&vad_bytes).map_err(|e| format!("tinylid: {e}"))?;
    let model_langs = models.langs();
    let candidates: Vec<&str> = if s.candidates.is_empty() {
        model_langs.clone()
    } else {
        s.candidates.iter().map(String::as_str).collect()
    };
    let detected = lid.detect(audio, &candidates)
        .map(|(lang, _p)| lang)
        .ok_or_else(|| "определение языка: не удалось определить язык записи".to_string())?;
    if model_langs.contains(&detected.as_str()) {
        Ok(AutoLang::Known(detected))
    } else {
        Ok(AutoLang::OutsideModel(detected))
    }
}

/// Результат распознавания: текст с метриками либо детектированный язык вне
/// загруженной модели (P1: serve-ответ status=outside-model).
enum TranscribeOutcome {
    Ok(ResultJson),
    OutsideModel(String),
}

/// Распознаёт запись и возвращает результат с метриками. `inferenceSeconds` — только время
/// инференса (загрузка моделей в метрику не входит).
fn transcribe_audio(models: &tinyasr::Models, s: &Settings, audio: &[f32]) -> Result<TranscribeOutcome, String> {
    let lang = if s.lang == "auto" {
        match detect_lang(models, s, audio)? {
            AutoLang::Known(l) => l,
            AutoLang::OutsideModel(l) => return Ok(TranscribeOutcome::OutsideModel(l)),
        }
    } else {
        s.lang.clone()
    };

    let start = Instant::now();
    let mut t = tinyasr::Transcription::new(models, &lang, s.beam).map_err(|e| format!("распознавание: {e}"))?;
    t.push(audio);
    t.finish();
    let mut text = String::new();
    for piece in t {
        for w in piece {
            if !w.join && !text.is_empty() {
                text.push(' ');
            }
            text.push_str(&w.text);
        }
    }
    let inference_seconds = start.elapsed().as_secs_f64();

    Ok(TranscribeOutcome::Ok(ResultJson {
        text,
        audio_seconds: audio.len() as f64 / tinyasr::SAMPLE_RATE as f64,
        inference_seconds,
        language: lang,
    }))
}

fn result_to_json(r: &ResultJson) -> serde_json::Value {
    serde_json::json!({
        "text": r.text,
        "audioSeconds": r.audio_seconds,
        "inferenceSeconds": r.inference_seconds,
        "language": r.language,
    })
}

fn transcribe_cmd(args: &[String]) -> i32 {
    let (s, audio_path) = match parse_settings(args, true) {
        Ok(s) => s,
        Err(e) => return fail(&e),
    };
    let audio_path = match audio_path {
        Some(p) => p,
        None => return fail("--audio обязателен (файл WAV 16 kHz mono PCM16)"),
    };
    let audio = match wav::read(&audio_path) {
        Ok(a) => a,
        Err(e) => return fail(&e),
    };
    let models = match load_models(&s) {
        Ok(m) => m,
        Err(e) => return fail(&e),
    };
    match transcribe_audio(&models, &s, &audio) {
        Ok(TranscribeOutcome::Ok(r)) => {
            println!("{}", result_to_json(&r));
            0
        }
        Ok(TranscribeOutcome::OutsideModel(l)) => fail(&format!(
            "определён язык «{l}», который не входит в языки загруженной модели; \
             укажите --lang явно или загрузите модель этого языка")),
        Err(e) => fail(&e),
    }
}

/// Резидентный serve-режим: JSON-lines в stdin -> JSON-lines в stdout.
///
/// Запрос:   {"id": "...", "audioPath": "...wav"} или {"id": "...", "audioBase64": "..."},
///           опционально {"lang": "ru|en|...|auto"}.
/// Ответ:    {"id": "...", "status": "ok"|"error"|"outside-model", "text": "...",
///            "audioSeconds": n, "inferenceSeconds": n, "language": "...", "error": "..."}.
/// `outside-model` (P1 фикс-ревью): при --lang auto и --candidates tinylid определил
///   язык вне загруженной модели — вместо текста {"status": "outside-model",
///   "language": "<код>"}; провайдер догружает семейство языка и повторяет диктовку.
fn serve_cmd(args: &[String]) -> i32 {
    let (s, _) = match parse_settings(args, false) {
        Ok(s) => s,
        Err(e) => return fail(&e),
    };
    let models = match load_models(&s) {
        Ok(m) => m,
        Err(e) => return fail(&e),
    };

    use std::io::{BufRead, Write};
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(e) => {
                let _ = writeln!(out, "{}", serde_json::json!({ "status": "error", "error": format!("stdin: {e}") }));
                let _ = out.flush();
                break;
            }
        };
        if line.trim().is_empty() {
            continue;
        }
        let resp = match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(v) => serve_one(&models, &s, &v),
            Err(e) => serde_json::json!({ "status": "error", "error": format!("запрос: не JSON: {e}") }),
        };
        let _ = writeln!(out, "{resp}");
        let _ = out.flush();
    }
    0
}

fn serve_one(models: &tinyasr::Models, base: &Settings, req: &serde_json::Value) -> serde_json::Value {
    let id = req.get("id").cloned().unwrap_or(serde_json::Value::Null);
    let err = |msg: String| serde_json::json!({ "id": id, "status": "error", "error": msg });

    let audio: Vec<f32> = if let Some(p) = req.get("audioPath").and_then(|v| v.as_str()) {
        match wav::read(Path::new(p)) {
            Ok(a) => a,
            Err(e) => return err(e),
        }
    } else if let Some(b64) = req.get("audioBase64").and_then(|v| v.as_str()) {
        match base64_decode(b64) {
            Some(bytes) => match wav::read_bytes(&bytes) {
                Ok(a) => a,
                Err(e) => return err(e),
            },
            None => return err("audioBase64: не Base64".into()),
        }
    } else {
        return err("запрос: нужен audioPath или audioBase64".into());
    };

    // Настройки диктовки: копия базовых с переопределением lang из запроса
    // (Settings: Clone — finding S6 фикс-ревью; раньше здесь был дублирующий
    // fn mark() с противоречивым doc-комментарием про поля audio, которых в
    // Settings нет).
    let mut s = base.clone();
    if let Some(l) = req.get("lang").and_then(|v| v.as_str()) {
        s.lang = l.to_lowercase();
    }
    match transcribe_audio(models, &s, &audio) {
        Ok(TranscribeOutcome::Ok(r)) => {
            let mut v = result_to_json(&r);
            v["id"] = id;
            v["status"] = serde_json::Value::String("ok".into());
            v
        }
        Ok(TranscribeOutcome::OutsideModel(l)) => serde_json::json!({
            "id": id,
            "status": "outside-model",
            "language": l,
        }),
        Err(e) => err(e),
    }
}

fn base64_decode(input: &str) -> Option<Vec<u8>> {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut acc: u32 = 0;
    let mut bits: u32 = 0;
    let mut out: Vec<u8> = Vec::with_capacity(input.len() / 4 * 3);
    for &b in input.as_bytes() {
        if b == b'=' {
            break;
        }
        if b.is_ascii_whitespace() {
            continue;
        }
        let v = T.iter().position(|&c| c == b)? as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((acc >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}
