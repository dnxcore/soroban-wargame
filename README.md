https://github.com/user-attachments/assets/e8b8f5c0-3e0b-4cfe-ac6e-44043dbb9a9d

# Soroban Wargame

Break a deliberately vulnerable Soroban contract on Stellar testnet, then fix it. A judge contract
checks both on-chain.

> **The level contracts in this repository are intentionally vulnerable.** They are training targets.
> Testnet only. Never reuse their code, and never use a mainnet key with this project.

![Level 4 in the play page, with the examiner's verdict on the original contract](docs/screenshots/level.png)

- **Five levels** about things that work differently on Soroban.
- **Break mode:** deploy your own copy, exploit it, and have the judge check the result.
- **Patch mode:** submit a fixed contract. The examiner contract deploys it, uses it as honest users
  would, and attacks it again. A patch that simply locks everything fails.
- **Public scoreboard** on-chain, with a transaction link for every row.

## Try it

Needs [Node](https://nodejs.org) 22.12 or later. No account, no secrets, no Rust.

```bash
git clone https://github.com/dnxcore/soroban-wargame.git
cd soroban-wargame
npm start
```

The first run installs dependencies. Then open <http://localhost:4300>.

1. Press **Play with a throwaway testnet key** (no extension needed), or connect Varial (formerly
   Freighter) set to testnet.
2. Pick a level, read its source, press **Deploy instance**.
3. Call the contract from the forms on the page (they are built from its on-chain interface), from your
   own script, or with the Stellar CLI.
4. When `is_solved` is true, press **Submit to judge**.

From a terminal, with a fresh throwaway key each time:

| Command | What it does | Sends transactions |
|---|---|---|
| `npm run verify` | Checks our claims below against testnet, including ten simulated examinations | No |
| `npm run solve -- 1` | Runs the reference exploit for level 1 (`all` for every level). Spoiler | Yes |
| `npm run patch -- 1 --reference` | Submits the reference fix for level 1. Spoiler | Yes |
| `npm run patch -- 1` | Your turn: copies level 1 to `patches/`; run again to build, test and submit your fix | Yes |

Writing your own patch needs [Rust](https://rustup.rs) and
[Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.0.1. Add `--check` to have it examined
without recording anything. You can also upload a built `.wasm` on the level page.

## Who it is for, and why

**For** developers new to Soroban, and Solidity auditors moving to it, who want to practise finding and
fixing bugs and not only read about them.

What we could check (pages opened on 2026-12-23):

- Soroban asks the contract writer to decide, address by address, who must authorize. The
  [authorization docs](https://developers.stellar.org/docs/learn/encyclopedia/security/authorization)
  give rules of thumb, such as requiring it when an address's data changes "in a way that's not strictly
  beneficial to the user". Levels 1 and 2 are about getting that wrong.
- Storage comes in three types, and a temporary entry whose lifetime ends is
  [deleted and permanently inaccessible](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival).
- Storage-type mistakes turn up in real code: Quarkslab's
  [audit of Airswift's Soroban contracts](https://blog.quarkslab.com/airswift-scf-stellar.html) lists two
  "Mismatched storage type" findings (rated Low).
- Teams pay for Soroban security review: the Stellar Development Foundation
  [reported](https://stellar.org/blog/developers/soroban-security-audit-bank-raising-the-standard-for-smart-contract-security)
  over 40 audits through its Audit Bank.
- Tools such as [CoinFabrik Scout](https://coinfabrik.github.io/scout-soroban/docs/vulnerabilities)
  detect bug classes. They are not a place to practise exploiting or repairing them.

What we have **not** checked: we have done no user research and the project has no users yet. That this
audience wants a game is our assumption.

## Levels

| # | Name | Difficulty | Bug class (spoiler) |
|---|---|---|---|
| 1 | Open Till | starter | An address argument is compared but never asked to sign |
| 2 | Wrong Signature | starter | `require_auth` on the recipient instead of the sender |
| 3 | Wrong Shelf | easy | A flag written to temporary storage and read from persistent |
| 4 | Vault Squatter | harder | A deploy salt that leaves out the owner, so a predicted address can be taken |
| 5 | Half Signed | harder | An ignored `try_transfer`, made to fail by signing only part of the authorization tree |

The page keeps each level's bug class, lesson and reference solution collapsed, and shows only that
level's solution.

## How it works

```mermaid
flowchart LR
  P[Player] -- create --> F[Factory]
  F -- deploys --> I[Your instance]
  P -- exploit --> I
  P -- submit instance --> J[Judge]
  J -- is it yours? --> F
  J -- is_solved? --> I
  P -- upload fixed code, submit_patch --> J
  J -- examine --> E[Examiner]
  E -- deploys your code, uses it, attacks it --> C[Patched copy]
  J -- LevelCleared / LevelPatched --> S[Scoreboard]
```

- [**Factory**](contracts/factory/src/lib.rs) deploys a fresh level for the caller. No admin; the level
  set is fixed at deployment.
- [**Judge**](contracts/judge/src/lib.rs) accepts only the factory's instances, requires the owner's
  signature, asks `is_solved()`, records one solve and one patch per player per level, and emits events.
- [**Examiner**](contracts/examiner/src/exams.rs) holds one exam per level. It is itself the attacker: a
  call it makes carries its own authorization and nobody else's. Honest users are small
  [puppet contracts](contracts/puppet/src/lib.rs). Each exam attacks, checks that no balance moved, then
  checks that the normal features still work. Anyone can simulate `examine` for free.
- [**Levels**](contracts/levels) and their [reference fixes](contracts/patches) are one crate each.
- The page signs `submit_patch` only if it approves that one call, because your uploaded code runs
  during it.
- Scoreboard rows live in the judge's storage. Transaction links come from Horizon, so they outlast the
  RPC server's week of events.

![Scoreboard with the project's own reference runs](docs/screenshots/scoreboard.png)

## How it differs from DrainMyWallet

[DrainMyWallet](https://github.com/bilfrux/DrainMyWallet) is also a Soroban wargame, came first, and is
further along in some ways: its README lists nine levels, a hosted site, XP points, and a Best UX award
at HackMeridian 2026. If you want the most levels, play it. Our first three levels cover ground that its
level list also touches (authorization and temporary storage).

What this project does that its README does not describe:

- **Patch mode.** Fixing the bug is judged on-chain, against both the attack and the honest use.
- **Two bug classes** we did not find in its level list: the unbound deploy salt and the ignored
  `try_transfer` combined with partial authorization.
- **Play in the page** from start to finish, including calls to the level.

The comparison is from its README as read on 2026-12-23. We did not use its code, levels or text.

## Limits

- **An exam tests behaviour on the paths it tries, not correctness.** A patch written to recognise the
  exam, or one with a different bug, can pass.
- **Level 3's exam cannot wait.** A "fix" that reads temporary storage passes although the flag still
  lapses after about an hour. [A unit test](contracts/levels/wrong-shelf/src/test.rs) shows it.
- A patch must keep the level's constructor and public functions.
- The scoreboard shows that a key did the work, not who did the thinking. Solutions are in this
  repository.
- Anyone can call your instance. A stranger could spoil your copy, or, on level 1, hand you the till and
  so solve it for you. Deploy a new one if it happens.
- **Not hosted.** You run the page yourself.
- The Varial (Freighter) extension was tried once, by us, on 2026-12-23 (version 5.55.0): refused on Main
  Net; on testnet it connected, deployed level 1, ran the exploit and
  [submitted it](https://stellar.expert/explorer/testnet/tx/bf974e54be9a2068efded881671e16b9db400baefd9d6baf1f5c24f7b412ae9a).
  Patch mode and level 5 have not been run with it. The automated browser tests use a stand-in wallet.
- The contracts are unaudited. The factory, judge and examiner hold no funds.
- A testnet reset removes everything; `npm run redeploy` recreates it under new IDs.

## Contract IDs and transaction hashes

Stellar **testnet**, deployed 2026-12-23. Source of truth: [`deployments/`](deployments/).

| Contract | ID | Deploy transaction |
|---|---|---|
| Factory | [`CCJHGPGM7X57HOGI4AEUUAK3PGPDZ5N25VYYIUEEOZLUOU4EHFO5Y3JW`](https://stellar.expert/explorer/testnet/contract/CCJHGPGM7X57HOGI4AEUUAK3PGPDZ5N25VYYIUEEOZLUOU4EHFO5Y3JW) | [`e0bac24e9f67…`](https://stellar.expert/explorer/testnet/tx/e0bac24e9f67111865508a0e5e17ccbde022d9c02b7bc81d3064320be155c2dc) |
| Judge | [`CCMDWLFG24GUTK3GSPIBK5Z2JUYJBYX4SJBI637EISFWDV4NZEPBDUJW`](https://stellar.expert/explorer/testnet/contract/CCMDWLFG24GUTK3GSPIBK5Z2JUYJBYX4SJBI637EISFWDV4NZEPBDUJW) | [`aa7e11fd5183…`](https://stellar.expert/explorer/testnet/tx/aa7e11fd5183d9c4f13f0de2b9facad72c1c6c190f40971f75d16a5693e9c75f) |
| Examiner | [`CA3MQDOJ3ZR7IRXJWR5AEJAF2QZ4XSTNGD6CLBILWVWR646LGALV2BCL`](https://stellar.expert/explorer/testnet/contract/CA3MQDOJ3ZR7IRXJWR5AEJAF2QZ4XSTNGD6CLBILWVWR646LGALV2BCL) | [`1a9d77a2cf49…`](https://stellar.expert/explorer/testnet/tx/1a9d77a2cf49379e60876f3c64ad00b941f30bb1ddc9f9bcd75dc497a72dc9ab) |

**Every scoreboard row present at publication is this project's own testing**, made with the throwaway
keys listed in [`deployments/testnet-solves.json`](deployments/testnet-solves.json): the reference runs
below ([solves](https://stellar.expert/explorer/testnet/account/GAZOXL46HYAKQKWWTKZDI6G6Y5JDAZBLMATI73BXTWQNRUZQSPR3YB4S), [fixes](https://stellar.expert/explorer/testnet/account/GAZQIOK53LFC24ZZKMHLA3UEKYBGVPQVSMRC7KOVNUXJUE5ZFUAKIPWP)) the demo
video's run and our release tests. None is a user. `npm run verify` counts any row from another key.

| Level | Exploited instance | Break: transactions | Fix accepted |
|---|---|---|---|
| 1. Open Till | [`CDMPGIGTY2D4VXBYDAVURWVKAZDO5RALASKZY5KV6KS4EPZNPSSTQRYN`](https://stellar.expert/explorer/testnet/contract/CDMPGIGTY2D4VXBYDAVURWVKAZDO5RALASKZY5KV6KS4EPZNPSSTQRYN) | create [`0ceb5fba4256…`](https://stellar.expert/explorer/testnet/tx/0ceb5fba4256b931654c1d9bcc8e81a5ea5cb3aeea80252b651d6903712c962c) · withdraw [`316468d6a100…`](https://stellar.expert/explorer/testnet/tx/316468d6a100b97f74e9f194f3d9bfd838a8a12d7727bbda075ccac45ddf3f61) · submit [`9f9fa55003d9…`](https://stellar.expert/explorer/testnet/tx/9f9fa55003d91b18fbdfba27d76a4c500e17e9e43b49da5fee7a4db186ef74f4) | [`54af31846d1d…`](https://stellar.expert/explorer/testnet/tx/54af31846d1deed3fba2f5cf3f9e8c22c5e2c741262da24cdd5bb472ec1e308d) |
| 2. Wrong Signature | [`CBDAT5R33EECVKO6O74AVKJDGVZAOYO35FHI7ZXB3LWQ5B2BUCF7HFL7`](https://stellar.expert/explorer/testnet/contract/CBDAT5R33EECVKO6O74AVKJDGVZAOYO35FHI7ZXB3LWQ5B2BUCF7HFL7) | create [`21bfdc676165…`](https://stellar.expert/explorer/testnet/tx/21bfdc67616553e4c5a83fcb19c3487fa9f2455041a296e05eb92ba4824f688e) · transfer [`03f55141be37…`](https://stellar.expert/explorer/testnet/tx/03f55141be379a132622623f1443a22a7b12dd6d91ae952cab6efa81f3d57dcd) · submit [`76c9e662f8a2…`](https://stellar.expert/explorer/testnet/tx/76c9e662f8a290368fb23d567d4173fdf02e9c01aec2f6b4fc6f80cf75d6bda0) | [`0c653e0924f3…`](https://stellar.expert/explorer/testnet/tx/0c653e0924f3001f716978eb1cafb41b9924090c5723b08659f0abe29b1824cf) |
| 3. Wrong Shelf | [`CDLVD4YVVFWE4SU7TKTICZ6ZIPR3GQHHQ5PLKXFAJUNB4H57VAEOPZUE`](https://stellar.expert/explorer/testnet/contract/CDLVD4YVVFWE4SU7TKTICZ6ZIPR3GQHHQ5PLKXFAJUNB4H57VAEOPZUE) | create [`cdbc81c8dd6a…`](https://stellar.expert/explorer/testnet/tx/cdbc81c8dd6a5fe5ad8f83367fe9370fc60e1a39817b06ae8312928d5b2b2c72) · claim [`41a8dcf885b2…`](https://stellar.expert/explorer/testnet/tx/41a8dcf885b2deb0a14f989d9c47429ff39cea936bdeb3c5ad8097586b4bc14a) · claim [`1aea5da12e68…`](https://stellar.expert/explorer/testnet/tx/1aea5da12e68ffad73c9f1f75d874066cd03cbf65338a3a6608a978973d6c3b0) · submit [`175e789df9e1…`](https://stellar.expert/explorer/testnet/tx/175e789df9e190944ea1bfb8e66fe6abdf19063efd7dca94968698297cd3a5ea) | [`e4c596543e7d…`](https://stellar.expert/explorer/testnet/tx/e4c596543e7d4b178ceb5a02a7478ae836e7bbd5c9ef0f98b2d17e0feca930fc) |
| 4. Vault Squatter | [`CDZI3UN4RD3HC7HUINY457AL7JXMBVF3EPTAWGP3VU4G5POC5LZLQGXR`](https://stellar.expert/explorer/testnet/contract/CDZI3UN4RD3HC7HUINY457AL7JXMBVF3EPTAWGP3VU4G5POC5LZLQGXR) | create [`19704d906c76…`](https://stellar.expert/explorer/testnet/tx/19704d906c76ed0e68107e3c59385457a2b998e0e6d8549c007b2f2c527dbf2e) · open [`3e9f78a95a37…`](https://stellar.expert/explorer/testnet/tx/3e9f78a95a37938e26338d8b6da270fa6746c929d7802ecb283fe2b44da0cef1) · collect [`3048b30e31bc…`](https://stellar.expert/explorer/testnet/tx/3048b30e31bc146e17c18abd6d3e2d52b76cf04a5dc0f120104ac6f0ccf168a0) · submit [`10ff44650e80…`](https://stellar.expert/explorer/testnet/tx/10ff44650e80cc62d823d3e4b628949811e05ef6bc30f9460aecb62d4995b2e2) | [`fdaaa8dd6c71…`](https://stellar.expert/explorer/testnet/tx/fdaaa8dd6c71a09a1b99cb57f3637c4e1134fc6586692dbaa94f135d26731d77) |
| 5. Half Signed | [`CBJVWK3YERT5MBDPG2QNH66UGCC7MJKRBNTCAMCJQYKOZ5XSXLPRUOUD`](https://stellar.expert/explorer/testnet/contract/CBJVWK3YERT5MBDPG2QNH66UGCC7MJKRBNTCAMCJQYKOZ5XSXLPRUOUD) | create [`cd0b3af9e630…`](https://stellar.expert/explorer/testnet/tx/cd0b3af9e6304e8799eb299a32e4fa30bc0afc2feef65d6aad86e8fc7c43542f) · deposit [`1497ff8dd148…`](https://stellar.expert/explorer/testnet/tx/1497ff8dd1480892d4e3b6b106252d1891976d03f341130b954e5d866b04be6f) · submit [`b0cda94775de…`](https://stellar.expert/explorer/testnet/tx/b0cda94775de968abb02e995de71a0913c50fa3798f5993b5c00c598aebee39f) | [`52a74fa6ab09…`](https://stellar.expert/explorer/testnet/tx/52a74fa6ab09fa3b2374d9ad5d9d649c07e55d453732cbebe383329adf8aecfa) |

| Level | Vulnerable code hash | Reference fix hash |
|---|---|---|
| 1. Open Till | `48a9b71281a575e762600023ef74d4b99537910b8f5f5b59a8015c0683bedae4` | `e317bf7e09d5f19e9e53791ce9e7321e8a3dc451066883d3e98a8071c2b37daf` |
| 2. Wrong Signature | `4bd0ca861be853028c8828811566722c6e679acf5c635c1160b9f136b1b46452` | `acfb25687816bc0c914038f5761226138db4a0ca4684dc98538992739648c251` |
| 3. Wrong Shelf | `879f6c04141b2347427f7d1a7c28455854b02804d5e6fa2b9e639c26e2399f8e` | `08912a9ff3345a6676db246d90ab037dae71356edd3d88890212ee7de9f1a13b` |
| 4. Vault Squatter | `a1f4200dc7f7be0ae226a63117aeb8d4861f0c27f3e0bc076f058080ee15f4ec` | `ef83390729caa1eb2b1621bd07468588772f0edcf571325bb52ef17c688ea984` |
| 5. Half Signed | `131a4678b48f6357c2110ea4f3404cfdef76cebd166dc77b9472e5bf86c719b8` | `1b0feeb2c2f618ed6ff5c44784b0a48da104e4ee428b708a384bd124f00e9e48` |

Contract code, the three contracts and the reference instances were extended to about 120 days.
Scoreboard rows are written with a 120-day lifetime, after which testnet archives them (restorable, not
erased). `npm run keep-alive` extends the code and contracts again.

## Development

Needs Node 22.12+, Rust (the toolchain in `rust-toolchain.toml` installs itself) and Stellar CLI 30.0.1.

```bash
npm ci
```

```bash
npm test
```

`npm test` builds the contracts, then runs the Rust tests (each level, the judge, and the examiner
against every vulnerable level, every reference fix and two wrong fixes) and the JavaScript tests.

| Command | Purpose |
|---|---|
| `npm run test:ui` | Play page in Chromium with the network cut off (`npx playwright install chromium` once) |
| `npm run test:e2e` | The whole game in Chromium against testnet (run `npm run build:contracts` first) |
| `npm run dev` | Play page with live reload |
| `npm run redeploy` | Deploy everything afresh and record new reference runs |
| `npm run keep-alive` | Extend contract lifetimes |

`npm run test:e2e` adds rows under new keys to the public scoreboard.

| Variable | Purpose | Default |
|---|---|---|
| `DEPLOYER_SECRET` | Testnet secret key to deploy with | a new key saved in the git-ignored `.keys/` |
| `KEEP_DAYS` | Lifetime given to a new deployment | 120 |
| `PORT` | Play page port | 4300 |

## Credit

Built solo for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit)
(December 2026), with AI assistance (Claude Code). The game pattern is
[OpenZeppelin's Ethernaut](https://ethernaut.openzeppelin.com/); one small contract per bug class owes a
lot to CoinFabrik Scout's test cases.

## License

[MIT](LICENSE)
