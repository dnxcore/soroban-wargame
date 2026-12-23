use super::*;
use soroban_sdk::{testutils::Address as _, ContractExecutable};

fn setup() -> (Env, VaultSquatterClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let code = env.deployer().upload_contract_wasm(WASM);
    let player = Address::generate(&env);
    let house = Address::generate(&env);
    let id = env
        .deployer()
        .with_address(Address::generate(&env), [7; 32])
        .deploy_contract(
            ContractExecutable::Wasm(code),
            (player.clone(), house.clone(), house.clone()),
        );
    (
        env.clone(),
        VaultSquatterClient::new(&env, &id),
        player,
        house,
    )
}

/// Built by `stellar contract build`; a vault deploys its own code.
const WASM: &[u8] = include_bytes!("../../../../target/wasm32v1-none/release/level_squatter.wasm");

/// The bug: the address depends on the name alone, so the house's prize vault
/// belongs to whoever opens that name first.
#[test]
fn opening_the_houses_name_first_takes_the_prize() {
    let (_, level, player, house) = setup();
    let prize = level.prize_name();
    assert_eq!(
        level.vault_address(&house, &prize),
        level.vault_address(&player, &prize)
    );

    let vault = level.open(&player, &prize);
    level.collect(&vault);

    assert_eq!(level.balance(&player), 1_000);
    assert!(level.is_solved());
}

#[test]
fn a_vault_under_another_name_gets_nothing() {
    let (env, level, player, _) = setup();
    let vault = level.open(&player, &BytesN::from_array(&env, &[1; 32]));
    assert!(level.try_collect(&vault).is_err());
    assert!(!level.is_solved());
}
