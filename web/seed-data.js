// Migrated non-secret personal listening history & AI token counters from CLI (~/.config/garimpo/).
// Secrets (Spotify OAuth tokens and Gemini API keys) are NEVER stored here — they stay in browser localStorage.

export const DEFAULT_SPOTIFY_CLIENT_ID = "32ac42cd2c324ebb85cb675b7df48379";

export const SEED_HISTORY = {
  "items": {
    "offset::gmfu": {
      "title": "GMFU",
      "artist": "Offset",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T12:19:58.287Z"
    },
    "dfideliz::vai ser sempre nos": {
      "title": "Vai ser sempre nós",
      "artist": "Dfideliz",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T12:20:09.917Z"
    },
    "drake::habibti fomo": {
      "title": "HABIBTI (FOMO)",
      "artist": "Drake",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T12:20:11.628Z"
    },
    "aka rasta::zima": {
      "title": "ZIMA",
      "artist": "Aka Rasta",
      "year": "2022",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:20:27.087Z"
    },
    "aka rasta::astronauta mixtape": {
      "title": "Astronauta: Mixtape",
      "artist": "Aka Rasta",
      "year": "2017",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:28:45.776Z"
    },
    "recayd mob::calzone tapes 3": {
      "title": "Calzone Tapes 3",
      "artist": "Recayd Mob",
      "year": "2021",
      "status": "ignorado",
      "updatedAt": "2026-12-03T12:29:29.616Z"
    },
    "dfideliz::sou rock n roll": {
      "title": "Sou Rock N' Roll",
      "artist": "Dfideliz",
      "year": "2019",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:31:53.082Z"
    },
    "aka rasta::dualidade": {
      "title": "DUALIDADE",
      "artist": "Aka Rasta",
      "year": "2024",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:33:47.833Z"
    },
    "derek::vivencias do derek": {
      "title": "Vivências do Derek",
      "artist": "Derek",
      "year": "2024",
      "status": "ignorado",
      "updatedAt": "2026-12-03T12:39:44.246Z"
    },
    "migos::culture ii": {
      "title": "Culture II",
      "artist": "Migos",
      "year": "2018",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:39:50.570Z"
    },
    "sza::black panther the album music from and inspired by": {
      "title": "Black Panther The Album Music From And Inspired By",
      "artist": "SZA",
      "year": "2018",
      "status": "ouvido",
      "updatedAt": "2026-12-03T12:40:03.983Z"
    },
    "mustard::perfect ten": {
      "title": "Perfect Ten",
      "artist": "Mustard",
      "year": "2019",
      "status": "ouvido",
      "rating": 3,
      "updatedAt": "2026-12-03T13:05:42.109Z"
    },
    "21 savage::without warning": {
      "title": "Without Warning",
      "artist": "21 Savage",
      "year": "2017",
      "status": "ouvido",
      "rating": 5,
      "updatedAt": "2026-12-03T13:38:43.083Z"
    },
    "offset::without warning": {
      "title": "Without Warning",
      "artist": "Offset",
      "year": "2017",
      "status": "ouvido",
      "rating": 5,
      "updatedAt": "2026-12-03T13:39:06.344Z"
    },
    "shawn mendes::illuminate deluxe": {
      "title": "Illuminate (10th Anniversary Edition) Deluxe",
      "artist": "Shawn Mendes",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:39:13.770Z"
    },
    "jovem dex::twok26": {
      "title": "TwoK26!",
      "artist": "Jovem Dex",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:39:14.638Z"
    },
    "yuri redicopa::alem da putaria": {
      "title": "Além da Putaria",
      "artist": "Yuri Redicopa",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:39:16.359Z"
    },
    "recayd mob::calzone tapes vol 2": {
      "title": "Calzone Tapes, Vol. 2",
      "artist": "Recayd Mob",
      "year": "2018",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:39:21.464Z"
    },
    "recayd mob::calzone tapes vol 1": {
      "title": "Calzone Tapes, Vol.1",
      "artist": "Recayd Mob",
      "year": "2017",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:39:57.413Z"
    },
    "jovem dex::doubled": {
      "title": "DoubleD",
      "artist": "Jovem Dex",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:40:25.958Z"
    },
    "big sean::i decided": {
      "title": "I Decided.",
      "artist": "Big Sean",
      "year": "2017",
      "status": "ouvido",
      "rating": 1,
      "updatedAt": "2026-12-03T13:52:21.110Z"
    },
    "derek::doubled": {
      "title": "DoubleD",
      "artist": "Derek",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T13:53:09.794Z"
    },
    "wiz khalifa::cool": {
      "title": "Cool",
      "artist": "Wiz Khalifa",
      "year": "2026",
      "status": "ouvido",
      "rating": 4,
      "updatedAt": "2026-12-03T14:23:31.618Z"
    },
    "raffa moreira::beleza exotica": {
      "title": "Beleza Exótica",
      "artist": "Raffa Moreira",
      "year": "2023",
      "status": "ignorado",
      "updatedAt": "2026-12-03T14:27:22.883Z"
    },
    "derek::ar ano": {
      "title": "ARꓘANO",
      "artist": "Derek",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-03T14:27:27.949Z"
    },
    "four tet::new energy": {
      "title": "New Energy",
      "artist": "Four Tet",
      "year": "2017",
      "status": "ouvido",
      "rating": 1,
      "updatedAt": "2026-12-03T14:29:24.874Z"
    },
    "mc igu::aurelio": {
      "title": "Aurélio³",
      "artist": "MC Igu",
      "year": "2020",
      "status": "ouvido",
      "rating": 2,
      "updatedAt": "2026-12-03T14:49:23.069Z"
    },
    "metro boomin::without warning": {
      "title": "Without Warning",
      "artist": "Metro Boomin",
      "year": "2017",
      "status": "ouvido",
      "rating": 6,
      "updatedAt": "2026-12-03T19:21:23.955Z"
    },
    "jovem dex::etpm": {
      "title": "ÉTPM?!",
      "artist": "Jovem Dex",
      "year": "2021",
      "status": "ouvido",
      "rating": 6,
      "updatedAt": "2026-12-03T19:21:45.177Z"
    },
    "baby keem::the melodic blue": {
      "title": "The Melodic Blue",
      "artist": "Baby Keem",
      "year": "2021",
      "status": "ouvido",
      "rating": 8,
      "updatedAt": "2026-12-03T19:21:59.980Z"
    },
    "::vultures 1": {
      "title": "VULTURES 1",
      "artist": "¥$",
      "year": "2024",
      "status": "ouvido",
      "rating": 7,
      "updatedAt": "2026-12-03T19:22:19.375Z"
    },
    "j cole::kod": {
      "title": "KOD",
      "artist": "J. Cole",
      "year": "2018",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:22:24.180Z"
    },
    "derek::el derek": {
      "title": "EL DEREK",
      "artist": "Derek",
      "year": "2021",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:22:28.559Z"
    },
    "rihanna::loud": {
      "title": "Loud",
      "artist": "Rihanna",
      "year": "2010",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:22:32.662Z"
    },
    "::vultures 2": {
      "title": "VULTURES 2",
      "artist": "¥$",
      "year": "2024",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:23:08.030Z"
    },
    "metro boomin::savage mode ii": {
      "title": "SAVAGE MODE II",
      "artist": "Metro Boomin",
      "year": "2020",
      "status": "ouvido",
      "rating": 4,
      "updatedAt": "2026-12-03T19:23:32.256Z"
    },
    "sza::sos": {
      "title": "SOS",
      "artist": "SZA",
      "year": "2022",
      "status": "ouvido",
      "rating": 9,
      "updatedAt": "2026-12-03T19:23:52.357Z"
    },
    "jovem dex::olha essa arte": {
      "title": "Olha Essa Arte",
      "artist": "Jovem Dex",
      "year": "2024",
      "status": "ouvido",
      "rating": 5,
      "updatedAt": "2026-12-03T19:24:01.499Z"
    },
    "derek::icone": {
      "title": "Ícone",
      "artist": "Derek",
      "year": "2020",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:24:35.764Z"
    },
    "ucla::ma influencia": {
      "title": "Má Influência",
      "artist": "UCLÃ",
      "year": "2020",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:28:47.250Z"
    },
    "dfideliz::que a vida seja jazz": {
      "title": "Que A Vida Seja Jazz",
      "artist": "Dfideliz",
      "year": "2024",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:28:50.690Z"
    },
    "derek::paris": {
      "title": "Paris",
      "artist": "Derek",
      "year": "2016",
      "status": "ignorado",
      "updatedAt": "2026-12-03T19:29:25.012Z"
    },
    "don toliver::nitrous": {
      "title": "NITROUS",
      "artist": "Don Toliver",
      "year": "2026",
      "status": "ouvido",
      "rating": 10,
      "updatedAt": "2026-12-07T12:48:51.450Z"
    },
    "supernova::mixtape supernova vol 2": {
      "title": "Mixtape Supernova Vol.2",
      "artist": "Supernova",
      "year": "2026",
      "status": "ouvido",
      "rating": 1,
      "updatedAt": "2026-12-04T13:42:34.324Z"
    },
    "iza::zaza": {
      "title": "ZAZA",
      "artist": "IZA",
      "year": "2026",
      "status": "ouvido",
      "rating": 7,
      "updatedAt": "2026-12-07T12:49:19.880Z"
    },
    "tory lanez::alone at prom": {
      "title": "Alone At Prom",
      "artist": "Tory Lanez",
      "year": "2021",
      "status": "ouvido",
      "rating": 6,
      "updatedAt": "2026-12-07T12:51:25.025Z"
    },
    "playboi carti::die lit": {
      "title": "Die Lit",
      "artist": "Playboi Carti",
      "year": "2018",
      "status": "ouvido",
      "rating": 9,
      "updatedAt": "2026-12-07T12:51:50.248Z"
    },
    "trippie redd::lifes a trip": {
      "title": "LIFE'S A TRIP",
      "artist": "Trippie Redd",
      "year": "2018",
      "status": "ouvido",
      "rating": 2,
      "updatedAt": "2026-12-07T14:40:58.275Z"
    },
    "dominic fike::how to quit smoking": {
      "title": "HOW TO QUIT SMOKING",
      "artist": "Dominic Fike",
      "year": "2026",
      "status": "ouvido",
      "rating": 5,
      "updatedAt": "2026-12-07T14:41:11.115Z"
    },
    "yeat::luh leakyz vol 1": {
      "title": "Luh Leakyz Vol. 1",
      "artist": "Yeat",
      "year": "2026",
      "status": "ignorado",
      "updatedAt": "2026-12-07T14:41:15.408Z"
    },
    "milo j::la jangada": {
      "title": "La Jangada",
      "artist": "Milo j",
      "year": "2026",
      "status": "ouvido",
      "rating": 7,
      "updatedAt": "2026-12-07T14:41:20.387Z"
    },
    "young thug::barter 6": {
      "title": "Barter 6",
      "artist": "Young Thug",
      "year": "2015",
      "status": "ouvido",
      "rating": 6,
      "updatedAt": "2026-12-07T14:41:37.607Z"
    },
    "nemzzz::locked in": {
      "title": "LOCKED IN",
      "artist": "Nemzzz",
      "year": "2026",
      "status": "ouvido",
      "rating": 8,
      "updatedAt": "2026-12-07T14:42:37.886Z"
    },
    "not::high risk": {
      "title": "HIGH + RISK",
      "artist": "$Not",
      "year": "2026",
      "status": "ouvido",
      "rating": 5,
      "updatedAt": "2026-12-07T20:39:02.032Z"
    }
  }
};

export const SEED_AI_USAGE = {
  "calls": 133,
  "inputTokens": 42277,
  "outputTokens": 17727,
  "totalTokens": 60004,
  "lastCallTokens": 462,
  "updatedAt": "2026-12-07T14:43:31.654Z"
};
