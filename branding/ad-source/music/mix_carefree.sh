#!/bin/sh
# Song: "Carefree" by Kevin MacLeod (incompetech.com), CC BY 3.0, from Wikimedia Commons:
# https://commons.wikimedia.org/wiki/File:Carefree_(ISRC_USUAN1400037).mp3
# Credit must stay in the video/caption: Music: "Carefree" by Kevin MacLeod (incompetech.com), CC BY 3.0
# day_sfx.wav comes from music_day.py (sound effects only).
ffmpeg -y -i carefree.mp3 -i day_sfx.wav -filter_complex "[0:a]atrim=0:24.1,asetpts=PTS-STARTPTS,afade=t=in:d=0.05,afade=t=out:st=23.2:d=0.9[m];[1:a]volume=0.55,aformat=channel_layouts=stereo:sample_rates=44100[s];[m][s]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-14:TP=-1.0:LRA=11[o]" -map "[o]" -ar 44100 day_real.wav
