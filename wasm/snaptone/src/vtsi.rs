//! VTSI container (8192 B SnapTone capture image): header, CRC-16/MODBUS, data block.

pub const VTSI_SIZE: usize = 0x2000;
pub const VTSI_USED: u32 = 0x1288;
pub const DATA_OFFSET: usize = 0x88;
pub const DATA_LEN: usize = 0x1200;

const MAGIC: &[u8; 4] = b"VTSI";
const CRC_START: usize = 0x0C;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VtsiError {
    WrongSize(usize),
    BadMagic,
    BadUsed(u32),
    BadCrc {
        stored: u16,
        computed: u16,
    },
    /// `data_len` (+0x14) is not 0x1200 (only the standard layout is accepted, spec §7.3).
    BadDataLen(u32),
    /// Parameter header / IR layout outside the accepted range (spec §7.3).
    InvalidParams(&'static str),
}

impl std::fmt::Display for VtsiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            VtsiError::WrongSize(n) => write!(f, "wrong VTSI size: {n}"),
            VtsiError::BadMagic => write!(f, "bad VTSI magic"),
            VtsiError::BadUsed(u) => write!(f, "bad VTSI used field: {u:#x}"),
            VtsiError::BadCrc { stored, computed } => {
                write!(
                    f,
                    "bad VTSI CRC: stored {stored:#06x}, computed {computed:#06x}"
                )
            }
            VtsiError::BadDataLen(d) => write!(f, "bad VTSI data_len: {d:#x}"),
            VtsiError::InvalidParams(m) => write!(f, "invalid VTSI parameters: {m}"),
        }
    }
}

impl std::error::Error for VtsiError {}

/// CRC-16/MODBUS (poly 0xA001 reflected, init 0xFFFF).
pub fn crc16_modbus(data: &[u8]) -> u16 {
    let mut c: u16 = 0xFFFF;
    for &b in data {
        c ^= b as u16;
        for _ in 0..8 {
            c = if c & 1 != 0 {
                (c >> 1) ^ 0xA001
            } else {
                c >> 1
            };
        }
    }
    c
}

#[derive(Clone)]
pub struct Vtsi {
    bytes: Box<[u8; VTSI_SIZE]>,
}

impl Vtsi {
    pub fn parse(b: &[u8]) -> Result<Vtsi, VtsiError> {
        if b.len() != VTSI_SIZE {
            return Err(VtsiError::WrongSize(b.len()));
        }
        if &b[0..4] != MAGIC {
            return Err(VtsiError::BadMagic);
        }
        let used = u32::from_le_bytes(b[4..8].try_into().unwrap());
        if used as usize <= CRC_START || used as usize > VTSI_SIZE {
            return Err(VtsiError::BadUsed(used));
        }
        let stored = u16::from_be_bytes([b[8], b[9]]);
        let computed = crc16_modbus(&b[CRC_START..used as usize]);
        if stored != computed {
            return Err(VtsiError::BadCrc { stored, computed });
        }
        let mut bytes = Box::new([0u8; VTSI_SIZE]);
        bytes.copy_from_slice(b);
        Ok(Vtsi { bytes })
    }

    /// Empty container with header fields set; call `finalize` after filling data.
    pub fn new_empty() -> Vtsi {
        let mut bytes = Box::new([0u8; VTSI_SIZE]);
        bytes[0..4].copy_from_slice(MAGIC);
        bytes[4..8].copy_from_slice(&VTSI_USED.to_le_bytes());
        bytes[0x14..0x18].copy_from_slice(&(DATA_LEN as u32).to_le_bytes());
        Vtsi { bytes }
    }

    pub fn data(&self) -> &[u8] {
        &self.bytes[DATA_OFFSET..DATA_OFFSET + DATA_LEN]
    }

    pub fn data_mut(&mut self) -> &mut [u8] {
        &mut self.bytes[DATA_OFFSET..DATA_OFFSET + DATA_LEN]
    }

    /// Recompute the CRC over [0x0C, used) and clear +0x0A.
    pub fn finalize(&mut self) {
        let used = u32::from_le_bytes(self.bytes[4..8].try_into().unwrap()) as usize;
        let crc = crc16_modbus(&self.bytes[CRC_START..used]);
        self.bytes[8..10].copy_from_slice(&crc.to_be_bytes());
        self.bytes[0x0A..0x0C].copy_from_slice(&0u16.to_le_bytes());
    }

    /// Whole container, mutable (crate-internal: parameter header writer).
    pub(crate) fn raw_mut(&mut self) -> &mut [u8] {
        &mut self.bytes[..]
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.bytes[..]
    }
}
