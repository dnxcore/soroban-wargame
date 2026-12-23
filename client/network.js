// Stellar testnet only. Nothing in this project is meant for any other network.
export const NETWORK = Object.freeze({
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  explorerUrl: "https://stellar.expert/explorer/testnet",
});

export const txUrl = (hash) => `${NETWORK.explorerUrl}/tx/${hash}`;
export const contractUrl = (id) => `${NETWORK.explorerUrl}/contract/${id}`;
export const accountUrl = (id) => `${NETWORK.explorerUrl}/account/${id}`;
