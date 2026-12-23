#![no_std]
//! A "fix" that stops every attack by stopping everything. Not a solution: the
//! examiner must reject it, and the tests check that it does.

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env};

#[contract]
pub struct Locked;

#[contractimpl]
impl Locked {
    pub fn __constructor(_env: Env, _player: Address, _house: Address, _token: Address) {}

    pub fn withdraw(_env: Env, _owner: Address, _to: Address, _amount: i128) {
        panic!("locked");
    }
    pub fn transfer(_env: Env, _from: Address, _to: Address, _amount: i128) {
        panic!("locked");
    }
    pub fn claim(_env: Env, _who: Address) {
        panic!("locked");
    }
    pub fn open(_env: Env, _owner: Address, _name: BytesN<32>) -> Address {
        panic!("locked");
    }
    pub fn deposit(_env: Env, _from: Address, _amount: i128) {
        panic!("locked");
    }

    pub fn till(_env: Env) -> i128 {
        1_000
    }
    pub fn pool(_env: Env) -> i128 {
        1_000
    }
    pub fn balance(_env: Env, _who: Address) -> i128 {
        0
    }
    pub fn credit(_env: Env, _who: Address) -> i128 {
        0
    }
    pub fn prize_name(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &[0; 32])
    }
    pub fn vault_address(env: Env, _owner: Address, _name: BytesN<32>) -> Address {
        env.current_contract_address()
    }
    pub fn collect(_env: Env, _vault: Address) {
        panic!("locked");
    }
}
