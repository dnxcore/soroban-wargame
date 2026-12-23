//! Factory + judge + the three real level WASM files, in the Soroban test host.
//! The levels are loaded as built WASM, so run `stellar contract build` first
//! (`npm test` does both).

use level_half_signed::HalfSignedClient;
use level_open_till::{OpenTill, OpenTillClient};
use level_squatter::VaultSquatterClient;
use level_wrong_shelf::WrongShelfClient;
use level_wrong_signature::WrongSignatureClient;
use soroban_sdk::{
    testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke},
    Address, Bytes, BytesN, Env, Event, IntoVal,
};
use wargame_examiner::WargameExaminer;
use wargame_factory::{Error as FactoryError, WargameFactory, WargameFactoryClient};
use wargame_judge::{Error, LevelCleared, LevelPatched, WargameJudge, WargameJudgeClient};

const LEVELS: [&str; 5] = [
    "level_open_till",
    "level_wrong_signature",
    "level_wrong_shelf",
    "level_squatter",
    "level_half_signed",
];

struct Game {
    env: Env,
    factory: WargameFactoryClient<'static>,
    judge: WargameJudgeClient<'static>,
    player: Address,
}

fn upload(env: &Env, name: &str) -> BytesN<32> {
    let path = format!(
        "{}/../../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    let wasm = std::fs::read(&path)
        .unwrap_or_else(|e| panic!("{path}: {e}. Run `stellar contract build` first."));
    env.deployer()
        .upload_contract_wasm(Bytes::from_slice(env, &wasm))
}

fn setup() -> Game {
    let env = Env::default();
    env.mock_all_auths();

    let hashes = LEVELS.map(|name| upload(&env, name));
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let factory_id = env.register(
        WargameFactory,
        (soroban_sdk::Vec::from_array(&env, hashes), token),
    );
    let examiner_id = env.register(
        WargameExaminer,
        (
            upload(&env, "wargame_puppet"),
            upload(&env, "wargame_play_token"),
        ),
    );
    let judge_id = env.register(WargameJudge, (&factory_id, &examiner_id));

    Game {
        factory: WargameFactoryClient::new(&env, &factory_id),
        judge: WargameJudgeClient::new(&env, &judge_id),
        player: Address::generate(&env),
        env,
    }
}

impl Game {
    fn create(&self, level: u32) -> Address {
        self.factory.create(&self.player, &level)
    }

    fn solve(&self, level: u32) -> Address {
        let id = self.create(level);
        match level {
            1 => {
                let till = OpenTillClient::new(&self.env, &id);
                till.withdraw(&till.owner(), &self.player, &till.till());
            }
            2 => {
                let bank = WrongSignatureClient::new(&self.env, &id);
                let house = bank.house();
                bank.transfer(&house, &self.player, &bank.balance(&house));
            }
            3 => {
                let faucet = WrongShelfClient::new(&self.env, &id);
                faucet.claim(&self.player);
                faucet.claim(&self.player);
            }
            4 => {
                let vaults = VaultSquatterClient::new(&self.env, &id);
                let vault = vaults.open(&self.player, &vaults.prize_name());
                vaults.collect(&vault);
            }
            5 => {
                // Sign the deposit but not the transfer inside it.
                let vault = HalfSignedClient::new(&self.env, &id);
                vault
                    .mock_auths(&[MockAuth {
                        address: &self.player,
                        invoke: &MockAuthInvoke {
                            contract: &id,
                            fn_name: "deposit",
                            args: (&self.player, 1_000_i128).into_val(&self.env),
                            sub_invokes: &[],
                        },
                    }])
                    .deposit(&self.player, &1_000);
                self.env.mock_all_auths();
            }
            _ => unreachable!(),
        }
        id
    }
}

#[test]
fn every_level_can_be_solved_and_lands_on_the_scoreboard() {
    let game = setup();
    assert_eq!(game.factory.level_count(), 5);

    for level in 1..=5 {
        let instance = game.solve(level);
        let solve = game.judge.submit(&instance);

        // Events are only visible for the last invocation, so check them first.
        let expected = LevelCleared {
            player: game.player.clone(),
            level,
            instance: instance.clone(),
        };
        assert_eq!(
            game.env
                .events()
                .all()
                .filter_by_contract(&game.judge.address),
            [expected.to_xdr(&game.env, &game.judge.address)]
        );
        assert_eq!(solve.player, game.player);
        assert_eq!(solve.level, level);
        assert_eq!(solve.instance, instance);
    }

    assert_eq!(game.judge.solve_count(), 5);
    assert_eq!(game.judge.solves(&0, &50).len(), 5);
    assert_eq!(game.judge.solves(&1, &1).get(0).unwrap().level, 2);
    assert_eq!(game.judge.solves(&5, &50).len(), 0);
    assert_eq!(
        game.judge.cleared(&game.player),
        soroban_sdk::vec![&game.env, 1, 2, 3, 4, 5]
    );
}

#[test]
fn an_untouched_instance_is_not_solved() {
    let game = setup();
    for level in 1..=5 {
        let instance = game.create(level);
        assert_eq!(game.judge.try_submit(&instance), Err(Ok(Error::NotSolved)));
    }
    assert_eq!(game.judge.solve_count(), 0);
}

#[test]
fn a_contract_the_factory_did_not_deploy_is_rejected() {
    let game = setup();
    let house = Address::generate(&game.env);
    let id = game.env.register(OpenTill, (&game.player, &house, &house));
    OpenTillClient::new(&game.env, &id).withdraw(&house, &game.player, &1_000);

    assert_eq!(game.judge.try_submit(&id), Err(Ok(Error::UnknownInstance)));
}

#[test]
fn a_level_counts_once_per_player() {
    let game = setup();
    game.judge.submit(&game.solve(1));
    let second = game.solve(1);
    assert_eq!(
        game.judge.try_submit(&second),
        Err(Ok(Error::AlreadyCleared))
    );
    assert_eq!(game.judge.solve_count(), 1);
}

#[test]
fn only_the_owner_can_submit_their_instance() {
    let game = setup();
    let instance = game.solve(1);
    // Drop all mocked signatures: nobody authorizes this call.
    game.env.set_auths(&[]);
    assert!(game.judge.try_submit(&instance).is_err());
    assert_eq!(game.judge.solve_count(), 0);
}

#[test]
fn creating_needs_the_players_signature() {
    let game = setup();
    game.env.set_auths(&[]);
    assert!(game.factory.try_create(&game.player, &1).is_err());
}

#[test]
fn unknown_levels_are_rejected() {
    let game = setup();
    for level in [0, 6] {
        assert_eq!(
            game.factory.try_create(&game.player, &level),
            Err(Ok(FactoryError::UnknownLevel))
        );
    }
}

#[test]
fn each_instance_is_a_separate_contract() {
    let game = setup();
    let first = game.create(1);
    let second = game.create(1);
    assert_ne!(first, second);
    let info = game.factory.instance(&second).unwrap();
    assert_eq!((info.player, info.level), (game.player.clone(), 1));
}

impl Game {
    /// Submit a patch with only the player's signature on the outer call, so
    /// that the examiner has no more power than it does on-chain.
    fn submit_patch(&self, level: u32, wasm: &str) -> Result<(), Error> {
        let hash = upload(&self.env, wasm);
        let result = self
            .judge
            .mock_auths(&[MockAuth {
                address: &self.player,
                invoke: &MockAuthInvoke {
                    contract: &self.judge.address,
                    fn_name: "submit_patch",
                    args: (&self.player, level, &hash).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_submit_patch(&self.player, &level, &hash);
        match result {
            Ok(patch) => {
                assert_eq!(patch.unwrap().wasm_hash, hash);
                Ok(())
            }
            Err(error) => Err(error.expect("a contract error")),
        }
    }
}

#[test]
fn a_working_fix_is_recorded_once() {
    let game = setup();
    assert_eq!(game.submit_patch(1, "patch_open_till"), Ok(()));

    let patch = game.judge.patches(&0, &50).get(0).unwrap();
    assert_eq!((patch.player, patch.level), (game.player.clone(), 1));
    assert_eq!(
        game.judge.patched(&game.player),
        soroban_sdk::vec![&game.env, 1]
    );
    assert_eq!(game.judge.patch_count(), 1);
    // Patching is scored separately from breaking.
    assert_eq!(game.judge.solve_count(), 0);

    assert_eq!(
        game.submit_patch(1, "patch_open_till"),
        Err(Error::AlreadyPatched)
    );
}

#[test]
fn a_patch_that_does_not_fix_or_breaks_things_is_rejected() {
    let game = setup();
    assert_eq!(
        game.submit_patch(1, "level_open_till"),
        Err(Error::PatchStillExploitable)
    );
    assert_eq!(
        game.submit_patch(2, "patch_locked"),
        Err(Error::PatchBreaksFeature)
    );
    assert_eq!(
        game.submit_patch(6, "patch_open_till"),
        Err(Error::UnknownLevel)
    );
    assert_eq!(game.judge.patch_count(), 0);
}

#[test]
fn an_accepted_patch_emits_an_event() {
    let game = setup();
    let hash = upload(&game.env, "patch_wrong_shelf");
    game.judge.submit_patch(&game.player, &3, &hash);
    let expected = LevelPatched {
        player: game.player.clone(),
        level: 3,
        wasm_hash: hash,
    };
    assert_eq!(
        game.env
            .events()
            .all()
            .filter_by_contract(&game.judge.address),
        [expected.to_xdr(&game.env, &game.judge.address)]
    );
}

#[test]
fn a_patch_needs_the_players_signature() {
    let game = setup();
    let hash = upload(&game.env, "patch_open_till");
    game.env.set_auths(&[]);
    assert!(game
        .judge
        .try_submit_patch(&game.player, &1, &hash)
        .is_err());
}
