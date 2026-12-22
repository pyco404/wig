//! Calls replaced rounds. This lets the admin close what rounds left behind and return its rent to whoever paid it.
//! It only closes accounts that hold nothing but rent. Remove it once no such accounts are left.
use crate::{constants::CONFIG_SEED, error::WigError, state::Config};
use anchor_lang::prelude::*;

/// Anchor's discriminators for the round-era accounts: the first 8 bytes of sha256("account:<Name>").
const ROUND: [u8; 8] = [87, 127, 165, 51, 73, 78, 116, 174];
const ROUND_VAULT: [u8; 8] = [143, 169, 210, 32, 221, 123, 199, 119];
const MARKET: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
const POSITION: [u8; 8] = [170, 188, 143, 228, 122, 64, 247, 208];

#[derive(Accounts)]
pub struct CloseLegacy<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ WigError::Unauthorized)]
    pub config: Account<'info, Config>,
    /// CHECK: a Round, RoundVault, Market or Position from before calls; checked by hand.
    #[account(mut, owner = crate::ID)]
    pub target: UncheckedAccount<'info>,
    /// CHECK: must be whoever paid the target's rent, as below.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
    /// CHECK: for a Position, its round, which must already be closed.
    pub round: Option<UncheckedAccount<'info>>,
}

pub fn close_legacy(ctx: Context<CloseLegacy>) -> Result<()> {
    let target = ctx.accounts.target.to_account_info();
    let destination = ctx.accounts.destination.key();
    let keeper = ctx.accounts.config.keeper;
    {
        let data = target.try_borrow_data()?;
        require!(data.len() >= 8, WigError::NotLegacy);
        let kind = &data[..8];
        let rent = Rent::get()?.minimum_balance(data.len());
        let paid_by = if kind == ROUND {
            // Rounds never held funds themselves. Their rent payer is at a fixed offset in every version.
            Pubkey::try_from(data.get(57..89).ok_or(WigError::NotLegacy)?).unwrap()
        } else if kind == ROUND_VAULT {
            // A round's vault held its stakes. Only an empty one can go.
            require!(target.lamports() <= rent, WigError::NotLegacy);
            keeper
        } else if kind == MARKET {
            keeper
        } else if kind == POSITION {
            // Only once its round is gone, so nobody loses a claim.
            let round = ctx.accounts.round.as_ref().ok_or(WigError::NotLegacy)?;
            require!(data.get(8..40) == Some(round.key().as_ref()), WigError::NotLegacy);
            require!(round.lamports() == 0, WigError::NotLegacy);
            Pubkey::try_from(data.get(40..72).ok_or(WigError::NotLegacy)?).unwrap()
        } else {
            return err!(WigError::NotLegacy);
        };
        require_keys_eq!(destination, paid_by, WigError::Unauthorized);
    }
    let lamports = target.lamports();
    target.sub_lamports(lamports)?;
    ctx.accounts.destination.add_lamports(lamports)?;
    target.assign(&System::id());
    target.resize(0)?;
    Ok(())
}
