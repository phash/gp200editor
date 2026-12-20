use snaptone::vtsi::*;

#[test]
fn crc_check_value() {
    assert_eq!(crc16_modbus(b"123456789"), 0x4B37);
}
#[test]
fn empty_roundtrip() {
    let mut v = Vtsi::new_empty();
    v.data_mut()[0] = 0x55;
    v.finalize();
    let p = Vtsi::parse(v.as_bytes()).unwrap();
    assert_eq!(p.as_bytes(), v.as_bytes());
    assert_eq!(&v.as_bytes()[0..4], b"VTSI");
}
#[test]
fn rejects_short() {
    assert!(matches!(
        Vtsi::parse(&[0u8; 100]),
        Err(VtsiError::WrongSize(100))
    ));
}
#[test]
fn rejects_magic() {
    let mut b = Vtsi::new_empty().as_bytes().to_vec();
    b[0] = b'X';
    assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadMagic)));
}
#[test]
fn rejects_used_overflow() {
    let mut v = Vtsi::new_empty();
    v.finalize();
    let mut b = v.as_bytes().to_vec();
    b[4..8].copy_from_slice(&0x3000u32.to_le_bytes());
    assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadUsed(0x3000))));
}
#[test]
fn rejects_bad_crc() {
    let mut v = Vtsi::new_empty();
    v.finalize();
    let mut b = v.as_bytes().to_vec();
    b[0x100] ^= 1;
    assert!(matches!(Vtsi::parse(&b), Err(VtsiError::BadCrc { .. })));
}
#[test]
fn private_real_files_parse() {
    let Ok(root) = std::env::var("SNAPTONE_PRIVATE") else {
        return;
    };
    for f in ["fender_drri_cl.vtsi", "metallica_84_bell_tolls.vtsi"] {
        let b = std::fs::read(format!("{root}/samples/vtsi/{f}")).unwrap();
        let v = Vtsi::parse(&b).unwrap();
        let mut c = Vtsi::parse(&b).unwrap();
        c.finalize();
        assert_eq!(v.as_bytes(), c.as_bytes(), "{f}");
    }
}
