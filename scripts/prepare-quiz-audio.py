"""Prepare the supplied desktop audio for browsers. Requires ffmpeg/ffprobe.

Usage: python3 scripts/prepare-quiz-audio.py /path/to/quizup-audio/clear-names
Original files remain untouched. The manifest records every source and edit.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1])
EFFECTS = {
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
    'ranked': '71-gameplay-music.mp3',
    'practice': '70-single-player-music.ogg',
    'tournament': '50-tournament-game-music.m4a',
}
manifest = []
for kind, assets in [('sounds', EFFECTS), ('music', {k: (v, None) for k, v in MUSIC.items()})]:
    for name, (source_name, limit) in assets.items():
        source = SOURCE / source_name
        destination = ROOT / 'client/public' / kind / 'quizup' / (name + '.mp3')
        destination.parent.mkdir(parents=True, exist_ok=True)
        filters = []
        if limit:
            filters += [f'atrim=end={limit}', f'afade=t=out:st={max(0, limit - .12)}:d=0.12']
        filters += [f'loudnorm=I={-23 if kind == "music" else -19}:TP=-2:LRA=11']
        subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source),
            '-vn', '-map_metadata', '-1', '-af', ','.join(filters), '-ar', '44100',
            '-ac', '2' if kind == 'music' else '1', '-codec:a', 'libmp3lame',
            '-b:a', '96k' if kind == 'music' else '80k', str(destination)], check=True)
        info = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_format', '-of', 'json', str(destination)]))['format']
        size = destination.stat().st_size
        if kind == 'sounds' and size > 50_000:
            raise RuntimeError(f'{name} exceeds the 50 KB effect budget')
        manifest.append({'path': '/' + str(destination.relative_to(ROOT / 'client/public')),
            'source': source_name, 'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
            'trimSeconds': limit, 'durationSeconds': round(float(info['duration']), 3), 'bytes': size})
        print(f'{name}: {size:,} bytes')
(ROOT / 'client/public/sounds/quizup/manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
