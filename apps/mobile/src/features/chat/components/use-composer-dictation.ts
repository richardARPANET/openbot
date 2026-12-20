import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router } from "expo-router";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { BackHandler, Keyboard } from "react-native";
import { Easing, ReduceMotion, type SharedValue, useSharedValue, withTiming } from "react-native-reanimated";
import { speechNative } from "@/features/voice/model/speech-native";
import type { DictationPhase } from "../model/voice-dictation";
import { modelCaptureAvailable } from "./use-model-dictation";
import { useVoiceDictation } from "./use-voice-dictation";

export interface ComposerDictation {
  available: boolean;
  active: boolean;
  busy: boolean;
  phase: DictationPhase;
  level: SharedValue<number>;
  presence: SharedValue<number>;
  start: () => boolean;
  finish: () => void;
  finishDraft: () => Promise<string | null>;
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const PRESENCE_MS = 220;

export function useComposerDictation({
  enabled,
  focused,
  readDraft,
  onDraft,
}: {
  enabled: boolean;
  focused: boolean;
  readDraft: () => string;
  onDraft: (text: string) => void;
}): ComposerDictation {
  const [active, setActive] = useState(false);
  const recording = useRef<{ draft: string; active: boolean } | null>(null);
  const readDraftRef = useRef(readDraft);
  useEffect(() => {
    readDraftRef.current = readDraft;
  });
  const presence = useSharedValue(0);
  const publishDraft = useCallback(
    (draft: string) => {
      const current = recording.current;
      if (!current) return;
      current.draft = draft;
      onDraft(draft);
    },
    [onDraft],
  );
  const {
    start: listen,
    finish: stop,
    phase,
    available,
    level,
  } = useVoiceDictation({ enabled, onDraft: publishDraft });

  const moveTo = useCallback(
    (next: boolean) => {
      setActive(next);
      presence.set(
        withTiming(next ? 1 : 0, { duration: PRESENCE_MS, easing: EASE_OUT, reduceMotion: ReduceMotion.System }),
      );
    },
    [presence],
  );

  const start = useCallback(() => {
    if (recording.current?.active) return false;
    const draft = readDraftRef.current();
    if (!listen(draft)) return false;
    recording.current = { draft, active: true };
    moveTo(true);
    return true;
  }, [listen, moveTo]);

  const closeRecording = useCallback(() => {
    const current = recording.current;
    if (!current?.active) return;
    current.active = false;
    moveTo(false);
  }, [moveTo]);

  const endSession = useCallback(() => {
    closeRecording();
    return stop();
  }, [stop, closeRecording]);

  const finish = useCallback(() => {
    if (recording.current?.active) void endSession();
  }, [endSession]);

  const finishDraft = useCallback(async (): Promise<string | null> => {
    const pending = recording.current;
    if (!(await endSession()) || pending !== recording.current) return null;
    return pending?.draft ?? readDraftRef.current();
  }, [endSession]);

  useEffect(() => {
    if (active && phase === "idle") closeRecording();
  }, [active, phase, closeRecording]);

  const keepAwakeTag = useId();
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync(keepAwakeTag).catch(() => {});
    return () => {
      deactivateKeepAwake(keepAwakeTag).catch(() => {});
    };
  }, [active, keepAwakeTag]);

  useEffect(() => {
    if (!active || !focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      finish();
      return true;
    });
    return () => subscription.remove();
  }, [active, focused, finish]);

  const busy = active || phase === "stopping";
  return useMemo<ComposerDictation>(
    () => ({ active, available, busy, phase, presence, level, start, finish, finishDraft }),
    [active, available, busy, phase, presence, level, start, finish, finishDraft],
  );
}

export function openDictationSettings(): void {
  Keyboard.dismiss();
  if (modelCaptureAvailable()) router.push({ pathname: "/settings/voice-models", params: { kind: "listen" } });
  else router.push("/settings/voice");
}

export function useComposerDictationWithSettings(dictation: ComposerDictation): ComposerDictation {
  return useMemo(
    () =>
      !dictation.available && (!speechNative || modelCaptureAvailable())
        ? {
            ...dictation,
            available: true,
            start: () => {
              openDictationSettings();
              return false;
            },
          }
        : dictation,
    [dictation],
  );
}
