#![no_std]
//! Level 4: Vault Squatter
//!
//! INTENTIONALLY VULNERABLE. A training target for the Soroban Wargame.
//! Do not copy this code into anything that holds value.
//!
//! Anyone can open a personal vault. A vault's address is known before the
//! vault exists, so money can be set aside for it in advance, and the house has
//! set 1,000 play units aside for the vault it will open under `PRIZE_NAME`.
//! Goal: get those units.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, Address,
    BytesN, ContractExecutable, Env, Executable,
};

const PRIZE: i128 = 1_000;
const PRIZE_NAME: [u8; 32] = *b"soroban-wargame:season-one-prize";

#[contracttype]
enum Key {
    Player,
    Token,
    Reserved(Address),
    Balance(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NothingReserved = 1,
    NotDeployable = 2,
}

/// Every vault answers who it belongs to.
#[contractclient(name = "VaultClient")]
pub trait Vault {
    fn owner(env: Env) -> Address;
}

#[contract]
pub struct VaultSquatter;

#[contractimpl]
impl VaultSquatter {
    pub fn __constructor(env: Env, player: Address, house: Address, token: Address) {
        env.storage().instance().set(&Key::Player, &player);
        env.storage().instance().set(&Key::Token, &token);
        // The house has not opened its prize vault yet, but the units are
        // already waiting at the address it will have.
        let vault = Self::vault_address(env.clone(), house, Self::prize_name(env.clone()));
        env.storage()
            .persistent()
            .set(&Key::Reserved(vault), &PRIZE);
    }

    /// Deploy a vault called `name` that belongs to `owner`.
    pub fn open(env: Env, owner: Address, name: BytesN<32>) -> Address {
        owner.require_auth();
        let Some(Executable::Wasm(code)) = env.current_contract_address().executable() else {
            panic_with_error!(&env, Error::NotDeployable);
        };
        let token: Address = env
            .storage()
            .instance()
            .get(&Key::Token)
            .expect("set by the constructor");
        // A vault is this same code, started with its own owner.
        env.deployer()
            .with_current_contract(Self::salt(&env, &owner, name))
            .deploy_contract(
                ContractExecutable::Wasm(code),
                (owner, env.current_contract_address(), token),
            )
    }

    /// The address `owner`'s vault called `name` has, or will have.
    pub fn vault_address(env: Env, owner: Address, name: BytesN<32>) -> Address {
        env.deployer()
            .with_current_contract(Self::salt(&env, &owner, name))
            .deployed_address()
    }

    /// Pay what was set aside for `vault` to whoever owns it.
    pub fn collect(env: Env, vault: Address) {
        let amount = Self::reserved(env.clone(), vault.clone());
        if amount <= 0 {
            panic_with_error!(&env, Error::NothingReserved);
        }
        let owner = VaultClient::new(&env, &vault).owner();
        env.storage().persistent().remove(&Key::Reserved(vault));
        let balance = Self::balance(env.clone(), owner.clone());
        env.storage()
            .persistent()
            .set(&Key::Balance(owner), &(balance + amount));
    }

    /// Who opened this vault (on the level instance itself: you).
    pub fn owner(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Player)
            .expect("set by the constructor")
    }

    pub fn prize_name(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &PRIZE_NAME)
    }

    pub fn reserved(env: Env, vault: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Reserved(vault))
            .unwrap_or(0)
    }

    pub fn balance(env: Env, who: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(who))
            .unwrap_or(0)
    }

    pub fn is_solved(env: Env) -> bool {
        Self::balance(env.clone(), Self::owner(env)) >= PRIZE
    }
}

impl VaultSquatter {
    /// The deploy salt. The deployed address depends only on this contract and
    /// on these 32 bytes.
    fn salt(_env: &Env, _owner: &Address, name: BytesN<32>) -> BytesN<32> {
        name
    }
}

#[cfg(test)]
mod test;
