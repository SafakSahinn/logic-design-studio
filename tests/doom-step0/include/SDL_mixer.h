/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Empty on purpose: doomgeneric's i_sound.c includes SDL_mixer.h when FEATURE_SOUND is on, but the OS machine's port
 * plays through its own sound module (i_ldssound.c) and uses nothing of SDL_mixer. */
#pragma once
