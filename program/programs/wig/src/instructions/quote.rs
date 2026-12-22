//! Reads the keeper's signed quote. The runtime's Ed25519 program checks the signature in the instruction just before
//! `place_call`; this checks that it was the keeper's key, over this program's quote format, and returns the quote.
use crate::{constants::QUOTE_DOMAIN, error::WigError, state::Quote};
use anchor_lang::{
    prelude::*,
    solana_program::sysvar::instructions::{load_current_index_checked, load_instruction_at_checked},
};

/// The Ed25519 program.
pub const ED25519_PROGRAM: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
/// Offsets that point into the Ed25519 instruction's own data have this instruction index.
const THIS_INSTRUCTION: u16 = u16::MAX;

pub fn signed_quote(instructions: &AccountInfo, keeper: &Pubkey) -> Result<Quote> {
    let current = load_current_index_checked(instructions)?;
    require!(current > 0, WigError::MissingQuote);
    let ix = load_instruction_at_checked(current as usize - 1, instructions)?;
    require_keys_eq!(ix.program_id, ED25519_PROGRAM, WigError::MissingQuote);
    let d = &ix.data;
    // One signature: a 2-byte header, then 7 little-endian u16s.
    require!(d.len() >= 16 && d[0] == 1, WigError::BadQuote);
    let u16_at = |i: usize| u16::from_le_bytes([d[2 + 2 * i], d[3 + 2 * i]]);
    let (sig_ix, key_at, key_ix, msg_at, msg_len, msg_ix) =
        (u16_at(1), u16_at(2) as usize, u16_at(3), u16_at(4) as usize, u16_at(5) as usize, u16_at(6));
    // Everything must come from that instruction itself, or the signature could be over different bytes.
    require!(
        sig_ix == THIS_INSTRUCTION && key_ix == THIS_INSTRUCTION && msg_ix == THIS_INSTRUCTION,
        WigError::BadQuote
    );
    let key = d.get(key_at..key_at + 32).ok_or(WigError::BadQuote)?;
    require!(key == keeper.as_ref(), WigError::BadQuote);
    let message = d.get(msg_at..msg_at + msg_len).ok_or(WigError::BadQuote)?;
    let body = message.strip_prefix(QUOTE_DOMAIN).ok_or(WigError::BadQuote)?;
    let mut rest = body;
    let quote = Quote::deserialize(&mut rest).map_err(|_| WigError::BadQuote)?;
    require!(rest.is_empty(), WigError::BadQuote);
    Ok(quote)
}
