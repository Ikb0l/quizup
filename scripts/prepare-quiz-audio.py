"""Prepare the supplied desktop audio for browsers. Requires ffmpeg/ffprobe.

Usage: python3 scripts/prepare-quiz-audio.py /path/to/quizup-audio/all
       python3 scripts/prepare-quiz-audio.py /path/to/quizup-audio/all --only searching search-pulse
Original files remain untouched. The manifest records every source and edit.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--only', nargs='+', help='Prepare only these asset names, preserving other manifest entries')
args = parser.parse_args()
SOURCE = args.source
EFFECTS = {
    'search-pulse': ('world_opponent.ogg', None),
    'topic-select': ('play_topic_pad_10_l_1.ogg', .85),
    'dismiss': ('swish_sideways.ogg', None),
    'click': ('30-click.wav', None),
    'navigate': ('33-switch-screen-up-down.ogg', None),
    'match-found': ('11-play-game.ogg', None),
    'countdown': ('10-round-count.ogg', None),
    'round-intro': ('31-swish-down.ogg', None),
    'question-reveal': ('06-question-appears.ogg', None),
    'answer-correct': ('01-correct-answer.ogg', None),
    'answer-wrong': ('02-incorrect-answer.ogg', None),
    'answer-received': ('07-questions-answered.ogg', .5),
    'timeout': ('05-out-of-time.ogg', None),
    'time-warning': ('15-tick-5-seconds-stress.ogg', .65),
    'error': ('08-error.ogg', .7),
    'victory': ('20-one-hit-win.ogg', None),
    'defeat': ('21-one-hit-lose.ogg', None),
    'draw': ('22-one-hit-tie.ogg', None),
    'streak': ('18-wildcard-scene.ogg', 1.1),
    'rank-up': ('47-xp-gain-level-up.ogg', None),
    'xp-gain': ('42-xp-gain-550ms.ogg', None),
    'achievement': ('17-achievement.ogg', 2.4),
    'challenge': ('13-challenge.ogg', 1.8),
    'tournament-intro': ('53-tournament-matchup-coin-animation.m4a', None),
    'tournament-victory': ('51-tournament-win.m4a', 3.4),
    'tournament-defeat': ('52-tournament-lose.m4a', 3.4),
}
MUSIC = {
    'searching': 'nice_short_pad_thingie_2_l_1.ogg',
    'ranked': '71-gameplay-music.mp3',
    'practice': '70-single-player-music.ogg',
    'tournament': '50-tournament-game-music.m4a',
}
# Both supplied directories contain the same original recordings under different names.
ALIASES = dict(zip(
    ['30-click.wav','33-switch-screen-up-down.ogg','11-play-game.ogg','10-round-count.ogg',
     '31-swish-down.ogg','06-question-appears.ogg','01-correct-answer.ogg','02-incorrect-answer.ogg',
     '07-questions-answered.ogg','05-out-of-time.ogg','15-tick-5-seconds-stress.ogg','08-error.ogg',
     '20-one-hit-win.ogg','21-one-hit-lose.ogg','22-one-hit-tie.ogg','18-wildcard-scene.ogg',
     '47-xp-gain-level-up.ogg','42-xp-gain-550ms.ogg','17-achievement.ogg','13-challenge.ogg',
     '53-tournament-matchup-coin-animation.m4a','51-tournament-win.m4a','52-tournament-lose.m4a',
     '71-gameplay-music.mp3','70-single-player-music.ogg','50-tournament-game-music.m4a'],
    ['click.wav','switch_screen_up_down_android.ogg','play_game_4.ogg','round_count_android_1.ogg',
     'swish_down.ogg','question_appears_2_l_1.ogg','correct_2_l_1.ogg','incorrect_bucket_3_l_1.ogg',
     'questions_answered_1_l_1.ogg','out_of_time_1_l_1.ogg','tick_5_sec_with_1_sec_stress_fade_1_l_12.ogg','error_1.ogg',
     'one_hit_win_3.ogg','one_hit_lose_3.ogg','one_hit_tie_3.ogg','wildcard_scene.ogg',
     'xp_progress_gain_level_up.ogg','xp_progress_gain_550ms.ogg','achievement_1.ogg','challenge_android.ogg',
     'tournament_matchup_coin_animation.m4a','tournament_win.m4a','tournament_lose.m4a',
     'quizup_2_gameplay_6_b_wip_9.mp3','single_player.ogg','tournament_game_bgm.m4a']))
ALIASES.update({'world_opponent.ogg': '62-world-opponent-ogg.ogg',
                'play_topic_pad_10_l_1.ogg': '12-play-topic-pad.ogg',
                'swish_sideways.ogg': '32-swish-sideways.ogg',
                'nice_short_pad_thingie_2_l_1.ogg': '35-nice-short-pad.ogg'})
unknown = set(args.only or []) - (EFFECTS.keys() | MUSIC.keys())
if unknown:
    parser.error('Unknown asset names: ' + ', '.join(sorted(unknown)))
manifest_path = ROOT / 'client/public/sounds/quizup/manifest.json'
manifest = {item['path']: item for item in json.loads(manifest_path.read_text())} if args.only and manifest_path.exists() else {}
for kind, assets in [('sounds', EFFECTS), ('music', {k: (v, None) for k, v in MUSIC.items()})]:
    for name, (source_name, limit) in assets.items():
        if args.only and name not in args.only:
            continue
        source = SOURCE / source_name
        if not source.exists():
            source = SOURCE / ALIASES.get(source_name, source_name)
        # New names live in all/ even when rebuilding from the legacy renamed folder.
        if not source.exists():
            source = SOURCE.parent / 'all' / source_name
        if not source.is_file():
            raise FileNotFoundError(f'Missing source recording: {source_name}')
        destination = ROOT / 'client/public' / kind / 'quizup' / (name + '.mp3')
        destination.parent.mkdir(parents=True, exist_ok=True)
        filters = []
        if limit:
            filters += [f'atrim=end={limit}', f'afade=t=out:st={max(0, limit - .12)}:d=0.12']
        if name == 'searching':
            filters += ['afade=t=in:st=0:d=0.08', 'afade=t=out:st=12.8:d=0.25']
        filters += [f'loudnorm=I={-23 if kind == "music" else -19}:TP=-2:LRA=11']
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
            '-vn', '-map_metadata', '-1', '-af', ','.join(filters), '-ar', '44100',
            '-ac', '2' if kind == 'music' else '1', '-codec:a', 'libmp3lame',
            '-b:a', '96k' if kind == 'music' else '80k', str(destination)], check=True)
        info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_format', '-of', 'json', str(destination)]))['format']
        size = destination.stat().st_size
        if kind == 'sounds' and size > 50_000:
            raise RuntimeError(f'{name} exceeds the 50 KB effect budget')
        asset_path = '/' + str(destination.relative_to(ROOT / 'client/public'))
        manifest[asset_path] = {'path': asset_path,
            'source': source.name, 'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
            'trimSeconds': limit, 'filters': filters, 'durationSeconds': round(float(info['duration']), 3), 'bytes': size}
        print(f'{name}: {size:,} bytes')
manifest_path.write_text(json.dumps(list(manifest.values()), indent=2) + '\n')
