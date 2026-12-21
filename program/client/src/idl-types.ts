/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/wig.json`.
 */
export type Wig = {
  "address": "CiXw9CqqPbbaS5B4ArvhC6yzfHeS4UbsBPvyq1rxPvWN",
  "metadata": {
    "name": "wig",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Where's It Going? Up/Down calls on meme tokens"
  },
  "instructions": [
    {
      "name": "cancelRound",
      "discriminator": [
        82,
        70,
        134,
        54,
        46,
        96,
        148,
        8
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round.mint",
                "account": "round"
              },
              {
                "kind": "account",
                "path": "round.duration",
                "account": "round"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "claim",
      "discriminator": [
        62,
        198,
        214,
        193,
        213,
        159,
        108,
        210
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "round",
          "writable": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "userStake",
          "docs": [
            "Needed only while the position still reserves boost capacity."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "claimBoost",
      "discriminator": [
        2,
        173,
        251,
        165,
        97,
        230,
        1,
        131
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "epoch.id",
                "account": "boostEpoch"
              }
            ]
          }
        },
        {
          "name": "userStake",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "boostClaim",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  99,
                  108,
                  97,
                  105,
                  109
                ]
              },
              {
                "kind": "account",
                "path": "epoch.id",
                "account": "boostEpoch"
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "wigMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "boostWig",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  119,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "closeEpoch",
      "discriminator": [
        13,
        87,
        7,
        133,
        109,
        14,
        83,
        25
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "boost_vault.current_epoch",
                "account": "boostVault"
              }
            ]
          }
        },
        {
          "name": "nextEpoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "boost_vault.current_epoch.saturating_add(1)",
                "account": "boostVault"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "closePosition",
      "discriminator": [
        123,
        134,
        81,
        0,
        49,
        68,
        98,
        98
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true,
          "relations": [
            "position"
          ]
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "round"
        }
      ],
      "args": []
    },
    {
      "name": "closeRound",
      "discriminator": [
        149,
        14,
        81,
        88,
        230,
        226,
        234,
        37
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ]
          }
        },
        {
          "name": "rentPayer",
          "writable": true,
          "relations": [
            "round"
          ]
        }
      ],
      "args": []
    },
    {
      "name": "createRound",
      "discriminator": [
        229,
        218,
        236,
        169,
        231,
        80,
        134,
        112
      ],
      "accounts": [
        {
          "name": "keeper",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "arg",
                "path": "mint"
              },
              {
                "kind": "arg",
                "path": "duration"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "arg",
                "path": "mint"
              },
              {
                "kind": "arg",
                "path": "duration"
              },
              {
                "kind": "account",
                "path": "market.next_round_id",
                "account": "market"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "mint",
          "type": "pubkey"
        },
        {
          "name": "duration",
          "type": "i64"
        }
      ]
    },
    {
      "name": "expireEpoch",
      "discriminator": [
        62,
        0,
        93,
        101,
        17,
        210,
        169,
        64
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "epoch.id",
                "account": "boostEpoch"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "fundEpoch",
      "discriminator": [
        62,
        200,
        22,
        58,
        233,
        83,
        165,
        196
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "epoch.id",
                "account": "boostEpoch"
              }
            ]
          }
        },
        {
          "name": "boostWig",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  119,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "const",
                "value": [
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0,
                  0
                ]
              }
            ]
          }
        },
        {
          "name": "wigMint"
        },
        {
          "name": "program",
          "docs": [
            "Only the upgrade authority can initialize, so nobody can front-run setup."
          ],
          "address": "CiXw9CqqPbbaS5B4ArvhC6yzfHeS4UbsBPvyq1rxPvWN"
        },
        {
          "name": "programData"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "keeper",
          "type": "pubkey"
        },
        {
          "name": "minRisk",
          "type": "u8"
        },
        {
          "name": "maxRisk",
          "type": "u8"
        }
      ]
    },
    {
      "name": "initStaking",
      "discriminator": [
        42,
        18,
        242,
        224,
        66,
        32,
        122,
        8
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "wigMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "boostWig",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  119,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "lockRound",
      "discriminator": [
        68,
        124,
        43,
        230,
        30,
        44,
        248,
        227
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  114,
                  107,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round.mint",
                "account": "round"
              },
              {
                "kind": "account",
                "path": "round.duration",
                "account": "round"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "startPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "placeCall",
      "discriminator": [
        11,
        8,
        17,
        8,
        195,
        166,
        211,
        69
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ]
          }
        },
        {
          "name": "position",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  111,
                  115,
                  105,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "round"
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "userStake",
          "docs": [
            "Leave out to call without boost."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "side",
          "type": {
            "defined": {
              "name": "side"
            }
          }
        },
        {
          "name": "stake",
          "type": "u64"
        },
        {
          "name": "risk",
          "type": "u8"
        }
      ]
    },
    {
      "name": "releaseCapacity",
      "discriminator": [
        26,
        222,
        230,
        255,
        18,
        21,
        204,
        130
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "position",
          "writable": true
        },
        {
          "name": "round"
        },
        {
          "name": "userStake",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "position.user",
                "account": "position"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "requestUnstake",
      "discriminator": [
        44,
        154,
        110,
        253,
        160,
        202,
        54,
        34
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "userStake",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "setWigPrice",
      "discriminator": [
        171,
        201,
        180,
        245,
        197,
        99,
        29,
        251
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "price",
          "type": "u64"
        }
      ]
    },
    {
      "name": "settleRound",
      "discriminator": [
        40,
        101,
        18,
        1,
        31,
        129,
        52,
        77
      ],
      "accounts": [
        {
          "name": "keeper",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true
        },
        {
          "name": "boostVault",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "epoch",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  112,
                  111,
                  99,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "boost_vault.current_epoch",
                "account": "boostVault"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "endPrice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "stakeWig",
      "discriminator": [
        187,
        239,
        0,
        166,
        180,
        72,
        203,
        158
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "userStake",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "wigMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "userWig",
          "writable": true
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "sweepBoostSol",
      "discriminator": [
        138,
        88,
        68,
        175,
        236,
        204,
        16,
        120
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "boostVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  111,
                  111,
                  115,
                  116,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "destination",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "updateConfig",
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "newAdmin",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "newKeeper",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "minRisk",
          "type": {
            "option": "u8"
          }
        },
        {
          "name": "maxRisk",
          "type": {
            "option": "u8"
          }
        },
        {
          "name": "maxBoostPerEpoch",
          "type": {
            "option": "u64"
          }
        }
      ]
    },
    {
      "name": "withdrawWig",
      "discriminator": [
        191,
        21,
        20,
        107,
        82,
        42,
        245,
        221
      ],
      "accounts": [
        {
          "name": "user",
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "userStake",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "user"
              }
            ]
          }
        },
        {
          "name": "wigMint",
          "relations": [
            "config"
          ]
        },
        {
          "name": "userWig",
          "writable": true
        },
        {
          "name": "stakeVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  107,
                  101,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "boostClaim",
      "discriminator": [
        89,
        154,
        64,
        173,
        31,
        38,
        147,
        27
      ]
    },
    {
      "name": "boostEpoch",
      "discriminator": [
        160,
        122,
        188,
        63,
        225,
        114,
        194,
        102
      ]
    },
    {
      "name": "boostVault",
      "discriminator": [
        79,
        108,
        195,
        151,
        33,
        68,
        57,
        188
      ]
    },
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "market",
      "discriminator": [
        219,
        190,
        213,
        55,
        0,
        227,
        198,
        154
      ]
    },
    {
      "name": "position",
      "discriminator": [
        170,
        188,
        143,
        228,
        122,
        64,
        247,
        208
      ]
    },
    {
      "name": "round",
      "discriminator": [
        87,
        127,
        165,
        51,
        73,
        78,
        116,
        174
      ]
    },
    {
      "name": "roundVault",
      "discriminator": [
        143,
        169,
        210,
        32,
        221,
        123,
        199,
        119
      ]
    },
    {
      "name": "userStake",
      "discriminator": [
        102,
        53,
        163,
        107,
        9,
        138,
        87,
        153
      ]
    }
  ],
  "events": [
    {
      "name": "boostClaimed",
      "discriminator": [
        83,
        14,
        81,
        21,
        178,
        187,
        107,
        169
      ]
    },
    {
      "name": "callPlaced",
      "discriminator": [
        44,
        59,
        104,
        178,
        60,
        9,
        6,
        175
      ]
    },
    {
      "name": "claimed",
      "discriminator": [
        217,
        192,
        123,
        72,
        108,
        150,
        248,
        33
      ]
    },
    {
      "name": "epochFunded",
      "discriminator": [
        195,
        100,
        72,
        55,
        149,
        43,
        110,
        236
      ]
    },
    {
      "name": "roundCreated",
      "discriminator": [
        16,
        19,
        68,
        117,
        87,
        198,
        7,
        124
      ]
    },
    {
      "name": "roundFinal",
      "discriminator": [
        0,
        13,
        215,
        147,
        149,
        25,
        103,
        5
      ]
    },
    {
      "name": "roundLocked",
      "discriminator": [
        19,
        58,
        91,
        157,
        24,
        76,
        207,
        7
      ]
    },
    {
      "name": "unstakeRequested",
      "discriminator": [
        21,
        253,
        177,
        85,
        129,
        206,
        42,
        152
      ]
    },
    {
      "name": "wigStaked",
      "discriminator": [
        101,
        117,
        69,
        2,
        105,
        25,
        219,
        24
      ]
    },
    {
      "name": "wigWithdrawn",
      "discriminator": [
        195,
        191,
        57,
        141,
        240,
        93,
        39,
        172
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Signer is not allowed to do this"
    },
    {
      "code": 6001,
      "name": "mathOverflow",
      "msg": "Math overflow"
    },
    {
      "code": 6002,
      "name": "invalidDuration",
      "msg": "Duration must be 1h, 4h, 24h, 7d or 30d"
    },
    {
      "code": 6003,
      "name": "invalidRiskLimits",
      "msg": "Risk limits must be 5-100 in steps of 5, min <= max"
    },
    {
      "code": 6004,
      "name": "invalidRisk",
      "msg": "Risk must be within the limits, in steps of 5"
    },
    {
      "code": 6005,
      "name": "stakeTooSmall",
      "msg": "Stake is too small to put anything at risk"
    },
    {
      "code": 6006,
      "name": "roundAlreadyOpen",
      "msg": "A round is already taking calls for this token and expiry"
    },
    {
      "code": 6007,
      "name": "callsClosed",
      "msg": "Calls are closed for this round"
    },
    {
      "code": 6008,
      "name": "tooEarly",
      "msg": "Too early"
    },
    {
      "code": 6009,
      "name": "tooLate",
      "msg": "Too late"
    },
    {
      "code": 6010,
      "name": "wrongStatus",
      "msg": "Round is not in the right status"
    },
    {
      "code": 6011,
      "name": "oneSided",
      "msg": "One side has nothing at risk; cancel the round instead"
    },
    {
      "code": 6012,
      "name": "notCancellable",
      "msg": "Round cannot be cancelled"
    },
    {
      "code": 6013,
      "name": "invalidPrice",
      "msg": "Price must be greater than zero"
    },
    {
      "code": 6014,
      "name": "alreadyClaimed",
      "msg": "Already claimed"
    },
    {
      "code": 6015,
      "name": "claimPayoutFirst",
      "msg": "Claim the round payout first"
    },
    {
      "code": 6016,
      "name": "noBoost",
      "msg": "Position is not eligible for boost"
    },
    {
      "code": 6017,
      "name": "wrongEpochState",
      "msg": "Epoch is not in the right state"
    },
    {
      "code": 6018,
      "name": "boostExpired",
      "msg": "Boost claim window has ended"
    },
    {
      "code": 6019,
      "name": "payoutsOutstanding",
      "msg": "Round still owes payouts"
    },
    {
      "code": 6020,
      "name": "nothingToSweep",
      "msg": "There is no SOL to sweep"
    },
    {
      "code": 6021,
      "name": "insufficientVault",
      "msg": "Vault balance is too low"
    },
    {
      "code": 6022,
      "name": "notEnoughStaked",
      "msg": "You don't have that much $WIG staked"
    },
    {
      "code": 6023,
      "name": "capacityInUse",
      "msg": "Your open calls are using this $WIG. Wait for them to settle, or unstake less"
    },
    {
      "code": 6024,
      "name": "nothingToWithdraw",
      "msg": "Nothing is waiting to be withdrawn"
    },
    {
      "code": 6025,
      "name": "cooldownActive",
      "msg": "The 7 day unstaking cooldown isn't over yet"
    },
    {
      "code": 6026,
      "name": "missingStake",
      "msg": "Pass the user's stake account"
    },
    {
      "code": 6027,
      "name": "alreadyReleased",
      "msg": "Boost capacity was already released"
    },
    {
      "code": 6028,
      "name": "releaseCapacityFirst",
      "msg": "Release the position's boost capacity first"
    },
    {
      "code": 6029,
      "name": "boostCapReached",
      "msg": "You've reached the boost limit for this epoch"
    }
  ],
  "types": [
    {
      "name": "boostClaim",
      "docs": [
        "Boost one wallet has received from one epoch."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "epoch",
            "type": "u64"
          },
          {
            "name": "claimed",
            "docs": [
              "Lamport value of the boost received, priced at each claim."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "boostClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "epoch",
            "type": "u64"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "boostEpoch",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "startTs",
            "type": "i64"
          },
          {
            "name": "endTs",
            "type": "i64"
          },
          {
            "name": "totalAtRisk",
            "docs": [
              "At-risk of every position, winners and losers, in rounds settled this epoch."
            ],
            "type": "u64"
          },
          {
            "name": "winnerEligible",
            "docs": [
              "Upper bound on the eligible at-risk of winners."
            ],
            "type": "u64"
          },
          {
            "name": "pot",
            "docs": [
              "Raw $WIG, like `reserved` and `claimed`. The at-risk totals above are lamports."
            ],
            "type": "u64"
          },
          {
            "name": "reserved",
            "docs": [
              "The part of `pot` winners could claim. The rest never leaves the free balance."
            ],
            "type": "u64"
          },
          {
            "name": "claimed",
            "type": "u64"
          },
          {
            "name": "claimDeadline",
            "type": "i64"
          },
          {
            "name": "closed",
            "type": "bool"
          },
          {
            "name": "funded",
            "type": "bool"
          },
          {
            "name": "expired",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "boostVault",
      "docs": [
        "Bookkeeping for the boost pot. The $WIG itself is in the `boost_wig` token account.",
        "Rounding dust from rounds lands here as SOL."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "currentEpoch",
            "type": "u64"
          },
          {
            "name": "reserved",
            "docs": [
              "Raw $WIG set aside for funded epochs and not yet claimed or expired."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "callPlaced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "atRisk",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "claimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "payout",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "keeper",
            "type": "pubkey"
          },
          {
            "name": "wigMint",
            "type": "pubkey"
          },
          {
            "name": "wigPrice",
            "docs": [
              "Lamports per whole $WIG, scaled by WIG_PRICE_SCALE."
            ],
            "type": "u64"
          },
          {
            "name": "wigPriceUpdatedAt",
            "type": "i64"
          },
          {
            "name": "wigDecimals",
            "type": "u8"
          },
          {
            "name": "minRisk",
            "type": "u8"
          },
          {
            "name": "maxRisk",
            "type": "u8"
          },
          {
            "name": "priceSource",
            "type": {
              "defined": {
                "name": "priceSource"
              }
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "maxBoostPerEpoch",
            "docs": [
              "Most boost one wallet can receive per epoch: its value in lamports when claimed."
            ],
            "type": "u64"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                56
              ]
            }
          }
        ]
      }
    },
    {
      "name": "epochFunded",
      "docs": [
        "`pot` is raw $WIG, as is `amount` in BoostClaimed."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "epoch",
            "type": "u64"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "market",
      "docs": [
        "Per (mint, duration) counter. Guarantees only one round takes calls at a time."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "duration",
            "type": "i64"
          },
          {
            "name": "nextRoundId",
            "type": "u64"
          },
          {
            "name": "openRound",
            "type": {
              "option": "pubkey"
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "position",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "capacityReleased",
            "docs": [
              "True once this position no longer reserves staked $WIG. At a fixed offset for filtering."
            ],
            "type": "bool"
          },
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "atRisk",
            "type": "u64"
          },
          {
            "name": "eligibleAtRisk",
            "docs": [
              "min(at_risk, unused staked $WIG value) when the call was placed."
            ],
            "type": "u64"
          },
          {
            "name": "payout",
            "type": "u64"
          },
          {
            "name": "boostPaid",
            "docs": [
              "Raw $WIG."
            ],
            "type": "u64"
          },
          {
            "name": "boostEpoch",
            "docs": [
              "Set at claim if this position won."
            ],
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "placedTs",
            "type": "i64"
          },
          {
            "name": "side",
            "type": {
              "defined": {
                "name": "side"
              }
            }
          },
          {
            "name": "risk",
            "type": "u8"
          },
          {
            "name": "claimed",
            "type": "bool"
          },
          {
            "name": "boostClaimed",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "priceSource",
      "docs": [
        "Where round prices come from. Add a variant per oracle and handle it in `oracle.rs`."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "keeper"
          }
        ]
      }
    },
    {
      "name": "round",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "status",
            "docs": [
              "Kept at a fixed offset so clients can filter on it."
            ],
            "type": {
              "defined": {
                "name": "roundStatus"
              }
            }
          },
          {
            "name": "duration",
            "type": "i64"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "rentPayer",
            "type": "pubkey"
          },
          {
            "name": "openTs",
            "type": "i64"
          },
          {
            "name": "lockTs",
            "type": "i64"
          },
          {
            "name": "endTs",
            "type": "i64"
          },
          {
            "name": "settledTs",
            "type": "i64"
          },
          {
            "name": "startPrice",
            "docs": [
              "USD scaled by PRICE_SCALE. Zero until posted."
            ],
            "type": "u64"
          },
          {
            "name": "endPrice",
            "type": "u64"
          },
          {
            "name": "upStake",
            "type": "u64"
          },
          {
            "name": "downStake",
            "type": "u64"
          },
          {
            "name": "upAtRisk",
            "type": "u64"
          },
          {
            "name": "downAtRisk",
            "type": "u64"
          },
          {
            "name": "upEligible",
            "type": "u64"
          },
          {
            "name": "downEligible",
            "type": "u64"
          },
          {
            "name": "upCount",
            "type": "u32"
          },
          {
            "name": "downCount",
            "type": "u32"
          },
          {
            "name": "owed",
            "docs": [
              "Lamports of user funds still in the vault."
            ],
            "type": "u64"
          },
          {
            "name": "winnersClaimed",
            "type": "u32"
          },
          {
            "name": "winningsPaid",
            "docs": [
              "Sum of winnings paid so far, used to work out rounding dust."
            ],
            "type": "u64"
          },
          {
            "name": "boostEpoch",
            "docs": [
              "Boost epoch this round counted toward, once settled."
            ],
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "roundCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "duration",
            "type": "i64"
          },
          {
            "name": "id",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "roundFinal",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "roundStatus"
              }
            }
          },
          {
            "name": "endPrice",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "roundLocked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "round",
            "type": "pubkey"
          },
          {
            "name": "startPrice",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "roundStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "open"
          },
          {
            "name": "locked"
          },
          {
            "name": "upWon"
          },
          {
            "name": "downWon"
          },
          {
            "name": "flat"
          },
          {
            "name": "cancelled"
          }
        ]
      }
    },
    {
      "name": "roundVault",
      "docs": [
        "Holds the stakes of one round."
      ],
      "type": {
        "kind": "struct",
        "fields": []
      }
    },
    {
      "name": "side",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "up"
          },
          {
            "name": "down"
          }
        ]
      }
    },
    {
      "name": "unstakeRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "unlockTs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "userStake",
      "docs": [
        "One wallet's staked $WIG."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "docs": [
              "Raw $WIG that counts toward boost."
            ],
            "type": "u64"
          },
          {
            "name": "pending",
            "docs": [
              "Raw $WIG in cooldown. Counts toward nothing."
            ],
            "type": "u64"
          },
          {
            "name": "unlockTs",
            "type": "i64"
          },
          {
            "name": "capacityUsed",
            "docs": [
              "Lamports of eligible at-risk reserved by open positions."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "wigStaked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "wigWithdrawn",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "boostClaimSeed",
      "type": "bytes",
      "value": "[98, 111, 111, 115, 116, 95, 99, 108, 97, 105, 109]"
    },
    {
      "name": "boostClaimWindow",
      "docs": [
        "How long winners can claim boost after an epoch is funded."
      ],
      "type": "i64",
      "value": "604800"
    },
    {
      "name": "boostVaultSeed",
      "type": "bytes",
      "value": "[98, 111, 111, 115, 116, 95, 118, 97, 117, 108, 116]"
    },
    {
      "name": "boostWigSeed",
      "type": "bytes",
      "value": "[98, 111, 111, 115, 116, 95, 119, 105, 103]"
    },
    {
      "name": "configSeed",
      "type": "bytes",
      "value": "[99, 111, 110, 102, 105, 103]"
    },
    {
      "name": "epochSeed",
      "type": "bytes",
      "value": "[101, 112, 111, 99, 104]"
    },
    {
      "name": "marketSeed",
      "type": "bytes",
      "value": "[109, 97, 114, 107, 101, 116]"
    },
    {
      "name": "positionSeed",
      "type": "bytes",
      "value": "[112, 111, 115, 105, 116, 105, 111, 110]"
    },
    {
      "name": "roundSeed",
      "type": "bytes",
      "value": "[114, 111, 117, 110, 100]"
    },
    {
      "name": "stakeSeed",
      "type": "bytes",
      "value": "[115, 116, 97, 107, 101]"
    },
    {
      "name": "stakeVaultSeed",
      "type": "bytes",
      "value": "[115, 116, 97, 107, 101, 95, 118, 97, 117, 108, 116]"
    },
    {
      "name": "vaultSeed",
      "type": "bytes",
      "value": "[118, 97, 117, 108, 116]"
    },
    {
      "name": "wigPriceScale",
      "docs": [
        "`Config::wig_price` is lamports per whole $WIG, scaled by 1e6."
      ],
      "type": "u64",
      "value": "1000000"
    }
  ]
};
