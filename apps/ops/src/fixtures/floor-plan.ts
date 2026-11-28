import type { FloorPlanView } from "@stayfix/contracts";

import type { FixtureRoute } from "@/lib/fixture-api";

/**
 * The floor plan's fixtures: BER-KRZ-101's floors as the seed draws them (`data/floor_plans.json`,
 * the rooms worked out by the api), answered for any apartment's `/plan` so the Plan tab and the team
 * panel's Plan section draw under `VITE_FIXTURES=1` and in the design harness.
 */
const PLAN: FloorPlanView = {
 "code": "BER-KRZ-101",
 "floors": [
  {
   "id": "fp_ber_krz_101",
   "name": "Apartment · 1st floor",
   "scope": "unit",
   "order": 0,
   "shapes": {
    "size": [
     9,
     6
    ],
    "rooms": [
     {
      "id": "liv",
      "area": 15.4,
      "name": "Living + kitchen",
      "label": [
       2.95,
       3.2
      ],
      "polygon": [
       [
        -0.12,
        -0.12
       ],
       [
        4.5,
        -0.12
       ],
       [
        4.5,
        3.5
       ],
       [
        3,
        3.5
       ],
       [
        -0.12,
        3.5
       ]
      ]
     },
     {
      "id": "bd1",
      "area": 15.4,
      "name": "Bedroom 1",
      "label": [
       6,
       2.7
      ],
      "polygon": [
       [
        4.5,
        -0.12
       ],
       [
        9.12,
        -0.12
       ],
       [
        9.12,
        3.5
       ],
       [
        5.5,
        3.5
       ],
       [
        4.5,
        3.5
       ]
      ]
     },
     {
      "id": "bath",
      "area": 7.2,
      "name": "Bathroom",
      "label": [
       1.55,
       4.85
      ],
      "polygon": [
       [
        -0.12,
        6.12
       ],
       [
        -0.12,
        3.5
       ],
       [
        3,
        3.5
       ],
       [
        3,
        6.12
       ]
      ]
     },
     {
      "id": "hall",
      "area": 5.9,
      "name": "Hallway",
      "label": [
       4.3,
       4.75
      ],
      "polygon": [
       [
        3,
        6.12
       ],
       [
        3,
        3.5
       ],
       [
        4.5,
        3.5
       ],
       [
        5.5,
        3.5
       ],
       [
        5.5,
        6.12
       ]
      ]
     },
     {
      "id": "bd2",
      "area": 8.5,
      "name": "Bedroom 2",
      "label": [
       7.3,
       3.85
      ],
      "polygon": [
       [
        9.12,
        3.5
       ],
       [
        9.12,
        6.12
       ],
       [
        5.5,
        6.12
       ],
       [
        5.5,
        3.5
       ]
      ]
     }
    ],
    "walls": [
     {
      "id": "w_n",
      "to": [
       9.12,
       -0.12
      ],
      "from": [
       -0.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_e",
      "to": [
       9.12,
       6.12
      ],
      "from": [
       9.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_s",
      "to": [
       9.12,
       6.12
      ],
      "from": [
       -0.12,
       6.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_w",
      "to": [
       -0.12,
       6.12
      ],
      "from": [
       -0.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w1",
      "to": [
       4.5,
       3.5
      ],
      "from": [
       4.5,
       -0.12
      ],
      "thick": 0.1
     },
     {
      "id": "w2",
      "to": [
       9.12,
       3.5
      ],
      "from": [
       -0.12,
       3.5
      ],
      "thick": 0.1
     },
     {
      "id": "w3",
      "to": [
       3,
       6.12
      ],
      "from": [
       3,
       3.5
      ],
      "thick": 0.1
     },
     {
      "id": "w4",
      "to": [
       5.5,
       6.12
      ],
      "from": [
       5.5,
       3.5
      ],
      "thick": 0.1
     }
    ],
    "openings": [
     {
      "at": 3.87,
      "id": "d_in",
      "len": 0.9,
      "name": "Front door",
      "type": "door",
      "wall": "w_s",
      "hinge": "end",
      "opens": "left",
      "entrance": true
     },
     {
      "at": 3.57,
      "id": "d_liv",
      "len": 0.8,
      "type": "door",
      "wall": "w2",
      "hinge": "start",
      "opens": "left"
     },
     {
      "at": 4.72,
      "id": "d_bd1",
      "len": 0.8,
      "type": "door",
      "wall": "w2",
      "hinge": "end",
      "opens": "left"
     },
     {
      "at": 0.5,
      "id": "d_bath",
      "len": 0.8,
      "type": "door",
      "wall": "w3",
      "hinge": "start",
      "opens": "right"
     },
     {
      "at": 0.5,
      "id": "d_bd2",
      "len": 0.8,
      "type": "door",
      "wall": "w4",
      "hinge": "start",
      "opens": "left"
     },
     {
      "at": 0.92,
      "id": "win_5",
      "len": 1.5,
      "type": "window",
      "wall": "w_n"
     },
     {
      "at": 3.02,
      "id": "win_6",
      "len": 1.2,
      "type": "window",
      "wall": "w_n"
     },
     {
      "at": 1.32,
      "id": "win_7",
      "len": 1.3,
      "type": "window",
      "wall": "w_w"
     },
     {
      "at": 5.52,
      "id": "win_8",
      "len": 1.4,
      "type": "window",
      "wall": "w_n"
     },
     {
      "at": 7.42,
      "id": "win_9",
      "len": 1.2,
      "type": "window",
      "wall": "w_n"
     },
     {
      "at": 4.42,
      "id": "win_10",
      "len": 0.8,
      "type": "window",
      "wall": "w_w"
     },
     {
      "at": 4.22,
      "id": "win_11",
      "len": 1.2,
      "type": "window",
      "wall": "w_e"
     }
    ],
    "furniture": [
     {
      "h": 0.6,
      "w": 0.6,
      "x": 0,
      "y": 0,
      "id": "f_cup",
      "rot": 0,
      "name": "Tall cupboard",
      "type": "cupboard"
     },
     {
      "h": 0.6,
      "w": 1.8,
      "x": 0.6,
      "y": 0,
      "id": "f_ctr",
      "rot": 0,
      "name": "Kitchen counter",
      "type": "counter"
     },
     {
      "h": 0.5,
      "w": 0.66,
      "x": 0.72,
      "y": 0.05,
      "id": "f_sink",
      "rot": 0,
      "name": "Sink",
      "type": "sink"
     },
     {
      "h": 0.5,
      "w": 0.6,
      "x": 1.65,
      "y": 0.05,
      "id": "f_hob",
      "rot": 0,
      "name": "Hob",
      "type": "hob"
     },
     {
      "h": 0.65,
      "w": 0.6,
      "x": 2.4,
      "y": 0,
      "id": "f_fridge",
      "rot": 0,
      "name": "Fridge",
      "type": "fridge"
     },
     {
      "h": 1.4,
      "w": 1.6,
      "x": 0.5,
      "y": 1.45,
      "id": "f_table",
      "rot": 0,
      "name": "Dining table",
      "type": "table"
     },
     {
      "h": 2.1,
      "w": 0.9,
      "x": 3.55,
      "y": 0.55,
      "id": "f_sofa",
      "rot": 90,
      "name": "Sofa",
      "type": "sofa"
     },
     {
      "h": 1.8,
      "w": 0.6,
      "x": 4.55,
      "y": 0.25,
      "id": "f_wr1",
      "rot": 270,
      "name": "Wardrobe",
      "type": "wardrobe"
     },
     {
      "h": 0.95,
      "w": 1.2,
      "x": 5.5,
      "y": 0,
      "id": "f_desk",
      "rot": 0,
      "name": "Desk",
      "type": "desk"
     },
     {
      "h": 1.6,
      "w": 2,
      "x": 7,
      "y": 0.9,
      "id": "f_bed1",
      "rot": 90,
      "name": "Double bed",
      "type": "bed2"
     },
     {
      "h": 0.48,
      "w": 0.6,
      "x": 0.25,
      "y": 3.55,
      "id": "f_basin",
      "rot": 0,
      "name": "Washbasin",
      "type": "basin"
     },
     {
      "h": 0.7,
      "w": 0.45,
      "x": 1.15,
      "y": 3.55,
      "id": "f_wc",
      "rot": 0,
      "name": "WC",
      "type": "wc"
     },
     {
      "h": 0.75,
      "w": 1.75,
      "x": 0,
      "y": 5.25,
      "id": "f_bath",
      "rot": 0,
      "name": "Bath",
      "type": "bath"
     },
     {
      "h": 0.6,
      "w": 0.6,
      "x": 2.35,
      "y": 5.35,
      "id": "f_wash",
      "rot": 0,
      "name": "Washing machine",
      "type": "washer"
     },
     {
      "h": 0.95,
      "w": 0.45,
      "x": 3.05,
      "y": 5,
      "id": "f_hcab",
      "rot": 270,
      "name": "Hallway cabinet",
      "type": "cabinet"
     },
     {
      "h": 0.38,
      "w": 0.65,
      "x": 4.8,
      "y": 5.62,
      "id": "f_shoe",
      "rot": 180,
      "name": "Shoe cabinet",
      "type": "cabinet"
     },
     {
      "h": 2,
      "w": 1.4,
      "x": 6.6,
      "y": 4,
      "id": "f_bed2",
      "rot": 180,
      "name": "Double bed",
      "type": "bed2"
     },
     {
      "h": 0.55,
      "w": 0.9,
      "x": 8.1,
      "y": 3.55,
      "id": "f_wr2",
      "rot": 0,
      "name": "Wardrobe",
      "type": "wardrobe"
     },
     {
      "h": 1.2,
      "w": 0.15,
      "x": 8.85,
      "y": 4.1,
      "id": "f_rad",
      "rot": 90,
      "name": "Radiator",
      "type": "radiator"
     }
    ]
   },
   "markers": [
    {
     "id": "mk_101_aid",
     "floorId": "fp_ber_krz_101",
     "kind": "first_aid",
     "name": "First aid kit",
     "x": 2.7,
     "y": 0.95,
     "anchor": {
      "rel": "on",
      "furnitureId": "f_fridge"
     },
     "note": "In the white box on top of the fridge.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_101_boiler",
     "floorId": "fp_ber_krz_101",
     "kind": "boiler",
     "name": "Boiler",
     "x": 0.3,
     "y": 0.32,
     "anchor": {
      "rel": "in",
      "furnitureId": "f_cup"
     },
     "note": "The pressure needle should be between 1 and 2 bar.",
     "photoId": null,
     "applianceKind": "boiler",
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_101_ext",
     "floorId": "fp_ber_krz_101",
     "kind": "fire_extinguisher",
     "name": "Fire extinguisher",
     "x": 3.64,
     "y": 5.75,
     "anchor": null,
     "note": "On the floor.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_101_fuse",
     "floorId": "fp_ber_krz_101",
     "kind": "fuse_box",
     "name": "Fuse box",
     "x": 5.12,
     "y": 5.3,
     "anchor": {
      "rel": "above",
      "furnitureId": "f_shoe"
     },
     "note": "White cover at head height. Switches up = on.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_101_heat",
     "floorId": "fp_ber_krz_101",
     "kind": "heating",
     "name": "Radiator bleed key",
     "x": 8.6,
     "y": 4.7,
     "anchor": {
      "rel": "next to",
      "furnitureId": "f_rad"
     },
     "note": "Taped under the windowsill.",
     "photoId": null,
     "applianceKind": "heating",
     "fileId": null,
     "visibility": "team",
     "aliases": []
    },
    {
     "id": "mk_101_key",
     "floorId": "fp_ber_krz_101",
     "kind": "spare_key",
     "name": "Spare key",
     "x": 3.28,
     "y": 5.75,
     "anchor": {
      "rel": "in",
      "furnitureId": "f_hcab"
     },
     "note": "Locked drawer, top.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "team",
     "aliases": []
    },
    {
     "id": "mk_101_router",
     "floorId": "fp_ber_krz_101",
     "kind": "router",
     "name": "Wi-Fi router",
     "x": 3.28,
     "y": 5.2,
     "anchor": {
      "rel": "on",
      "furnitureId": "f_hcab"
     },
     "note": "FRITZ!Box 7590. Unplug it for 10 seconds to restart it.",
     "photoId": null,
     "applianceKind": "router",
     "fileId": null,
     "visibility": "everyone",
     "aliases": [
      "fritz box"
     ]
    },
    {
     "id": "mk_101_wash",
     "floorId": "fp_ber_krz_101",
     "kind": "washing_machine",
     "name": "Washing machine",
     "x": 2.65,
     "y": 5.3,
     "anchor": null,
     "note": "Detergent is in the cabinet above it.",
     "photoId": null,
     "applianceKind": "washing_machine",
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_101_water",
     "floorId": "fp_ber_krz_101",
     "kind": "water_main",
     "name": "Water valve",
     "x": 0.55,
     "y": 3.85,
     "anchor": {
      "rel": "under",
      "furnitureId": "f_basin"
     },
     "note": "Red handle. Turn it clockwise to close it.",
     "photoId": null,
     "applianceKind": "water_main",
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    }
   ],
   "updatedAt": "2026-11-27T09:00:00.000Z",
   "updatedBy": "Jonas Becker"
  },
  {
   "id": "fp_ber_kreuz_yard",
   "name": "Courtyard · building",
   "scope": "building",
   "order": 1,
   "shapes": {
    "size": [
     9,
     6
    ],
    "rooms": [
     {
      "id": "cy",
      "area": 35.7,
      "name": "Courtyard",
      "label": [
       3,
       3.4
      ],
      "polygon": [
       [
        -0.12,
        -0.12
       ],
       [
        6,
        -0.12
       ],
       [
        6,
        2.5
       ],
       [
        6,
        4
       ],
       [
        6,
        6.12
       ],
       [
        -0.12,
        6.12
       ]
      ]
     },
     {
      "id": "stb",
      "area": 7.2,
      "name": "Staircase B",
      "label": [
       7.5,
       1.4
      ],
      "polygon": [
       [
        6,
        -0.12
       ],
       [
        9.12,
        -0.12
       ],
       [
        9.12,
        2.5
       ],
       [
        6,
        2.5
       ]
      ]
     },
     {
      "id": "bk",
      "area": 4.1,
      "name": "Bike room",
      "label": [
       7.5,
       3.35
      ],
      "polygon": [
       [
        9.12,
        2.5
       ],
       [
        9.12,
        4
       ],
       [
        6,
        4
       ],
       [
        6,
        2.5
       ]
      ]
     },
     {
      "id": "cl",
      "area": 5.8,
      "name": "Cellar",
      "label": [
       7.5,
       5.1
      ],
      "polygon": [
       [
        9.12,
        4
       ],
       [
        9.12,
        6.12
       ],
       [
        6,
        6.12
       ],
       [
        6,
        4
       ]
      ]
     }
    ],
    "walls": [
     {
      "id": "w_n",
      "to": [
       9.12,
       -0.12
      ],
      "from": [
       -0.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_e",
      "to": [
       9.12,
       6.12
      ],
      "from": [
       9.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_s",
      "to": [
       9.12,
       6.12
      ],
      "from": [
       -0.12,
       6.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "w_w",
      "to": [
       -0.12,
       6.12
      ],
      "from": [
       -0.12,
       -0.12
      ],
      "outer": true,
      "thick": 0.24
     },
     {
      "id": "y1",
      "to": [
       6,
       6.12
      ],
      "from": [
       6,
       -0.12
      ],
      "thick": 0.1
     },
     {
      "id": "y2",
      "to": [
       9.12,
       2.5
      ],
      "from": [
       6,
       2.5
      ],
      "thick": 0.1
     },
     {
      "id": "y3",
      "to": [
       9.12,
       4
      ],
      "from": [
       6,
       4
      ],
      "thick": 0.1
     }
    ],
    "openings": [
     {
      "at": 2.52,
      "id": "y_arch",
      "len": 1.2,
      "name": "Archway from the street",
      "type": "opening",
      "wall": "w_s",
      "entrance": true
     },
     {
      "at": 0.92,
      "id": "y_stb",
      "len": 1,
      "type": "door",
      "wall": "y1",
      "hinge": "start",
      "opens": "left"
     },
     {
      "at": 2.92,
      "id": "y_bk",
      "len": 0.9,
      "type": "door",
      "wall": "y1",
      "hinge": "start",
      "opens": "left"
     },
     {
      "at": 4.62,
      "id": "y_cl",
      "len": 0.9,
      "type": "door",
      "wall": "y1",
      "hinge": "start",
      "opens": "left"
     }
    ],
    "furniture": [
     {
      "h": 0.7,
      "w": 1.6,
      "x": 4.2,
      "y": 0.3,
      "id": "f_bins",
      "rot": 0,
      "name": "Bins",
      "type": "bins"
     },
     {
      "h": 0.5,
      "w": 2.2,
      "x": 6.6,
      "y": 2.6,
      "id": "f_racks",
      "rot": 0,
      "name": "Bike racks",
      "type": "racks"
     }
    ]
   },
   "markers": [
    {
     "id": "mk_kreuz_bike",
     "floorId": "fp_ber_kreuz_yard",
     "kind": "other",
     "name": "Bike room",
     "x": 7.6,
     "y": 3.6,
     "anchor": null,
     "note": "Open it with the apartment key.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "everyone",
     "aliases": [
      "bikes",
      "bicycle"
     ]
    },
    {
     "id": "mk_kreuz_bins",
     "floorId": "fp_ber_kreuz_yard",
     "kind": "bins",
     "name": "Bins",
     "x": 5,
     "y": 1.45,
     "anchor": {
      "rel": "next to",
      "furnitureId": "f_bins"
     },
     "note": "Yellow is for packaging, brown for food, grey for the rest.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "everyone",
     "aliases": []
    },
    {
     "id": "mk_kreuz_main",
     "floorId": "fp_ber_kreuz_yard",
     "kind": "water_main",
     "name": "Main water valve (building)",
     "x": 8.4,
     "y": 5.5,
     "anchor": null,
     "note": "Cellar room 3, locked. The caretaker has the key.",
     "photoId": null,
     "applianceKind": null,
     "fileId": null,
     "visibility": "team",
     "aliases": []
    }
   ],
   "updatedAt": "2026-11-27T09:00:00.000Z",
   "updatedBy": "Aylin Demir"
  }
 ]
};

export const fixtureRoutes: FixtureRoute[] = [{ path: /^\/apartments\/([^/]+)\/plan$/, handle: ([, code]) => ({ ...structuredClone(PLAN), code: code! }) }];
