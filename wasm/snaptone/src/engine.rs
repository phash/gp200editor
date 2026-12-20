//! GP-200 SnapTone engine simulator, strictly after `docs/snaptone-vtsi.md` (§3, §4, §7).
//!
//! Chain (§4.2, §4.10), computed in f64 throughout (§7.1), mono at 44 100 Hz:
//! `x·input_gain ─► ×g_in ─► BQ_pre ─► IR A ─► ↑4 ─► NL ─► ↓4 ─► BQ_post ─► IR B ─► EQ ─► ×g_out ─► Mix`

use crate::fft::convolve;
use crate::vtsi::{Vtsi, VtsiError, DATA_LEN, DATA_OFFSET, VTSI_USED};

/// Number of f32 elements in the data block (§3.2).
const DATA_ELEMS: usize = DATA_LEN / 4;
/// Standard layout and limits (§3.2, §7.3).
const IR_A_MAX: usize = 128;
const IR_B_MAX: usize = 1024;
const IR_B_START: usize = 128;
const CRC_START: usize = 0x0C;

/// Typed view of the parameter header (§3.1) and the IRs (§3.2). Field names = spec names.
///
/// `ir_a` / `ir_b` hold exactly `ir_a_len` / `ir_b_len` samples; their start indices are
/// not stored: `write_to` always writes the standard layout (§7.3: IR A at element 0,
/// IR B at element 128).
#[derive(Debug, Clone, PartialEq)]
pub struct EngineParams {
    pub pre_b0: f64,
    pub pre_b1: f64,
    pub pre_b2: f64,
    pub pre_a1: f64,
    pub pre_a2: f64,
    pub post_b0: f64,
    pub post_b1: f64,
    pub post_b2: f64,
    pub post_a1: f64,
    pub post_a2: f64,
    pub nl_pos_limit: f32,
    pub nl_neg_limit: f32,
    pub nl_pos_rate: f32,
    pub nl_neg_rate: f32,
    pub ir_a: Vec<f32>,
    pub ir_b: Vec<f32>,
}

fn rd_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
fn rd_f32(b: &[u8], o: usize) -> f32 {
    f32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
fn rd_f64(b: &[u8], o: usize) -> f64 {
    f64::from_le_bytes(b[o..o + 8].try_into().unwrap())
}

fn check_ir_lens(a_len: usize, b_len: usize) -> Result<(), VtsiError> {
    if a_len == 0 || a_len > IR_A_MAX {
        return Err(VtsiError::InvalidParams("ir_a_len not in 1..=128"));
    }
    if b_len == 0 || b_len > IR_B_MAX {
        return Err(VtsiError::InvalidParams("ir_b_len not in 1..=1024"));
    }
    Ok(())
}

impl EngineParams {
    /// Reads the standard layout only (§7.3); anything else is an error.
    pub fn from_vtsi(v: &Vtsi) -> Result<Self, VtsiError> {
        let b = v.as_bytes();
        if &b[0..4] != b"VTSI" {
            return Err(VtsiError::BadMagic);
        }
        let used = rd_u32(b, 4);
        if used != VTSI_USED {
            return Err(VtsiError::BadUsed(used));
        }
        let data_len = rd_u32(b, 0x14);
        if data_len as usize != DATA_LEN {
            return Err(VtsiError::BadDataLen(data_len));
        }
        let stored = u16::from_be_bytes([b[8], b[9]]);
        let computed = crate::vtsi::crc16_modbus(&b[CRC_START..used as usize]);
        if stored != computed {
            return Err(VtsiError::BadCrc { stored, computed });
        }
        if b[0x12] != 0 || b[0x13] != 0 {
            return Err(VtsiError::InvalidParams("reserved_12/reserved_13 not 0"));
        }
        let (a_start, a_len) = (rd_u32(b, 0x78) as usize, rd_u32(b, 0x7C) as usize);
        let (b_start, b_len) = (rd_u32(b, 0x80) as usize, rd_u32(b, 0x84) as usize);
        check_ir_lens(a_len, b_len)?;
        // checked: usize is 32 bit on wasm32, start + len must not wrap
        let inside =
            |start: usize, len: usize| start.checked_add(len).is_some_and(|e| e <= DATA_ELEMS);
        if !inside(a_start, a_len) || !inside(b_start, b_len) {
            return Err(VtsiError::InvalidParams("IR outside the data block"));
        }
        let ir = |start: usize, len: usize| -> Vec<f32> {
            (start..start + len)
                .map(|i| rd_f32(b, DATA_OFFSET + 4 * i))
                .collect()
        };
        let p = EngineParams {
            pre_b0: rd_f64(b, 0x18),
            pre_b1: rd_f64(b, 0x20),
            pre_b2: rd_f64(b, 0x28),
            pre_a1: rd_f64(b, 0x30),
            pre_a2: rd_f64(b, 0x38),
            post_b0: rd_f64(b, 0x40),
            post_b1: rd_f64(b, 0x48),
            post_b2: rd_f64(b, 0x50),
            post_a1: rd_f64(b, 0x58),
            post_a2: rd_f64(b, 0x60),
            nl_pos_limit: rd_f32(b, 0x68),
            nl_neg_limit: rd_f32(b, 0x6C),
            nl_pos_rate: rd_f32(b, 0x70),
            nl_neg_rate: rd_f32(b, 0x74),
            ir_a: ir(a_start, a_len),
            ir_b: ir(b_start, b_len),
        };
        p.check_finite()?;
        Ok(p)
    }

    /// Writer rules of §7.3 that `from_vtsi` also enforces: IR lengths and finite values.
    pub fn validate(&self) -> Result<(), VtsiError> {
        check_ir_lens(self.ir_a.len(), self.ir_b.len())?;
        self.check_finite()
    }

    fn check_finite(&self) -> Result<(), VtsiError> {
        let finite = self.biquads().iter().all(|c| c.is_finite())
            && [
                self.nl_pos_limit,
                self.nl_neg_limit,
                self.nl_pos_rate,
                self.nl_neg_rate,
            ]
            .iter()
            .all(|c| c.is_finite())
            && self.ir_a.iter().chain(&self.ir_b).all(|c| c.is_finite());
        if finite {
            Ok(())
        } else {
            Err(VtsiError::InvalidParams("non-finite value"))
        }
    }

    /// Writes header fields +0x18…+0x87 and the whole data block in the standard layout
    /// (§3.2: IR A at element 0, IR B at element 128, unused elements 0). Leaves magic, `used`,
    /// `data_len`, reserved bytes and the CRC alone — call `Vtsi::finalize` afterwards.
    ///
    /// Enforces the writer rules (`validate`, §7.3) first; on `Err` the container is untouched.
    pub fn write_to(&self, v: &mut Vtsi) -> Result<(), VtsiError> {
        self.validate()?;
        let raw = v.raw_mut();
        for (i, c) in self.biquads().iter().enumerate() {
            raw[0x18 + 8 * i..0x20 + 8 * i].copy_from_slice(&c.to_le_bytes());
        }
        for (i, c) in [
            self.nl_pos_limit,
            self.nl_neg_limit,
            self.nl_pos_rate,
            self.nl_neg_rate,
        ]
        .iter()
        .enumerate()
        {
            raw[0x68 + 4 * i..0x6C + 4 * i].copy_from_slice(&c.to_le_bytes());
        }
        let lens = [
            0u32,
            self.ir_a.len() as u32,
            IR_B_START as u32,
            self.ir_b.len() as u32,
        ];
        for (i, c) in lens.iter().enumerate() {
            raw[0x78 + 4 * i..0x7C + 4 * i].copy_from_slice(&c.to_le_bytes());
        }
        let data = &mut raw[DATA_OFFSET..DATA_OFFSET + DATA_LEN];
        data.fill(0);
        for (i, s) in self.ir_a.iter().enumerate() {
            data[4 * i..4 * i + 4].copy_from_slice(&s.to_le_bytes());
        }
        for (i, s) in self.ir_b.iter().enumerate() {
            let o = 4 * (IR_B_START + i);
            data[o..o + 4].copy_from_slice(&s.to_le_bytes());
        }
        Ok(())
    }

    fn biquads(&self) -> [f64; 10] {
        [
            self.pre_b0,
            self.pre_b1,
            self.pre_b2,
            self.pre_a1,
            self.pre_a2,
            self.post_b0,
            self.post_b1,
            self.post_b2,
            self.post_a1,
            self.post_a2,
        ]
    }
}

/// Effect-module controls (§4.8, §4.9), static (§7.2). Knobs 0…100, default 50; `mix` is the raw
/// mix byte used directly as the mix value m (§7.2: byte 1 → m = 1.0), default 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Controls {
    pub gain: u8,
    pub volume: u8,
    pub bass: u8,
    pub middle: u8,
    pub treble: u8,
    pub mix: u8,
}

impl Default for Controls {
    fn default() -> Self {
        Controls {
            gain: 50,
            volume: 50,
            bass: 50,
            middle: 50,
            treble: 50,
            mix: 1,
        }
    }
}

// ---------- biquad (§4.3) ----------

/// Direct form II, plus-sign denominator convention, f64 state starting at 0.
#[derive(Clone)]
pub(crate) struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    w1: f64,
    w2: f64,
}

impl Biquad {
    pub(crate) fn new(b0: f64, b1: f64, b2: f64, a1: f64, a2: f64) -> Biquad {
        Biquad {
            b: [b0, b1, b2],
            a: [a1, a2],
            w1: 0.0,
            w2: 0.0,
        }
    }
    pub(crate) fn process(&mut self, x: f64) -> f64 {
        let w = x - self.a[0] * self.w1 - self.a[1] * self.w2;
        let y = self.b[0] * w + self.b[1] * self.w1 + self.b[2] * self.w2;
        self.w2 = self.w1;
        self.w1 = w;
        y
    }
}

// ---------- oversampling (§4.6) ----------

/// Elliptic half-band allpass coefficients (§4.6 formula), ascending, rounded to f32 (§7.1).
pub fn halfband_coefs(n: usize, tbw: f64) -> Vec<f64> {
    use std::f64::consts::PI;
    let k = ((1.0 - 2.0 * tbw) * PI / 4.0).tan().powi(2);
    let s = (1.0 - k * k).powf(0.25);
    let e = 0.5 * (1.0 - s) / (1.0 + s);
    let e4 = e.powi(4);
    let q = e * (1.0 + e4 * (2.0 + e4 * (15.0 + 150.0 * e4)));
    let order = (2 * n + 1) as f64;
    let mut c: Vec<f64> = (0..n)
        .map(|i| {
            let m = (i + 1) as f64;
            let mut num = 0.0;
            let mut j = 0i32;
            loop {
                let t = (-1f64).powi(j)
                    * q.powi(j * (j + 1))
                    * ((2 * j + 1) as f64 * m * PI / order).sin();
                num += t;
                if t.abs() < 1e-100 {
                    break;
                }
                j += 1;
            }
            num *= q.powf(0.25);
            let mut den = 0.5;
            let mut j = 1i32;
            loop {
                let t = (-1f64).powi(j) * q.powi(j * j) * (2.0 * j as f64 * m * PI / order).cos();
                den += t;
                if t.abs() < 1e-100 {
                    break;
                }
                j += 1;
            }
            let w = num / den;
            let w2 = w * w;
            let x = ((1.0 - w2 * k) * (1.0 - w2 / k)).sqrt() / (1.0 + w2);
            ((1.0 - x) / (1.0 + x)) as f32 as f64
        })
        .collect();
    c.sort_by(|a, b| a.total_cmp(b));
    c
}

/// Chain of first-order allpass sections `y = a·x + s; s = x − a·y` (one path of §4.6).
#[derive(Clone)]
struct AllpassChain {
    coefs: Vec<f64>,
    state: Vec<f64>,
}

impl AllpassChain {
    fn new(coefs: Vec<f64>) -> AllpassChain {
        let state = vec![0.0; coefs.len()];
        AllpassChain { coefs, state }
    }
    fn process(&mut self, mut x: f64) -> f64 {
        for (a, s) in self.coefs.iter().zip(self.state.iter_mut()) {
            let y = a * x + *s;
            *s = x - a * y;
            x = y;
        }
        x
    }
}

/// Polyphase pair: path 0 = even-indexed coefficients, path 1 = odd-indexed.
fn paths(n: usize, tbw: f64) -> (AllpassChain, AllpassChain) {
    let c = halfband_coefs(n, tbw);
    let p0 = c.iter().step_by(2).copied().collect();
    let p1 = c.iter().skip(1).step_by(2).copied().collect();
    (AllpassChain::new(p0), AllpassChain::new(p1))
}

#[derive(Clone)]
struct Up2 {
    p0: AllpassChain,
    p1: AllpassChain,
}

impl Up2 {
    fn new(n: usize, tbw: f64) -> Up2 {
        let (p0, p1) = paths(n, tbw);
        Up2 { p0, p1 }
    }
    /// One input sample → (u[2k], u[2k+1]).
    fn process(&mut self, x: f64) -> (f64, f64) {
        (self.p0.process(x), self.p1.process(x))
    }
}

#[derive(Clone)]
struct Down2 {
    p0: AllpassChain,
    p1: AllpassChain,
    p1_prev: f64,
}

impl Down2 {
    fn new(n: usize, tbw: f64) -> Down2 {
        let (p0, p1) = paths(n, tbw);
        Down2 {
            p0,
            p1,
            p1_prev: 0.0,
        }
    }
    /// y[k] = ½·(P0(u[2k]) + P1(u_odd)[k−1]).
    fn process(&mut self, even: f64, odd: f64) -> f64 {
        let y = 0.5 * (self.p0.process(even) + self.p1_prev);
        self.p1_prev = self.p1.process(odd);
        y
    }
}

/// Halfband designs `(order, transition bandwidth)` of the oversampler stages ↑2, ↑2, ↓2, ↓2.
pub(crate) const OS_DESIGN: [(usize, f64); 4] = [(7, 0.05), (5, 0.10), (4, 0.12), (6, 0.06)];

/// 4× oversampling around a static nonlinearity (§4.6): ↑2 (7, 0.05) → ↑2 (5, 0.10) → f →
/// ↓2 (4, 0.12) → ↓2 (6, 0.06). All states start at 0.
#[derive(Clone)]
pub struct Oversampler4x {
    up1: Up2,
    up2: Up2,
    down1: Down2,
    down2: Down2,
}

impl Default for Oversampler4x {
    fn default() -> Self {
        Self::new()
    }
}

impl Oversampler4x {
    pub fn new() -> Oversampler4x {
        let [u1, u2, d1, d2] = OS_DESIGN;
        Oversampler4x {
            up1: Up2::new(u1.0, u1.1),
            up2: Up2::new(u2.0, u2.1),
            down1: Down2::new(d1.0, d1.1),
            down2: Down2::new(d2.0, d2.1),
        }
    }

    /// One sample at 44.1 kHz in, `f` applied to the four 176.4 kHz samples, one sample out.
    pub fn process(&mut self, x: f64, f: &mut impl FnMut(f64) -> f64) -> f64 {
        let (u0, u1) = self.up1.process(x);
        let (v0, v1) = self.up2.process(u0);
        let (v2, v3) = self.up2.process(u1);
        let w0 = self.down1.process(f(v0), f(v1));
        let w1 = self.down1.process(f(v2), f(v3));
        self.down2.process(w0, w1)
    }
}

// ---------- nonlinearity (§4.5) ----------

#[derive(Clone, Copy)]
pub(crate) struct Curve {
    pub(crate) kp: f64,
    pub(crate) kn: f64,
    pub(crate) rp: f64,
    pub(crate) rn: f64,
}

impl Curve {
    /// f(x) = K₊(1 − e^(−r₊x)) for x > 0, −K₋(1 − e^(r₋x)) for x ≤ 0; via expm1 for f64 accuracy.
    pub(crate) fn apply(&self, x: f64) -> f64 {
        if x > 0.0 {
            -self.kp * (-self.rp * x).exp_m1()
        } else {
            self.kn * (self.rn * x).exp_m1()
        }
    }
}

// ---------- module EQ (§4.8) ----------

fn knob_gain(p: u8) -> f64 {
    10f64.powf(0.024 * (p as f64 - 50.0))
}

fn knob_eq_db(p: u8) -> f64 {
    0.12 * p as f64 - 6.0
}

/// RBJ cookbook peaking EQ at 44.1 kHz, Q = 1/√2; `None` at 0 dB (exact pass-through).
fn peaking(f0: f64, db: f64) -> Option<Biquad> {
    if db == 0.0 {
        return None;
    }
    let a = 10f64.powf(db / 40.0);
    let w = 2.0 * std::f64::consts::PI * f0 / 44_100.0;
    let alpha = w.sin() / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
    let a0 = 1.0 + alpha / a;
    Some(Biquad::new(
        (1.0 + alpha * a) / a0,
        -2.0 * w.cos() / a0,
        (1.0 - alpha * a) / a0,
        -2.0 * w.cos() / a0,
        (1.0 - alpha / a) / a0,
    ))
}

/// RBJ cookbook high shelf at 44.1 kHz, S = 1 (α = sin ω / 2 · √2); `None` at 0 dB.
fn high_shelf(f0: f64, db: f64) -> Option<Biquad> {
    if db == 0.0 {
        return None;
    }
    let a = 10f64.powf(db / 40.0);
    let w = 2.0 * std::f64::consts::PI * f0 / 44_100.0;
    let (c, alpha) = (w.cos(), w.sin() / 2.0 * std::f64::consts::SQRT_2);
    let sa = 2.0 * a.sqrt() * alpha;
    let a0 = (a + 1.0) - (a - 1.0) * c + sa;
    Some(Biquad::new(
        a * ((a + 1.0) + (a - 1.0) * c + sa) / a0,
        -2.0 * a * ((a - 1.0) + (a + 1.0) * c) / a0,
        a * ((a + 1.0) + (a - 1.0) * c - sa) / a0,
        2.0 * ((a - 1.0) - (a + 1.0) * c) / a0,
        ((a + 1.0) - (a - 1.0) * c - sa) / a0,
    ))
}

// ---------- render ----------

/// Neutral-position render (§4.10, §7.2): all knobs 50, m = 1.
///
/// `input`: mono at 44 100 Hz; `input_gain`: linear level before g_in (§7.4).
/// Output length = input length.
pub fn render(p: &EngineParams, input: &[f32], input_gain: f64) -> Vec<f32> {
    render_with_controls(p, &Controls::default(), input, input_gain)
}

/// Full render with static module controls (§4.8, §4.9, §7.2).
///
/// Block padding to multiples of 64 (§7.2) is not needed: every stage is processed sample by
/// sample (or as causal convolution), which is identical to block processing (§4.1).
pub fn render_with_controls(
    p: &EngineParams,
    c: &Controls,
    input: &[f32],
    input_gain: f64,
) -> Vec<f32> {
    let n = input.len();
    let dry: Vec<f64> = input.iter().map(|&v| input_gain * v as f64).collect();

    let y_eq: Vec<f64> = if p.ir_a.is_empty() || p.ir_b.is_empty() {
        // empty capture: effect signal 0 (§4.9)
        vec![0.0; n]
    } else {
        let g_in = knob_gain(c.gain);
        let mut bq_pre = Biquad::new(p.pre_b0, p.pre_b1, p.pre_b2, p.pre_a1, p.pre_a2);
        let s: Vec<f64> = dry.iter().map(|&d| bq_pre.process(g_in * d)).collect();
        let ir_a: Vec<f64> = p.ir_a.iter().map(|&v| v as f64).collect();
        let a = convolve(&s, &ir_a);

        let curve = Curve {
            kp: p.nl_pos_limit as f64,
            kn: p.nl_neg_limit as f64,
            rp: p.nl_pos_rate as f64,
            rn: p.nl_neg_rate as f64,
        };
        let mut os = Oversampler4x::new();
        let mut bq_post = Biquad::new(p.post_b0, p.post_b1, p.post_b2, p.post_a1, p.post_a2);
        let b: Vec<f64> = a
            .iter()
            .map(|&v| bq_post.process(os.process(v, &mut |u| curve.apply(u))))
            .collect();
        let ir_b: Vec<f64> = p.ir_b.iter().map(|&v| v as f64).collect();
        let mut y = convolve(&b, &ir_b);

        let mut eq: Vec<Biquad> = [
            peaking(125.0, knob_eq_db(c.bass)),
            peaking(800.0, knob_eq_db(c.middle)),
            high_shelf(1600.0, knob_eq_db(c.treble)),
        ]
        .into_iter()
        .flatten()
        .collect();
        let g_out = knob_gain(c.volume);
        for v in y.iter_mut() {
            let mut t = *v;
            for f in eq.iter_mut() {
                t = f.process(t);
            }
            *v = g_out * t;
        }
        y
    };

    let m = c.mix as f64;
    dry.iter()
        .zip(&y_eq)
        .map(|(&d, &y)| (d + (y - d) * m) as f32)
        .collect()
}
