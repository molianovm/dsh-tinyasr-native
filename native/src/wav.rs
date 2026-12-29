//! Чтение WAV: общий парсер чанков ([`parse`]) + каноническая валидация формата
//! аудиотракта DSH ([`read`] / [`read_bytes`]): 16 kHz, mono, 16-bit PCM.
//! Конвертация int16 -> float32 выполняется здесь (вход tinyasr — f32 в [-1, 1]).
//!
//! Парсер чанков общий с конвертером фикстур (`src/bin/wav-convert.rs`):
//! он вызывает [`parse`] без ограничений формата (finding S7 фикс-ревью —
//! раньше было два независимых парсера).

/// Разобранный WAV: параметры формата и содержимое data-чанка (формат не проверяется).
pub struct ParsedWav {
    pub format: u16,
    pub channels: u16,
    pub sample_rate: u32,
    pub bits: u16,
    pub data: Vec<u8>,
}

/// Читает WAV-файл и возвращает монопольные отсчёты 16 kHz в диапазоне [-1, 1].
/// Ошибка — строка с понятным сообщением (формат не подходит / файл повреждён).
pub fn read(path: &std::path::Path) -> Result<Vec<f32>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("wav: не удалось прочитать {}: {e}", path.display()))?;
    decode(&bytes)
}

/// То же, что [`read`], но из уже прочитанных байт (для audioBase64 в serve-режиме).
pub fn read_bytes(bytes: &[u8]) -> Result<Vec<f32>, String> {
    decode(bytes)
}

/// Общий обход чанков RIFF/WAVE: fmt и data (прочие чанки пропускаются; размер
/// чанка дополняется до word-границы по спецификации RIFF). Формат НЕ валидируется —
/// канонические требования проверяет [`read`] / [`read_bytes`], конвертер фикстур
/// принимает любой формат.
pub fn parse(bytes: &[u8]) -> Result<ParsedWav, String> {
    let mut r = Reader::new(bytes);

    if r.take4() != *b"RIFF" {
        return Err("wav: заголовок не RIFF".into());
    }
    r.skip(4); // размер
    if r.take4() != *b"WAVE" {
        return Err("wav: не формат WAVE".into());
    }

    let mut fmt: Option<Fmt> = None;
    let mut data: Option<Vec<u8>> = None;
    while r.left() >= 8 {
        let id = r.take4();
        let size = r.u32() as usize;
        match &id {
            b"fmt " => {
                if size < 16 {
                    return Err("wav: fmt-чанк меньше 16 байт".into());
                }
                fmt = Some(Fmt {
                    format: r.u16(),
                    channels: r.u16(),
                    sample_rate: r.u32(),
                    bits: {
                        r.skip(4); // byte rate
                        r.skip(2); // block align
                        r.u16()
                    },
                });
                r.skip_padded(size.saturating_sub(16));
            }
            b"data" => {
                let n = size.min(r.left());
                data = Some(r.take(n));
                r.skip_padded(size.saturating_sub(n));
            }
            _ => r.skip_padded(size), // LIST/INFO и прочие чанки пропускаем
        }
    }

    let fmt = fmt.ok_or_else(|| "wav: нет чанка fmt".to_string())?;
    let data = data.ok_or_else(|| "wav: нет чанка data".to_string())?;
    Ok(ParsedWav {
        format: fmt.format,
        channels: fmt.channels,
        sample_rate: fmt.sample_rate,
        bits: fmt.bits,
        data,
    })
}

/// Канонический формат DSH: PCM16, mono, 16 kHz (иначе — понятная ошибка).
fn decode(bytes: &[u8]) -> Result<Vec<f32>, String> {
    let wav = parse(bytes)?;

    if wav.format != 1 {
        return Err(format!("wav: поддерживается только PCM (format=1), получено format={}", wav.format));
    }
    if wav.channels != 1 {
        return Err(format!("wav: ожидается моно (1 канал), получено каналов: {}", wav.channels));
    }
    if wav.sample_rate != 16_000 {
        return Err(format!("wav: ожидается 16000 Hz, получено: {}", wav.sample_rate));
    }
    if wav.bits != 16 {
        return Err(format!("wav: ожидается 16 бит, получено: {}", wav.bits));
    }
    if wav.data.len() % 2 != 0 {
        return Err("wav: чанк data не выровнен по 16 бит".into());
    }

    Ok(pcm16_to_f32(&wav.data))
}

/// int16 LE -> f32 в [-1, 1] (общий с конвертером фикстур).
pub fn pcm16_to_f32(data: &[u8]) -> Vec<f32> {
    data.chunks_exact(2)
        .map(|b| f32::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0)
        .collect()
}

struct Fmt {
    format: u16,
    channels: u16,
    sample_rate: u32,
    bits: u16,
}

struct Reader<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(b: &'a [u8]) -> Self {
        Reader { b, pos: 0 }
    }
    fn left(&self) -> usize {
        self.b.len().saturating_sub(self.pos)
    }
    fn take(&mut self, n: usize) -> Vec<u8> {
        let n = n.min(self.left());
        let s: Vec<u8> = self.b[self.pos..self.pos + n].to_vec();
        self.pos += n;
        s
    }
    fn skip(&mut self, n: usize) {
        self.pos = (self.pos + n).min(self.b.len());
    }
    /// Пропустить чанк с выравниванием до word-границы (нечётный размер + паддинг-байт).
    fn skip_padded(&mut self, n: usize) {
        self.skip(n + n % 2);
    }
    fn take4(&mut self) -> [u8; 4] {
        let mut t = [0u8; 4];
        let end = (self.pos + 4).min(self.b.len());
        t.copy_from_slice(&self.b[self.pos.min(end)..end]);
        self.pos = end;
        t
    }
    fn u16(&mut self) -> u16 {
        let v = if self.pos + 2 <= self.b.len() {
            u16::from_le_bytes([self.b[self.pos], self.b[self.pos + 1]])
        } else {
            0
        };
        self.pos = (self.pos + 2).min(self.b.len());
        v
    }
    fn u32(&mut self) -> u32 {
        let v = if self.pos + 4 <= self.b.len() {
            u32::from_le_bytes([self.b[self.pos], self.b[self.pos + 1], self.b[self.pos + 2], self.b[self.pos + 3]])
        } else {
            0
        };
        self.pos = (self.pos + 4).min(self.b.len());
        v
    }
}
