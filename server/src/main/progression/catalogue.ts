import { Catalogue } from './contracts';

export const INITIAL_PROGRESSION_CATALOGUE: Catalogue = {
  "schemaVersion": 1,
  "version": "identity-v1",
  "rulesVersion": "xp-v1",
  "hash": "seed-xp-v1-identity-v1",
  "enabled": false,
  "startsAt": null,
  "rules": {
    "attemptXp": 4,
    "correctXp": 8,
    "completionPerQuestion": 2,
    "completionQuestionCap": 7,
    "winXp": 5,
    "dailyXp": 25,
    "secondaryMultiplier": 0.75,
    "dailyCap": 3000,
    "secondaryDailyCap": 1000
  },
  "overallThresholds": [
    0,
    100,
    225,
    375,
    550,
    750,
    975,
    1225,
    1500,
    1800,
    2125,
    2475,
    2850,
    3250,
    3675,
    4125,
    4600,
    5100,
    5625,
    6175,
    6750,
    7350,
    7975,
    8625,
    9300,
    10000,
    10725,
    11475,
    12250,
    13050,
    13875,
    14725,
    15600,
    16500,
    17425,
    18375,
    19350,
    20350,
    21375,
    22425,
    23500,
    24600,
    25725,
    26875,
    28050,
    29250,
    30475,
    31725,
    33000,
    34300,
    35625,
    36975,
    38350,
    39750,
    41175,
    42625,
    44100,
    45600,
    47125,
    48675,
    50250,
    51850,
    53475,
    55125,
    56800,
    58500,
    60225,
    61975,
    63750,
    65550,
    67375,
    69225,
    71100,
    73000,
    74925,
    76875,
    78850,
    80850,
    82875,
    84925,
    87000,
    89100,
    91225,
    93375,
    95550,
    97750,
    99975,
    102225,
    104500,
    106800,
    109125,
    111475,
    113850,
    116250,
    118675,
    121125,
    123600,
    126100,
    128625,
    131175
  ],
  "topicThresholds": [
    0,
    120,
    270,
    450,
    660,
    900,
    1170,
    1470,
    1800,
    2160,
    2550,
    2970,
    3420,
    3900,
    4410,
    4950,
    5520,
    6120,
    6750,
    7410,
    8100,
    8820,
    9570,
    10350,
    11160,
    12000,
    12870,
    13770,
    14700,
    15660,
    16650,
    17670,
    18720,
    19800,
    20910,
    22050,
    23220,
    24420,
    25650,
    26910,
    28200,
    29520,
    30870,
    32250,
    33660,
    35100,
    36570,
    38070,
    39600,
    41160
  ],
  "achievements": [
    {
      "id": "first_completion_1",
      "family": "first_completion",
      "threshold": 1,
      "name": {
        "en": "First Steps",
        "uz": "Ilk qadamlar"
      },
      "description": {
        "en": "Complete 1 eligible session(s).",
        "uz": "1 ta munosib mashg‘ulotni yakunlang."
      },
      "icon": "footsteps",
      "rewardIds": []
    },
    {
      "id": "completed_sessions_10",
      "family": "completed_sessions",
      "threshold": 10,
      "name": {
        "en": "Regular Learner",
        "uz": "Doimiy o‘rganuvchi"
      },
      "description": {
        "en": "Complete 10 eligible sessions.",
        "uz": "10 ta munosib mashg‘ulotni yakunlang."
      },
      "icon": "book",
      "rewardIds": []
    },
    {
      "id": "completed_sessions_50",
      "family": "completed_sessions",
      "threshold": 50,
      "name": {
        "en": "Regular Learner",
        "uz": "Doimiy o‘rganuvchi"
      },
      "description": {
        "en": "Complete 50 eligible sessions.",
        "uz": "50 ta munosib mashg‘ulotni yakunlang."
      },
      "icon": "book",
      "rewardIds": []
    },
    {
      "id": "completed_sessions_100",
      "family": "completed_sessions",
      "threshold": 100,
      "name": {
        "en": "Regular Learner",
        "uz": "Doimiy o‘rganuvchi"
      },
      "description": {
        "en": "Complete 100 eligible sessions.",
        "uz": "100 ta munosib mashg‘ulotni yakunlang."
      },
      "icon": "book",
      "rewardIds": []
    },
    {
      "id": "completed_sessions_500",
      "family": "completed_sessions",
      "threshold": 500,
      "name": {
        "en": "Regular Learner",
        "uz": "Doimiy o‘rganuvchi"
      },
      "description": {
        "en": "Complete 500 eligible sessions.",
        "uz": "500 ta munosib mashg‘ulotni yakunlang."
      },
      "icon": "book",
      "rewardIds": []
    },
    {
      "id": "correct_answers_50",
      "family": "correct_answers",
      "threshold": 50,
      "name": {
        "en": "Correct Thinking",
        "uz": "To‘g‘ri fikrlash"
      },
      "description": {
        "en": "Answer 50 fresh questions correctly.",
        "uz": "50 ta yangi savolga to‘g‘ri javob bering."
      },
      "icon": "check",
      "rewardIds": []
    },
    {
      "id": "correct_answers_250",
      "family": "correct_answers",
      "threshold": 250,
      "name": {
        "en": "Correct Thinking",
        "uz": "To‘g‘ri fikrlash"
      },
      "description": {
        "en": "Answer 250 fresh questions correctly.",
        "uz": "250 ta yangi savolga to‘g‘ri javob bering."
      },
      "icon": "check",
      "rewardIds": []
    },
    {
      "id": "correct_answers_1000",
      "family": "correct_answers",
      "threshold": 1000,
      "name": {
        "en": "Correct Thinking",
        "uz": "To‘g‘ri fikrlash"
      },
      "description": {
        "en": "Answer 1000 fresh questions correctly.",
        "uz": "1000 ta yangi savolga to‘g‘ri javob bering."
      },
      "icon": "check",
      "rewardIds": []
    },
    {
      "id": "correct_answers_5000",
      "family": "correct_answers",
      "threshold": 5000,
      "name": {
        "en": "Correct Thinking",
        "uz": "To‘g‘ri fikrlash"
      },
      "description": {
        "en": "Answer 5000 fresh questions correctly.",
        "uz": "5000 ta yangi savolga to‘g‘ri javob bering."
      },
      "icon": "check",
      "rewardIds": []
    },
    {
      "id": "learning_days_7",
      "family": "learning_days",
      "threshold": 7,
      "name": {
        "en": "Making Time",
        "uz": "Bilimga vaqt"
      },
      "description": {
        "en": "Qualify on 7 different learning days; consecutive days are not required.",
        "uz": "7 ta alohida kunda o‘rganing; ketma-ket kunlar shart emas."
      },
      "icon": "calendar",
      "rewardIds": []
    },
    {
      "id": "learning_days_30",
      "family": "learning_days",
      "threshold": 30,
      "name": {
        "en": "Making Time",
        "uz": "Bilimga vaqt"
      },
      "description": {
        "en": "Qualify on 30 different learning days; consecutive days are not required.",
        "uz": "30 ta alohida kunda o‘rganing; ketma-ket kunlar shart emas."
      },
      "icon": "calendar",
      "rewardIds": [
        "consistent_learner"
      ]
    },
    {
      "id": "learning_days_100",
      "family": "learning_days",
      "threshold": 100,
      "name": {
        "en": "Making Time",
        "uz": "Bilimga vaqt"
      },
      "description": {
        "en": "Qualify on 100 different learning days; consecutive days are not required.",
        "uz": "100 ta alohida kunda o‘rganing; ketma-ket kunlar shart emas."
      },
      "icon": "calendar",
      "rewardIds": []
    },
    {
      "id": "learning_days_365",
      "family": "learning_days",
      "threshold": 365,
      "name": {
        "en": "Making Time",
        "uz": "Bilimga vaqt"
      },
      "description": {
        "en": "Qualify on 365 different learning days; consecutive days are not required.",
        "uz": "365 ta alohida kunda o‘rganing; ketma-ket kunlar shart emas."
      },
      "icon": "calendar",
      "rewardIds": []
    },
    {
      "id": "topic_breadth_3",
      "family": "topic_breadth",
      "threshold": 3,
      "name": {
        "en": "Curious Explorer",
        "uz": "Qiziquvchan izlanuvchi"
      },
      "description": {
        "en": "Reach topic level 5 in 3 topics.",
        "uz": "3 ta mavzuda 5-darajaga yeting."
      },
      "icon": "compass",
      "rewardIds": []
    },
    {
      "id": "topic_breadth_5",
      "family": "topic_breadth",
      "threshold": 5,
      "name": {
        "en": "Curious Explorer",
        "uz": "Qiziquvchan izlanuvchi"
      },
      "description": {
        "en": "Reach topic level 5 in 5 topics.",
        "uz": "5 ta mavzuda 5-darajaga yeting."
      },
      "icon": "compass",
      "rewardIds": [
        "across_topics"
      ]
    },
    {
      "id": "topic_breadth_10",
      "family": "topic_breadth",
      "threshold": 10,
      "name": {
        "en": "Curious Explorer",
        "uz": "Qiziquvchan izlanuvchi"
      },
      "description": {
        "en": "Reach topic level 5 in 10 topics.",
        "uz": "10 ta mavzuda 5-darajaga yeting."
      },
      "icon": "compass",
      "rewardIds": []
    },
    {
      "id": "topic_breadth_20",
      "family": "topic_breadth",
      "threshold": 20,
      "name": {
        "en": "Curious Explorer",
        "uz": "Qiziquvchan izlanuvchi"
      },
      "description": {
        "en": "Reach topic level 5 in 20 topics.",
        "uz": "20 ta mavzuda 5-darajaga yeting."
      },
      "icon": "compass",
      "rewardIds": []
    },
    {
      "id": "human_wins_1",
      "family": "human_wins",
      "threshold": 1,
      "name": {
        "en": "First Victory",
        "uz": "Ilk g‘alaba"
      },
      "description": {
        "en": "Earn 1 eligible competitive wins against people.",
        "uz": "Haqiqiy o‘yinchilarga qarshi 1 ta munosib g‘alaba qozoning."
      },
      "icon": "trophy",
      "rewardIds": []
    },
    {
      "id": "human_wins_10",
      "family": "human_wins",
      "threshold": 10,
      "name": {
        "en": "First Victory",
        "uz": "Ilk g‘alaba"
      },
      "description": {
        "en": "Earn 10 eligible competitive wins against people.",
        "uz": "Haqiqiy o‘yinchilarga qarshi 10 ta munosib g‘alaba qozoning."
      },
      "icon": "trophy",
      "rewardIds": []
    },
    {
      "id": "human_wins_50",
      "family": "human_wins",
      "threshold": 50,
      "name": {
        "en": "First Victory",
        "uz": "Ilk g‘alaba"
      },
      "description": {
        "en": "Earn 50 eligible competitive wins against people.",
        "uz": "Haqiqiy o‘yinchilarga qarshi 50 ta munosib g‘alaba qozoning."
      },
      "icon": "trophy",
      "rewardIds": [
        "competitor"
      ]
    },
    {
      "id": "human_wins_250",
      "family": "human_wins",
      "threshold": 250,
      "name": {
        "en": "First Victory",
        "uz": "Ilk g‘alaba"
      },
      "description": {
        "en": "Earn 250 eligible competitive wins against people.",
        "uz": "Haqiqiy o‘yinchilarga qarshi 250 ta munosib g‘alaba qozoning."
      },
      "icon": "trophy",
      "rewardIds": []
    },
    {
      "id": "perfect_match_1",
      "family": "perfect_match",
      "threshold": 1,
      "name": {
        "en": "Clean Sweep",
        "uz": "Benuqson natija"
      },
      "description": {
        "en": "Complete 1 fresh perfect sessions of at least 7 questions.",
        "uz": "Kamida 7 ta yangi savoldan iborat 1 ta mashg‘ulotni xatosiz yakunlang."
      },
      "icon": "sparkles",
      "rewardIds": []
    },
    {
      "id": "perfect_match_10",
      "family": "perfect_match",
      "threshold": 10,
      "name": {
        "en": "Clean Sweep",
        "uz": "Benuqson natija"
      },
      "description": {
        "en": "Complete 10 fresh perfect sessions of at least 7 questions.",
        "uz": "Kamida 7 ta yangi savoldan iborat 10 ta mashg‘ulotni xatosiz yakunlang."
      },
      "icon": "sparkles",
      "rewardIds": []
    },
    {
      "id": "perfect_match_50",
      "family": "perfect_match",
      "threshold": 50,
      "name": {
        "en": "Clean Sweep",
        "uz": "Benuqson natija"
      },
      "description": {
        "en": "Complete 50 fresh perfect sessions of at least 7 questions.",
        "uz": "Kamida 7 ta yangi savoldan iborat 50 ta mashg‘ulotni xatosiz yakunlang."
      },
      "icon": "sparkles",
      "rewardIds": []
    },
    {
      "id": "corrected_items_10",
      "family": "corrected_items",
      "threshold": 10,
      "name": {
        "en": "Learning From Mistakes",
        "uz": "Xatolardan o‘rganish"
      },
      "description": {
        "en": "Correct 10 distinct previously missed questions at least 24 hours later.",
        "uz": "Avval xato qilingan 10 ta alohida savolga kamida 24 soatdan keyin to‘g‘ri javob bering."
      },
      "icon": "refresh",
      "rewardIds": []
    },
    {
      "id": "corrected_items_50",
      "family": "corrected_items",
      "threshold": 50,
      "name": {
        "en": "Learning From Mistakes",
        "uz": "Xatolardan o‘rganish"
      },
      "description": {
        "en": "Correct 50 distinct previously missed questions at least 24 hours later.",
        "uz": "Avval xato qilingan 50 ta alohida savolga kamida 24 soatdan keyin to‘g‘ri javob bering."
      },
      "icon": "refresh",
      "rewardIds": [
        "persistent_learner"
      ]
    },
    {
      "id": "corrected_items_100",
      "family": "corrected_items",
      "threshold": 100,
      "name": {
        "en": "Learning From Mistakes",
        "uz": "Xatolardan o‘rganish"
      },
      "description": {
        "en": "Correct 100 distinct previously missed questions at least 24 hours later.",
        "uz": "Avval xato qilingan 100 ta alohida savolga kamida 24 soatdan keyin to‘g‘ri javob bering."
      },
      "icon": "refresh",
      "rewardIds": []
    },
    {
      "id": "tournament_debut_1",
      "family": "tournament_debut",
      "threshold": 1,
      "name": {
        "en": "Tournament Debut",
        "uz": "Ilk turnir"
      },
      "description": {
        "en": "Complete two eligible human games in a qualifying tournament.",
        "uz": "Munosib turnirda odamlar bilan ikkita munosib o‘yinni yakunlang."
      },
      "icon": "flag",
      "rewardIds": []
    },
    {
      "id": "tournament_champion_1",
      "family": "tournament_champion",
      "threshold": 1,
      "name": {
        "en": "Tournament Champion",
        "uz": "Turnir chempioni"
      },
      "description": {
        "en": "Win 1 qualifying tournaments with at least two eligible human games each.",
        "uz": "Har birida odamlar bilan kamida ikkita munosib o‘yin o‘tkazib, 1 ta munosib turnirda g‘olib bo‘ling."
      },
      "icon": "crown",
      "rewardIds": [
        "tournament_champion"
      ]
    },
    {
      "id": "tournament_champion_5",
      "family": "tournament_champion",
      "threshold": 5,
      "name": {
        "en": "Tournament Champion",
        "uz": "Turnir chempioni"
      },
      "description": {
        "en": "Win 5 qualifying tournaments with at least two eligible human games each.",
        "uz": "Har birida odamlar bilan kamida ikkita munosib o‘yin o‘tkazib, 5 ta munosib turnirda g‘olib bo‘ling."
      },
      "icon": "crown",
      "rewardIds": []
    }
  ],
  "rewards": [
    {
      "id": "curious_mind",
      "kind": "title",
      "name": {
        "en": "Curious Mind",
        "uz": "Qiziquvchan ong"
      },
      "description": {
        "en": "Curious Mind",
        "uz": "Qiziquvchan ong"
      },
      "asset": null,
      "requirement": {
        "en": "Reach overall level 2.",
        "uz": "Umumiy 2-darajaga yeting."
      }
    },
    {
      "id": "explorer",
      "kind": "title",
      "name": {
        "en": "Explorer",
        "uz": "Izlanuvchi"
      },
      "description": {
        "en": "Explorer",
        "uz": "Izlanuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach overall level 10.",
        "uz": "Umumiy 10-darajaga yeting."
      }
    },
    {
      "id": "dedicated_learner",
      "kind": "title",
      "name": {
        "en": "Dedicated Learner",
        "uz": "Fidoyi o‘rganuvchi"
      },
      "description": {
        "en": "Dedicated Learner",
        "uz": "Fidoyi o‘rganuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach overall level 20.",
        "uz": "Umumiy 20-darajaga yeting."
      }
    },
    {
      "id": "knowledge_seeker",
      "kind": "title",
      "name": {
        "en": "Knowledge Seeker",
        "uz": "Bilim izlovchi"
      },
      "description": {
        "en": "Knowledge Seeker",
        "uz": "Bilim izlovchi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach overall level 50.",
        "uz": "Umumiy 50-darajaga yeting."
      }
    },
    {
      "id": "lifelong_learner",
      "kind": "title",
      "name": {
        "en": "Lifelong Learner",
        "uz": "Umrbod o‘rganuvchi"
      },
      "description": {
        "en": "Lifelong Learner",
        "uz": "Umrbod o‘rganuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach overall level 100.",
        "uz": "Umumiy 100-darajaga yeting."
      }
    },
    {
      "id": "consistent_learner",
      "kind": "title",
      "name": {
        "en": "Consistent Learner",
        "uz": "Izchil o‘rganuvchi"
      },
      "description": {
        "en": "Consistent Learner",
        "uz": "Izchil o‘rganuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Qualify on 30 different learning days; consecutive days are not required.",
        "uz": "30 ta alohida kunda o‘rganing; ketma-ket kunlar shart emas."
      }
    },
    {
      "id": "across_topics",
      "kind": "title",
      "name": {
        "en": "Across Topics",
        "uz": "Mavzular bo‘ylab"
      },
      "description": {
        "en": "Across Topics",
        "uz": "Mavzular bo‘ylab"
      },
      "asset": null,
      "requirement": {
        "en": "Reach topic level 5 in 5 topics.",
        "uz": "5 ta mavzuda 5-darajaga yeting."
      }
    },
    {
      "id": "competitor",
      "kind": "title",
      "name": {
        "en": "Competitor",
        "uz": "Bellashuvchi"
      },
      "description": {
        "en": "Competitor",
        "uz": "Bellashuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Earn 50 eligible competitive wins against people.",
        "uz": "Haqiqiy o‘yinchilarga qarshi 50 ta munosib g‘alaba qozoning."
      }
    },
    {
      "id": "persistent_learner",
      "kind": "title",
      "name": {
        "en": "Persistent Learner",
        "uz": "Qat’iyatli o‘rganuvchi"
      },
      "description": {
        "en": "Persistent Learner",
        "uz": "Qat’iyatli o‘rganuvchi"
      },
      "asset": null,
      "requirement": {
        "en": "Correct 50 distinct previously missed questions at least 24 hours later.",
        "uz": "Avval xato qilingan 50 ta alohida savolga kamida 24 soatdan keyin to‘g‘ri javob bering."
      }
    },
    {
      "id": "tournament_champion",
      "kind": "title",
      "name": {
        "en": "Tournament Champion",
        "uz": "Turnir chempioni"
      },
      "description": {
        "en": "Tournament Champion",
        "uz": "Turnir chempioni"
      },
      "asset": null,
      "requirement": {
        "en": "Win 1 qualifying tournaments with at least two eligible human games each.",
        "uz": "Har birida odamlar bilan kamida ikkita munosib o‘yin o‘tkazib, 1 ta munosib turnirda g‘olib bo‘ling."
      }
    },
    {
      "id": "coral_outline",
      "kind": "frame",
      "name": {
        "en": "Coral Outline",
        "uz": "Marjon hoshiya"
      },
      "description": {
        "en": "Coral Outline",
        "uz": "Marjon hoshiya"
      },
      "asset": "/assets/progression/coral_outline.svg",
      "requirement": {
        "en": "Reach overall level 5.",
        "uz": "Umumiy 5-darajaga yeting."
      }
    },
    {
      "id": "laurel",
      "kind": "frame",
      "name": {
        "en": "Laurel",
        "uz": "Dafna"
      },
      "description": {
        "en": "Laurel",
        "uz": "Dafna"
      },
      "asset": "/assets/progression/laurel.svg",
      "requirement": {
        "en": "Reach overall level 20.",
        "uz": "Umumiy 20-darajaga yeting."
      }
    },
    {
      "id": "scholar",
      "kind": "frame",
      "name": {
        "en": "Scholar",
        "uz": "Olim"
      },
      "description": {
        "en": "Scholar",
        "uz": "Olim"
      },
      "asset": "/assets/progression/scholar.svg",
      "requirement": {
        "en": "Reach overall level 50.",
        "uz": "Umumiy 50-darajaga yeting."
      }
    },
    {
      "id": "centennial",
      "kind": "frame",
      "name": {
        "en": "Centennial",
        "uz": "Yuzinchi"
      },
      "description": {
        "en": "Centennial",
        "uz": "Yuzinchi"
      },
      "asset": "/assets/progression/centennial.svg",
      "requirement": {
        "en": "Reach overall level 100.",
        "uz": "Umumiy 100-darajaga yeting."
      }
    },
    {
      "id": "constellation",
      "kind": "cover",
      "name": {
        "en": "Constellation",
        "uz": "Yulduz turkumi"
      },
      "description": {
        "en": "Constellation",
        "uz": "Yulduz turkumi"
      },
      "asset": "/assets/progression/constellation.svg",
      "requirement": {
        "en": "Reach overall level 10.",
        "uz": "Umumiy 10-darajaga yeting."
      }
    },
    {
      "id": "open_library",
      "kind": "cover",
      "name": {
        "en": "Open Library",
        "uz": "Ochiq kutubxona"
      },
      "description": {
        "en": "Open Library",
        "uz": "Ochiq kutubxona"
      },
      "asset": "/assets/progression/open_library.svg",
      "requirement": {
        "en": "Reach overall level 30.",
        "uz": "Umumiy 30-darajaga yeting."
      }
    },
    {
      "id": "night_library",
      "kind": "cover",
      "name": {
        "en": "Night Library",
        "uz": "Tungi kutubxona"
      },
      "description": {
        "en": "Night Library",
        "uz": "Tungi kutubxona"
      },
      "asset": "/assets/progression/night_library.svg",
      "requirement": {
        "en": "Reach overall level 75.",
        "uz": "Umumiy 75-darajaga yeting."
      }
    },
    {
      "id": "topic_explorer",
      "kind": "title",
      "name": {
        "en": "{Topic} Explorer",
        "uz": "{Topic} izlanuvchisi"
      },
      "description": {
        "en": "{Topic} Explorer",
        "uz": "{Topic} izlanuvchisi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach topic level 5.",
        "uz": "Mavzuda 5-darajaga yeting."
      },
      "topicLevel": 5
    },
    {
      "id": "topic_enthusiast",
      "kind": "title",
      "name": {
        "en": "{Topic} Enthusiast",
        "uz": "{Topic} ixlosmandi"
      },
      "description": {
        "en": "{Topic} Enthusiast",
        "uz": "{Topic} ixlosmandi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach topic level 15.",
        "uz": "Mavzuda 15-darajaga yeting."
      },
      "topicLevel": 15
    },
    {
      "id": "topic_veteran",
      "kind": "title",
      "name": {
        "en": "{Topic} Veteran",
        "uz": "{Topic} faxriysi"
      },
      "description": {
        "en": "{Topic} Veteran",
        "uz": "{Topic} faxriysi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach topic level 30.",
        "uz": "Mavzuda 30-darajaga yeting."
      },
      "topicLevel": 30
    },
    {
      "id": "topic_trailblazer",
      "kind": "title",
      "name": {
        "en": "{Topic} Trailblazer",
        "uz": "{Topic} kashshofi"
      },
      "description": {
        "en": "{Topic} Trailblazer",
        "uz": "{Topic} kashshofi"
      },
      "asset": null,
      "requirement": {
        "en": "Reach topic level 50.",
        "uz": "Mavzuda 50-darajaga yeting."
      },
      "topicLevel": 50
    }
  ],
  "milestones": [
    {
      "level": 2,
      "scope": "overall",
      "rewardIds": [
        "curious_mind"
      ]
    },
    {
      "level": 5,
      "scope": "overall",
      "rewardIds": [
        "coral_outline"
      ]
    },
    {
      "level": 10,
      "scope": "overall",
      "rewardIds": [
        "explorer",
        "constellation"
      ]
    },
    {
      "level": 20,
      "scope": "overall",
      "rewardIds": [
        "dedicated_learner",
        "laurel"
      ]
    },
    {
      "level": 30,
      "scope": "overall",
      "rewardIds": [
        "open_library"
      ]
    },
    {
      "level": 50,
      "scope": "overall",
      "rewardIds": [
        "knowledge_seeker",
        "scholar"
      ]
    },
    {
      "level": 75,
      "scope": "overall",
      "rewardIds": [
        "night_library"
      ]
    },
    {
      "level": 100,
      "scope": "overall",
      "rewardIds": [
        "lifelong_learner",
        "centennial"
      ]
    },
    {
      "level": 5,
      "scope": "topic",
      "rewardIds": [
        "topic_explorer"
      ]
    },
    {
      "level": 15,
      "scope": "topic",
      "rewardIds": [
        "topic_enthusiast"
      ]
    },
    {
      "level": 30,
      "scope": "topic",
      "rewardIds": [
        "topic_veteran"
      ]
    },
    {
      "level": 50,
      "scope": "topic",
      "rewardIds": [
        "topic_trailblazer"
      ]
    }
  ]
};

/** Validate supported data only: publication never introduces executable predicates. */
export function validateProgressionCatalogue(value: any, previous?: Catalogue): Catalogue {
  if (!value || value.schemaVersion !== 1 || !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(value.version || '') || !/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(value.rulesVersion || '')) throw new Error('INVALID_CATALOGUE');
  var base = previous || INITIAL_PROGRESSION_CATALOGUE;
  var names = ['attemptXp','correctXp','completionPerQuestion','completionQuestionCap','winXp','dailyXp','dailyCap','secondaryDailyCap'];
  if (!value.rules || Object.keys(value.rules).sort().join(',') !== Object.keys(base.rules).sort().join(',')) throw new Error('INVALID_RULES');
  names.forEach(function(key) { if (!Number.isSafeInteger(value.rules[key]) || value.rules[key] < 0 || value.rules[key] > 100000) throw new Error('INVALID_RULES'); });
  if (value.rules.completionQuestionCap < 1 || value.rules.completionQuestionCap > 1000 || value.rules.dailyCap < 1 || value.rules.secondaryDailyCap > value.rules.dailyCap || [0.25,0.5,0.75,1].indexOf(value.rules.secondaryMultiplier) < 0) throw new Error('INVALID_RULES');
  ['overallThresholds','topicThresholds'].forEach(function(key) {
    var thresholds: number[] = value[key]; var old: number[] = (base as any)[key];
    if (!Array.isArray(thresholds) || thresholds.length < old.length || thresholds.length > 200 || thresholds[0] !== 0) throw new Error('INVALID_THRESHOLDS');
    thresholds.forEach(function(n,index) { if (!Number.isSafeInteger(n) || n < 0 || (index > 0 && n <= thresholds[index - 1]) || (index < old.length && n !== old[index])) throw new Error('INVALID_THRESHOLDS'); });
  });
  function translated(t: any): void { if (!t || typeof t.en !== 'string' || typeof t.uz !== 'string' || !t.en.trim() || !t.uz.trim() || t.en.length > 500 || t.uz.length > 500) throw new Error('INVALID_TRANSLATION'); }
  if (!Array.isArray(value.achievements) || value.achievements.length !== base.achievements.length || !Array.isArray(value.rewards) || value.rewards.length !== base.rewards.length || JSON.stringify(value.milestones) !== JSON.stringify(base.milestones)) throw new Error('UNSUPPORTED_CATALOGUE_CHANGE');
  value.achievements.forEach(function(a: any, i: number) { var b = base.achievements[i]; if (a.id !== b.id || a.family !== b.family || a.threshold !== b.threshold || a.icon !== b.icon || JSON.stringify(a.rewardIds) !== JSON.stringify(b.rewardIds)) throw new Error('UNSUPPORTED_ACHIEVEMENT_CHANGE'); translated(a.name); translated(a.description); });
  value.rewards.forEach(function(r: any, i: number) { var b = base.rewards[i]; if (r.id !== b.id || r.kind !== b.kind || r.asset !== b.asset || r.topicLevel !== b.topicLevel || (r.retired !== undefined && typeof r.retired !== 'boolean')) throw new Error('UNSUPPORTED_REWARD_CHANGE'); translated(r.name); translated(r.description); translated(r.requirement); });
  return value as Catalogue;
}
