use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    IntoVal,
};

struct Box_ {
    env: Env,
    vault: HalfSignedClient<'static>,
    token: TokenClient<'static>,
    player: Address,
}

fn setup() -> Box_ {
    let env = Env::default();
    let player = Address::generate(&env);
    let house = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    StellarAssetClient::new(&env, &asset.address())
        .mock_all_auths()
        .mint(&player, &5_000);
    let id = env.register(HalfSigned, (&player, &house, &asset.address()));
    Box_ {
        vault: HalfSignedClient::new(&env, &id),
        token: TokenClient::new(&env, &asset.address()),
        player,
        env,
    }
}

#[test]
fn an_honest_deposit_and_withdrawal_balance_out() {
    let b = setup();
    b.env.mock_all_auths();

    b.vault.deposit(&b.player, &1_000);
    assert_eq!(b.token.balance(&b.vault.address), 1_000);
    assert!(!b.vault.is_solved());

    b.vault.withdraw(&b.player, &1_000);
    assert_eq!(b.token.balance(&b.player), 5_000);
}

/// The bug: the player signs the deposit but not the transfer inside it, the
/// failed transfer is ignored, and the credit is booked anyway.
#[test]
fn signing_only_the_outer_call_gets_credit_for_nothing() {
    let b = setup();
    b.vault
        .mock_auths(&[MockAuth {
            address: &b.player,
            invoke: &MockAuthInvoke {
                contract: &b.vault.address,
                fn_name: "deposit",
                args: (&b.player, 1_000_i128).into_val(&b.env),
                sub_invokes: &[],
            },
        }])
        .deposit(&b.player, &1_000);

    assert_eq!(b.vault.credit(&b.player), 1_000);
    assert_eq!(b.token.balance(&b.player), 5_000);
    assert!(b.vault.is_solved());
}

#[test]
fn the_cap_and_the_credit_limit_withdrawals() {
    let b = setup();
    b.env.mock_all_auths();
    for amount in [-1, 0, 1_001] {
        assert!(b.vault.try_deposit(&b.player, &amount).is_err());
    }
    assert!(b.vault.try_withdraw(&b.player, &1).is_err());
}
