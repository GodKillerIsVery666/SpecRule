pub mod account;
pub mod hold;

use account::AccountBook;
use hold::HoldBook;

pub const FEE_POOL_ACCOUNT: &str = "__fee_pool__";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LedgerError {
    AccountNotFound,
    AccountExists,
    InvalidAmount,
    InvalidFee,
    InsufficientFunds,
    SelfTransfer,
    HoldNotFound,
    HoldConflict,
    HoldExpired,
    BatchConflict,
    ArithmeticOverflow,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TransferItem {
    pub from: String,
    pub to: String,
    pub amount: u64,
}

pub struct Ledger {
    accounts: AccountBook,
    holds: HoldBook,
}

impl Ledger {
    pub fn new() -> Self {
        Self {
            accounts: AccountBook::new(),
            holds: HoldBook::new(),
        }
    }

    pub fn create_account(&mut self, id: &str, initial_balance: u64) -> Result<(), LedgerError> {
        if id.trim().is_empty() {
            return Err(LedgerError::InvalidAmount);
        }
        if !self.accounts.create(id, initial_balance) {
            return Err(LedgerError::AccountExists);
        }
        Ok(())
    }

    pub fn balance(&self, id: &str) -> Result<u64, LedgerError> {
        self.accounts.get(id).ok_or(LedgerError::AccountNotFound)
    }

    pub fn total_supply(&self) -> u128 {
        self.accounts.sum_balances() + self.holds.total_held()
    }

    pub fn transfer(&mut self, from: &str, to: &str, amount: u64) -> Result<(), LedgerError> {
        if amount == 0 {
            return Err(LedgerError::InvalidAmount);
        }
        if from == to {
            return Err(LedgerError::SelfTransfer);
        }
        let from_bal = self.accounts.get(from).ok_or(LedgerError::AccountNotFound)?;
        let to_bal = self.accounts.get(to).ok_or(LedgerError::AccountNotFound)?;
        if from_bal < amount {
            return Err(LedgerError::InsufficientFunds);
        }
        let new_to = to_bal
            .checked_add(amount)
            .ok_or(LedgerError::ArithmeticOverflow)?;
        self.accounts.set(from, from_bal - amount);
        self.accounts.set(to, new_to);
        Ok(())
    }
}

impl Default for Ledger {
    fn default() -> Self {
        Self::new()
    }
}
