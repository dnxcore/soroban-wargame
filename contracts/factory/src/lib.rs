#![no_std]
//! Deploys a fresh level instance for the calling player and remembers who it belongs to.
//!
//! There is no admin: the set of level WASM hashes is fixed at deployment.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN,
    ContractExecutable, Env, Vec,
};
use wargame_common::{keep_instance_alive, InstanceInfo, DAY_IN_LEDGERS, INSTANCE_RECORD_TTL};

#[contracttype]
enum Key {
    Levels,
    Token,
    Deployed,
    Instance(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    UnknownLevel = 1,
}

#[contractevent]
pub struct InstanceCreated {
    #[topic]
    pub player: Address,
    #[topic]
    pub level: u32,
    pub instance: Address,
}

#[contract]
pub struct WargameFactory;

#[contractimpl]
impl WargameFactory {
    /// `levels[0]` is the WASM hash of level 1, `levels[1]` of level 2, and so on.
    /// `token` is the testnet asset handed to every level (the native XLM contract).
    pub fn __constructor(env: Env, levels: Vec<BytesN<32>>, token: Address) {
        env.storage().instance().set(&Key::Levels, &levels);
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Deploy a new instance of `level` (numbered from 1) owned by `player`.
    pub fn create(env: Env, player: Address, level: u32) -> Result<Address, Error> {
        player.require_auth();

        let wasm_hash = level
            .checked_sub(1)
            .and_then(|index| Self::levels(&env).get(index))
            .ok_or(Error::UnknownLevel)?;

        let deployed: u64 = env.storage().instance().get(&Key::Deployed).unwrap_or(0);
        env.storage()
            .instance()
            .set(&Key::Deployed, &(deployed + 1));

        let mut salt = [0u8; 32];
        salt[24..].copy_from_slice(&deployed.to_be_bytes());
        // Each level's constructor takes the player, the "house" (this contract) and the token.
        let token: Address = env
            .storage()
            .instance()
            .get(&Key::Token)
            .expect("set by the constructor");
        let instance = env
            .deployer()
            .with_current_contract(BytesN::from_array(&env, &salt))
            .deploy_contract(
                ContractExecutable::Wasm(wasm_hash),
                (player.clone(), env.current_contract_address(), token),
            );

        let key = Key::Instance(instance.clone());
        env.storage().persistent().set(
            &key,
            &InstanceInfo {
                player: player.clone(),
                level,
            },
        );
        env.storage().persistent().extend_ttl(
            &key,
            INSTANCE_RECORD_TTL - DAY_IN_LEDGERS,
            INSTANCE_RECORD_TTL,
        );
        keep_instance_alive(&env, INSTANCE_RECORD_TTL);

        InstanceCreated {
            player,
            level,
            instance: instance.clone(),
        }
        .publish(&env);
        Ok(instance)
    }

    /// Owner and level of an instance, or `None` if this factory did not deploy it.
    pub fn instance(env: Env, address: Address) -> Option<InstanceInfo> {
        env.storage().persistent().get(&Key::Instance(address))
    }

    pub fn level_count(env: Env) -> u32 {
        Self::levels(&env).len()
    }
}

impl WargameFactory {
    fn levels(env: &Env) -> Vec<BytesN<32>> {
        env.storage()
            .instance()
            .get(&Key::Levels)
            .unwrap_or_else(|| Vec::new(env))
    }
}
