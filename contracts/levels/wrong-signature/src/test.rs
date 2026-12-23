use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    IntoVal,
};

fn setup() -> (Env, WrongSignatureClient<'static>, Address, Address) {
    let env = Env::default();
    let player = Address::generate(&env);
    let house = Address::generate(&env);
    let id = env.register(WrongSignature, (&player, &house, &house));
    let client = WrongSignatureClient::new(&env, &id);
    (env, client, player, house)
}

/// The bug: only the *recipient* signs, and the house's money still moves.
#[test]
fn the_recipients_signature_moves_the_houses_money() {
    let (env, bank, player, house) = setup();

    bank.mock_auths(&[MockAuth {
        address: &player,
        invoke: &MockAuthInvoke {
            contract: &bank.address,
            fn_name: "transfer",
            args: (&house, &player, 1_000_i128).into_val(&env),
            sub_invokes: &[],
        },
    }])
    .transfer(&house, &player, &1_000);

    assert_eq!(bank.balance(&player), 1_000);
    assert_eq!(bank.balance(&house), 0);
    assert!(bank.is_solved());
}

#[test]
fn a_transfer_nobody_signed_is_rejected() {
    let (_, bank, player, house) = setup();
    assert!(bank.try_transfer(&house, &player, &1).is_err());
    assert!(!bank.is_solved());
}

#[test]
fn amounts_outside_the_balance_are_rejected() {
    let (env, bank, player, house) = setup();
    env.mock_all_auths();
    for amount in [-1, 0, 1_001] {
        assert_eq!(
            bank.try_transfer(&house, &player, &amount),
            Err(Ok(Error::BadAmount.into()))
        );
    }
}

#[test]
fn sending_to_yourself_creates_no_money() {
    let (env, bank, _, house) = setup();
    env.mock_all_auths();
    bank.transfer(&house, &house, &1_000);
    assert_eq!(bank.balance(&house), 1_000);
}
