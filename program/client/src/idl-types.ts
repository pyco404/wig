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
            "call"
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
          "name": "call",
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
      "name": "closeCall",
      "discriminator": [
        117,
        97,
        120,
        252,
        217,
        142,
        7,
        207
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "relations": [
            "call"
          ]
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
      "name": "closeLegacy",
      "discriminator": [
        119,
        17,
        150,
        2,
        226,
        13,
        36,
        75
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
          "name": "target",
          "writable": true
        },
        {
          "name": "destination",
          "writable": true
        },
        {
          "name": "round",
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "deposit",
      "docs": [
        "Fund vault. Admin only."
      ],
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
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
      "args": [
        {
          "name": "amount",
          "type": "u64"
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
      "name": "fundBoost",
      "docs": [
        "Fund boost with $WIG. Admin only."
      ],
      "discriminator": [
        42,
        54,
        49,
        172,
        89,
        223,
        51,
        129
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
          "name": "adminWig",
          "docs": [
            "The admin's own $WIG."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram"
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
      "name": "initHouse",
      "discriminator": [
        179,
        199,
        91,
        87,
        163,
        192,
        163,
        183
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "exposure",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  112,
                  111,
                  115,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "call",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  97,
                  108,
                  108
                ]
              },
              {
                "kind": "account",
                "path": "user"
              },
              {
                "kind": "arg",
                "path": "nonce"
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
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        }
      ]
    },
    {
      "name": "refundStaleCall",
      "discriminator": [
        165,
        180,
        206,
        255,
        129,
        249,
        142,
        38
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "exposure",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  112,
                  111,
                  115,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "call.mint",
                "account": "call"
              }
            ]
          }
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "relations": [
            "call"
          ]
        },
        {
          "name": "holding",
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
                "path": "call.user",
                "account": "call"
              }
            ]
          }
        }
      ],
      "args": []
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
          "name": "call",
          "writable": true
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
                "path": "call.user",
                "account": "call"
              }
            ]
          }
        },
        {
          "name": "epoch",
          "docs": [
            "The epoch the call's hit counts in."
          ],
          "optional": true,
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
      "name": "settleCall",
      "discriminator": [
        58,
        230,
        6,
        58,
        104,
        245,
        154,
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
                ]
              }
            ]
          }
        },
        {
          "name": "exposure",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  112,
                  111,
                  115,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "call.mint",
                "account": "call"
              }
            ]
          }
        },
        {
          "name": "call",
          "writable": true
        },
        {
          "name": "user",
          "writable": true,
          "relations": [
            "call"
          ]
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
          "docs": [
            "The current boost epoch: a hit counts towards it."
          ],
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
          "name": "holding",
          "docs": [
            "Needed while the call reserves $WIG."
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
                "path": "call.user",
                "account": "call"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": {
            "defined": {
              "name": "outcome"
            }
          }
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
            "The admin."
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
          "name": "distributor",
          "type": {
            "option": "pubkey"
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
      "name": "updateHouse",
      "discriminator": [
        13,
        153,
        166,
        250,
        48,
        39,
        227,
        200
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "houseParams"
            }
          }
        }
      ]
    },
    {
      "name": "withdraw",
      "docs": [
        "Withdraw from vault, up to the free balance. Admin only."
      ],
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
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
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101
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
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "withdrawBoost",
      "docs": [
        "Withdraw $WIG from boost, up to what isn't promised to winners. Admin only."
      ],
      "discriminator": [
        59,
        112,
        8,
        129,
        56,
        85,
        199,
        198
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
          "name": "destination",
          "docs": [
            "Any $WIG account: the admin picks whose."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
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
      "name": "call",
      "discriminator": [
        62,
        231,
        169,
        58,
        154,
        150,
        83,
        196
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
      "name": "exposure",
      "discriminator": [
        248,
        75,
        204,
        21,
        92,
        251,
        197,
        147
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
      "name": "house",
      "discriminator": [
        21,
        145,
        94,
        109,
        254,
        199,
        210,
        151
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
      "name": "callSettled",
      "discriminator": [
        240,
        201,
        54,
        197,
        132,
        33,
        150,
        213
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
      "name": "treasuryMoved",
      "discriminator": [
        111,
        230,
        59,
        244,
        40,
        162,
        27,
        123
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
      "name": "invalidRiskLimits",
      "msg": "Risk limits must be 5-100 in steps of 5, min <= max"
    },
    {
      "code": 6003,
      "name": "invalidRisk",
      "msg": "Risk must be within the limits, in steps of 5"
    },
    {
      "code": 6004,
      "name": "stakeTooSmall",
      "msg": "Stake is too small to put anything at risk"
    },
    {
      "code": 6005,
      "name": "tooEarly",
      "msg": "Too early"
    },
    {
      "code": 6006,
      "name": "tooLate",
      "msg": "Too late"
    },
    {
      "code": 6007,
      "name": "invalidPrice",
      "msg": "Price must be greater than zero"
    },
    {
      "code": 6008,
      "name": "alreadyClaimed",
      "msg": "Already claimed"
    },
    {
      "code": 6009,
      "name": "noBoost",
      "msg": "Not eligible for boost"
    },
    {
      "code": 6010,
      "name": "wrongEpochState",
      "msg": "Epoch is not in the right state"
    },
    {
      "code": 6011,
      "name": "boostExpired",
      "msg": "Boost claim window has ended"
    },
    {
      "code": 6012,
      "name": "nothingToSweep",
      "msg": "There is no SOL to sweep"
    },
    {
      "code": 6013,
      "name": "insufficientVault",
      "msg": "Vault balance is too low"
    },
    {
      "code": 6014,
      "name": "missingMint",
      "msg": "Pass the $WIG mint along with the holding"
    },
    {
      "code": 6015,
      "name": "missingHolding",
      "msg": "Pass the user's holding account"
    },
    {
      "code": 6016,
      "name": "holdingInUse",
      "msg": "Open calls still use this holding"
    },
    {
      "code": 6017,
      "name": "alreadyReleased",
      "msg": "Boost capacity was already released"
    },
    {
      "code": 6018,
      "name": "releaseCapacityFirst",
      "msg": "Release the call's boost capacity first"
    },
    {
      "code": 6019,
      "name": "boostPending",
      "msg": "This win's boost can still be claimed"
    },
    {
      "code": 6020,
      "name": "boostCapReached",
      "msg": "You've reached the boost limit for this epoch"
    },
    {
      "code": 6021,
      "name": "invalidTiers",
      "msg": "Boost tiers must rise from above 0%, with multipliers from 1x to 2x"
    },
    {
      "code": 6022,
      "name": "invalidBoostRatio",
      "msg": "The boost limit per win must be above zero"
    },
    {
      "code": 6023,
      "name": "missingQuote",
      "msg": "Place the call with a quote signed by the keeper, in the instruction just before it"
    },
    {
      "code": 6024,
      "name": "badQuote",
      "msg": "The quote doesn't match this call or wasn't signed by the keeper"
    },
    {
      "code": 6025,
      "name": "quoteExpired",
      "msg": "The quote has expired; get a new one"
    },
    {
      "code": 6026,
      "name": "invalidDuration",
      "msg": "Calls can run for 1, 2, 4, 6, 12 or 24 hours"
    },
    {
      "code": 6027,
      "name": "invalidTarget",
      "msg": "The target must be above the price for Up and below it for Down"
    },
    {
      "code": 6028,
      "name": "multiplierTooHigh",
      "msg": "The multiplier is above the vault's limit"
    },
    {
      "code": 6029,
      "name": "payoutTooLarge",
      "msg": "The vault can't take a call this big right now"
    },
    {
      "code": 6030,
      "name": "tokenLimit",
      "msg": "The vault already stands to pay too much on this token"
    },
    {
      "code": 6031,
      "name": "vaultLimit",
      "msg": "The vault already stands to pay too much on open calls"
    },
    {
      "code": 6032,
      "name": "dailyLimit",
      "msg": "This token's payouts for today have reached their limit"
    },
    {
      "code": 6033,
      "name": "pumpLimit",
      "msg": "Too big for this token's pool: it would be cheap to move the price to the target"
    },
    {
      "code": 6034,
      "name": "paused",
      "msg": "Calls are paused"
    },
    {
      "code": 6035,
      "name": "notOpen",
      "msg": "This call isn't open"
    },
    {
      "code": 6036,
      "name": "stillOpen",
      "msg": "This call is still open"
    },
    {
      "code": 6037,
      "name": "invalidParams",
      "msg": "The vault limits must be above zero and within their maximums"
    },
    {
      "code": 6038,
      "name": "wouldUnderfund",
      "msg": "That would leave the vault unable to cover its open calls"
    },
    {
      "code": 6039,
      "name": "notLegacy",
      "msg": "Not a leftover account from rounds, or it still holds funds"
    },
    {
      "code": 6040,
      "name": "zeroAmount",
      "msg": "The amount must be above zero"
    },
    {
      "code": 6041,
      "name": "boostPromised",
      "msg": "That $WIG is promised to winners who haven't claimed yet"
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
              "What every call that hit this epoch paid. Lamports."
            ],
            "type": "u64"
          },
          {
            "name": "totalWeight",
            "docs": [
              "The same for callers who hold $WIG, capped at the value they reserved, times their boost multipliers.",
              "The pot is shared by this."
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
        "Bookkeeping for the boost pot. The $WIG itself is in the `boost_wig` token account."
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
      "name": "call",
      "docs": [
        "One caller's call. The terms were quoted by the keeper and can't change after it's placed."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "status",
            "docs": [
              "Kept at fixed offsets so clients can filter on them: 40 and 41."
            ],
            "type": {
              "defined": {
                "name": "callStatus"
              }
            }
          },
          {
            "name": "capacityReleased",
            "docs": [
              "True once this call no longer reserves any of the wallet's $WIG."
            ],
            "type": "bool"
          },
          {
            "name": "mint",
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
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "entryPrice",
            "docs": [
              "USD scaled by PRICE_SCALE."
            ],
            "type": "u64"
          },
          {
            "name": "targetPrice",
            "type": "u64"
          },
          {
            "name": "placedTs",
            "type": "i64"
          },
          {
            "name": "deadlineTs",
            "type": "i64"
          },
          {
            "name": "settledTs",
            "type": "i64"
          },
          {
            "name": "hitTs",
            "docs": [
              "When the target was reached. Zero unless it hit."
            ],
            "type": "i64"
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
            "name": "risk",
            "type": "u8"
          },
          {
            "name": "multiplierBps",
            "docs": [
              "10_000 is 1x."
            ],
            "type": "u32"
          },
          {
            "name": "chanceBps",
            "docs": [
              "The chance shown when quoted, in basis points."
            ],
            "type": "u16"
          },
          {
            "name": "payout",
            "docs": [
              "At-risk × multiplier: what a hit pays on top of the stake that wasn't at risk."
            ],
            "type": "u64"
          },
          {
            "name": "paid",
            "docs": [
              "What the caller received at settlement."
            ],
            "type": "u64"
          },
          {
            "name": "eligible",
            "docs": [
              "Lamports of the wallet's $WIG value this call reserves. Zero means no boost."
            ],
            "type": "u64"
          },
          {
            "name": "multiplierPct",
            "docs": [
              "Boost multiplier in percent when the call was placed. A later rise doesn't count."
            ],
            "type": "u8"
          },
          {
            "name": "boostEpoch",
            "type": {
              "option": "u64"
            }
          },
          {
            "name": "boostClaimed",
            "type": "bool"
          },
          {
            "name": "boostPaid",
            "docs": [
              "Raw $WIG."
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
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "mint",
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
            "name": "entryPrice",
            "type": "u64"
          },
          {
            "name": "targetPrice",
            "type": "u64"
          },
          {
            "name": "deadlineTs",
            "type": "i64"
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
            "name": "multiplierBps",
            "type": "u32"
          },
          {
            "name": "nonce",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "callSettled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "call",
            "type": "pubkey"
          },
          {
            "name": "user",
            "type": "pubkey"
          },
          {
            "name": "status",
            "type": {
              "defined": {
                "name": "callStatus"
              }
            }
          },
          {
            "name": "paid",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "callStatus",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "open"
          },
          {
            "name": "hit"
          },
          {
            "name": "miss"
          },
          {
            "name": "refunded"
          },
          {
            "name": "void"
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
            "docs": [
              "Risk limits for calls, in percent of the stake."
            ],
            "type": "u8"
          },
          {
            "name": "maxRisk",
            "type": "u8"
          },
          {
            "name": "unusedPriceSource",
            "docs": [
              "Unused since calls replaced rounds. Kept so the account keeps its layout."
            ],
            "type": "u8"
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
            "name": "unusedWinFeeBps",
            "docs": [
              "Unused since calls replaced rounds."
            ],
            "type": "u16"
          },
          {
            "name": "distributor",
            "docs": [
              "Unused since the admin funds the boost pot by hand."
            ],
            "type": "pubkey"
          },
          {
            "name": "unusedMoveCaps",
            "docs": [
              "Unused since calls replaced rounds."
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
              "Most boost one call can receive: its value when claimed, in basis points of the call's payout."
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
      "name": "exposure",
      "docs": [
        "Per token: what the vault stands to pay on it."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "openLiability",
            "type": "u64"
          },
          {
            "name": "day",
            "docs": [
              "UTC day number that `paid_today` is for."
            ],
            "type": "i64"
          },
          {
            "name": "paidToday",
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
      "name": "house",
      "docs": [
        "The protocol's side of every call. Its SOL is this account's own balance: stakes of open calls, plus the vault's",
        "capital, plus rent."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "params",
            "type": {
              "defined": {
                "name": "houseParams"
              }
            }
          },
          {
            "name": "openStake",
            "docs": [
              "Stakes of open calls. Not the vault's: each is paid back in part or in full."
            ],
            "type": "u64"
          },
          {
            "name": "openLiability",
            "docs": [
              "What open calls would pay if they all hit: the sum of at-risk × multiplier."
            ],
            "type": "u64"
          },
          {
            "name": "peaks",
            "docs": [
              "Highest open liability in each of the last five weeks, by week number modulo 5."
            ],
            "type": {
              "array": [
                "u64",
                5
              ]
            }
          },
          {
            "name": "peakWeek",
            "docs": [
              "The week the newest entry in `peaks` belongs to."
            ],
            "type": "i64"
          },
          {
            "name": "lastSweepTs",
            "docs": [
              "Unused since surplus sweeps were removed: the admin moves the treasury by hand."
            ],
            "type": "i64"
          },
          {
            "name": "calls",
            "docs": [
              "All-time, over settled calls."
            ],
            "type": "u64"
          },
          {
            "name": "hits",
            "type": "u64"
          },
          {
            "name": "totalKept",
            "docs": [
              "At-risk kept from calls that missed."
            ],
            "type": "u64"
          },
          {
            "name": "totalPaid",
            "docs": [
              "Payouts to calls that hit, and the at-risk of those calls, which was part of them."
            ],
            "type": "u64"
          },
          {
            "name": "totalHitAtRisk",
            "type": "u64"
          },
          {
            "name": "totalSwept",
            "docs": [
              "Sent to the boost vault by the surplus sweeps of earlier versions."
            ],
            "type": "u64"
          },
          {
            "name": "deposited",
            "type": "u64"
          },
          {
            "name": "withdrawn",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "houseParams",
      "docs": [
        "Limits are in basis points of the vault's capital: its balance less rent and the stakes of open calls."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "maxMultiplierBps",
            "docs": [
              "10_000 is 1x."
            ],
            "type": "u32"
          },
          {
            "name": "maxPayoutBps",
            "type": "u16"
          },
          {
            "name": "maxTokenOpenBps",
            "type": "u16"
          },
          {
            "name": "maxTotalOpenBps",
            "type": "u16"
          },
          {
            "name": "maxTokenDailyBps",
            "docs": [
              "Per token per UTC day: what was paid out plus what is still open."
            ],
            "type": "u16"
          },
          {
            "name": "minReserve",
            "docs": [
              "The reserve target is the larger of this and `reserve_multiple_pct` of the 5-week peak open liability."
            ],
            "type": "u64"
          },
          {
            "name": "reserveMultiplePct",
            "type": "u16"
          },
          {
            "name": "surplusShareBps",
            "docs": [
              "Unused since surplus sweeps were removed."
            ],
            "type": "u16"
          },
          {
            "name": "sweepInterval",
            "type": "i64"
          },
          {
            "name": "minHitDelay",
            "docs": [
              "A hit only counts this long after the call was placed."
            ],
            "type": "i64"
          },
          {
            "name": "settleGrace",
            "docs": [
              "If the keeper hasn't settled a call this long after its deadline, the caller can take a full refund."
            ],
            "type": "i64"
          },
          {
            "name": "paused",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "outcome",
      "docs": [
        "How the keeper found a call ended."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "hit",
            "fields": [
              {
                "name": "hitTs",
                "type": "i64"
              }
            ]
          },
          {
            "name": "miss"
          },
          {
            "name": "refund"
          },
          {
            "name": "void"
          }
        ]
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
      "name": "treasuryAction",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "fundVault"
          },
          {
            "name": "withdrawVault"
          },
          {
            "name": "fundBoost"
          },
          {
            "name": "withdrawBoost"
          }
        ]
      }
    },
    {
      "name": "treasuryMoved",
      "docs": [
        "Every admin move of the treasury. The vault's amounts are lamports, the boost pot's raw $WIG. `counterparty` is who",
        "paid in (the admin) or who received. `balance` and `free` are after the move: the vault's capital (less rent and open",
        "stakes) and what of it is above the open liability; the pot's $WIG and what of it isn't promised to winners."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "action",
            "type": {
              "defined": {
                "name": "treasuryAction"
              }
            }
          },
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "counterparty",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "balance",
            "type": "u64"
          },
          {
            "name": "free",
            "type": "u64"
          },
          {
            "name": "ts",
            "type": "i64"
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
      "name": "callSeed",
      "type": "bytes",
      "value": "[99, 97, 108, 108]"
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
      "name": "exposureSeed",
      "type": "bytes",
      "value": "[101, 120, 112, 111, 115, 117, 114, 101]"
    },
    {
      "name": "holdingSeed",
      "type": "bytes",
      "value": "[104, 111, 108, 100, 105, 110, 103]"
    },
    {
      "name": "houseSeed",
      "type": "bytes",
      "value": "[104, 111, 117, 115, 101]"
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
      "name": "maxQuoteTtl",
      "docs": [
        "A quote is good for this long, at most."
      ],
      "type": "i64",
      "value": "60"
    },
    {
      "name": "multiplierOne",
      "docs": [
        "Multipliers are in basis points of 1x."
      ],
      "type": "u32",
      "value": "10000"
    },
    {
      "name": "quoteDomain",
      "docs": [
        "Signed quotes start with this, so a signature over anything else can't pass for one."
      ],
      "type": "bytes",
      "value": "[119, 105, 103, 58, 113, 117, 111, 116, 101, 58, 118, 49]"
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
