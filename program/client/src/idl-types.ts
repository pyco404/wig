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
          "name": "holding",
          "docs": [
            "Needed while the position reserves $WIG."
          ],
          "writable": true,
          "optional": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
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
          "name": "holding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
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
          "name": "userWig",
          "writable": true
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
      "name": "closeHolding",
      "discriminator": [
        215,
        60,
        1,
        110,
        4,
        89,
        212,
        141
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
          "name": "holding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "holding.user",
                "account": "holding"
              }
            ]
          }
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
          "docs": [
            "Approves the token, and pays for the market account, which is never closed."
          ],
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "payer",
          "docs": [
            "Pays the round's rent and gets it back when the round closes. The keeper, or the first caller."
          ],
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
        },
        {
          "name": "category",
          "type": {
            "defined": {
              "name": "category"
            }
          }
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
      "name": "initBoost",
      "discriminator": [
        140,
        233,
        33,
        94,
        132,
        90,
        194,
        143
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
          "name": "holding",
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
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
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
          "docs": [
            "Needed with a holding, to work out its share of all $WIG."
          ],
          "optional": true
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
          "name": "holding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "position.user",
                "account": "position"
              }
            ]
          }
        },
        {
          "name": "epoch",
          "docs": [
            "The epoch a winning round counts in. Only needed for winners."
          ],
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "setHolding",
      "discriminator": [
        185,
        232,
        101,
        241,
        240,
        45,
        6,
        173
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
          "name": "user"
        },
        {
          "name": "holding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  108,
                  100,
                  105,
                  110,
                  103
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
          "name": "signer",
          "docs": [
            "The distribution wallet, or the admin."
          ],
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
        },
        {
          "name": "winFeeBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "distributor",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "maxMoveBps",
          "type": {
            "option": {
              "array": [
                "u16",
                10
              ]
            }
          }
        },
        {
          "name": "boostTiers",
          "type": {
            "option": {
              "array": [
                {
                  "defined": {
                    "name": "boostTier"
                  }
                },
                3
              ]
            }
          }
        },
        {
          "name": "maxBoostRatioBps",
          "type": {
            "option": "u16"
          }
        }
      ]
    },
    {
      "name": "upgradeConfig",
      "discriminator": [
        129,
        185,
        25,
        221,
        96,
        63,
        251,
        97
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
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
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
      "name": "holding",
      "discriminator": [
        23,
        96,
        64,
        250,
        235,
        191,
        0,
        144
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
      "msg": "This kind of token doesn't get rounds of that length"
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
      "name": "missingMint",
      "msg": "Pass the $WIG mint along with the holding"
    },
    {
      "code": 6023,
      "name": "missingHolding",
      "msg": "Pass the user's holding account"
    },
    {
      "code": 6024,
      "name": "holdingInUse",
      "msg": "Open calls still use this holding"
    },
    {
      "code": 6025,
      "name": "alreadyReleased",
      "msg": "Boost capacity was already released"
    },
    {
      "code": 6026,
      "name": "releaseCapacityFirst",
      "msg": "Release the position's boost capacity first"
    },
    {
      "code": 6027,
      "name": "boostPending",
      "msg": "This win's boost can still be claimed"
    },
    {
      "code": 6028,
      "name": "boostCapReached",
      "msg": "You've reached the boost limit for this epoch"
    },
    {
      "code": 6029,
      "name": "feeTooHigh",
      "msg": "The win fee can be at most 3%"
    },
    {
      "code": 6030,
      "name": "invalidCap",
      "msg": "The move that wins the most must be set and above zero"
    },
    {
      "code": 6031,
      "name": "invalidTiers",
      "msg": "Boost tiers must rise from above 0%, with multipliers from 1x to 2x"
    },
    {
      "code": 6032,
      "name": "invalidBoostRatio",
      "msg": "The boost limit per win must be above zero"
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
            "name": "totalWin",
            "docs": [
              "What every winner in rounds settled this epoch won, before the win fee. Lamports."
            ],
            "type": "u64"
          },
          {
            "name": "totalWeight",
            "docs": [
              "The same for winners who hold $WIG, times their boost multipliers. The pot is shared by this."
            ],
            "type": "u64"
          },
          {
            "name": "pot",
            "docs": [
              "Raw $WIG, like `reserved` and `claimed`."
            ],
            "type": "u64"
          },
          {
            "name": "reserved",
            "docs": [
              "The part of `pot` set aside for winners: all of it, or nothing if no winner holds $WIG."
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
      "name": "boostTier",
      "docs": [
        "Wallets holding at least `min_bps` of all $WIG have their boost weight multiplied by `multiplier_pct` / 100."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "minBps",
            "type": "u16"
          },
          {
            "name": "multiplierPct",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "boostVault",
      "docs": [
        "Bookkeeping for the boost pot. The $WIG itself is in the `boost_wig` token account.",
        "Win fees and rounding dust from rounds land here as SOL."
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
      "name": "category",
      "docs": [
        "Decides which expiries a token gets and how far its price has to go for the most. The keeper vouches for it."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "new"
          },
          {
            "name": "established"
          },
          {
            "name": "majors"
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
          },
          {
            "name": "winFee",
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
            "name": "winFeeBps",
            "docs": [
              "Taken from winnings and paid to the boost vault. Each round keeps the value it opened with."
            ],
            "type": "u16"
          },
          {
            "name": "distributor",
            "docs": [
              "Swaps the boost vault's SOL to $WIG each epoch. May sweep that SOL, and nothing else."
            ],
            "type": "pubkey"
          },
          {
            "name": "maxMoveBps",
            "docs": [
              "The Up move that wins the most, for each kind of token and expiry, in basis points and in the order of `CAPS`.",
              "Each round keeps the value it opened with."
            ],
            "type": {
              "array": [
                "u16",
                10
              ]
            }
          },
          {
            "name": "boostTiers",
            "docs": [
              "Lowest first. A wallet's multiplier is that of the highest tier it reaches."
            ],
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "boostTier"
                  }
                },
                3
              ]
            }
          },
          {
            "name": "maxBoostRatioBps",
            "docs": [
              "Most boost one position can receive: its value when claimed, in basis points of the SOL the position won."
            ],
            "type": "u16"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                30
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
      "name": "holding",
      "docs": [
        "What one wallet's $WIG counts for. The $WIG itself never leaves the wallet."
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
              "Lowest raw $WIG balance over the last 24 hours, posted by the keeper."
            ],
            "type": "u64"
          },
          {
            "name": "capacityUsed",
            "docs": [
              "Lamports of its value reserved by open calls and by wins whose boost is still to come."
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
              "True once this position no longer reserves any of the wallet's $WIG. At a fixed offset for filtering."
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
            "name": "eligible",
            "docs": [
              "Lamports of the wallet's $WIG value this position reserves. Up to its at-risk while the round runs, and up to",
              "its gross win once a win is claimed. Zero means no boost."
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
          },
          {
            "name": "multiplierPct",
            "docs": [
              "Boost multiplier in percent when the call was placed. A later rise doesn't count."
            ],
            "type": "u8"
          },
          {
            "name": "win",
            "docs": [
              "Lamports won, before the win fee. Set at claim."
            ],
            "type": "u64"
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
            "name": "upWeight",
            "docs": [
              "At-risk times boost multiplier, summed over the callers who hold $WIG."
            ],
            "type": "u64"
          },
          {
            "name": "downWeight",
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
            "name": "maxMoveBps",
            "docs": [
              "From `Config::max_move_bps` when the round opened, so the terms can't change after people have called.",
              "Zero for rounds from before winnings depended on the move. Those are refunded."
            ],
            "type": "u16"
          },
          {
            "name": "reserved",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "losersSettled",
            "docs": [
              "At-risk of the losers who have claimed. With `winners_settled`, tells how much of the pot is accounted for."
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
          },
          {
            "name": "winFeeBps",
            "docs": [
              "`Config::win_fee_bps` when the round opened."
            ],
            "type": "u16"
          },
          {
            "name": "winnersSettled",
            "docs": [
              "At-risk of the winners who have claimed. Last, so unsettled rounds from before it existed read as zero."
            ],
            "type": "u64"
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
      "name": "defaultWinFeeBps",
      "docs": [
        "Share of a winner's winnings that goes to the boost vault, in basis points: 1%."
      ],
      "type": "u16",
      "value": "100"
    },
    {
      "name": "epochSeed",
      "type": "bytes",
      "value": "[101, 112, 111, 99, 104]"
    },
    {
      "name": "holdingSeed",
      "type": "bytes",
      "value": "[104, 111, 108, 100, 105, 110, 103]"
    },
    {
      "name": "marketSeed",
      "type": "bytes",
      "value": "[109, 97, 114, 107, 101, 116]"
    },
    {
      "name": "maxMultiplierPct",
      "docs": [
        "No tier can go above 2x."
      ],
      "type": "u8",
      "value": "200"
    },
    {
      "name": "maxWinFeeBps",
      "docs": [
        "The admin can't set it above 3%."
      ],
      "type": "u16",
      "value": "300"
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
