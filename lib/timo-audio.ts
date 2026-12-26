export type TimoSound =
  | "messageIn"
  | "messageOut"
  | "callStart"
  | "ringback"
  | "incomingRingtone"
  | "callConnected"
  | "callEnd"
  | "voiceStart"
  | "voiceStop"
  | "circleStart"
  | "circleStop"
  | "mention"
  | "reaction"
  | "reply"
  | "callRejected"
  | "lineBusy"
  | "connectionLost"
  | "microphoneOn"
  | "microphoneOff"
  | "cameraOn"
  | "cameraOff"
  | "fileSent"
  | "sendError"
  | "loginSuccess";

const soundFiles: Record<TimoSound, string> = {
  messageIn: "01_message_in.wav",
  messageOut: "02_message_out.wav",
  callStart: "03_call_start.wav",
  ringback: "04_ringback.wav",
  incomingRingtone: "05_incoming_ringtone.wav",
  callConnected: "06_call_connected.wav",
  callEnd: "07_call_end.wav",
  voiceStart: "08_voice_record_start.wav",
  voiceStop: "09_voice_record_stop.wav",
  circleStart: "10_circle_record_start.wav",
  circleStop: "11_circle_record_stop.wav",
  mention: "12_mention.wav",
  reaction: "13_reaction.wav",
  reply: "14_reply.wav",
  callRejected: "15_call_rejected.wav",
  lineBusy: "16_line_busy.wav",
  connectionLost: "17_connection_lost.wav",
  microphoneOn: "18_microphone_on.wav",
  microphoneOff: "19_microphone_off.wav",
  cameraOn: "20_camera_on.wav",
  cameraOff: "21_camera_off.wav",
  fileSent: "22_file_sent.wav",
  sendError: "23_send_error.wav",
  loginSuccess: "24_login_success.wav",
};

const activeSounds = new Map<TimoSound, HTMLAudioElement>();

const defaultSettings = {
  enabled: true,
  volume: 0.7,
};

function getSettings() {
  if (typeof window === "undefined") return defaultSettings;

  try {
    const saved = localStorage.getItem("timo-sound-settings");
    const parsed = saved ? JSON.parse(saved) : {};

    return {
      enabled:
        typeof parsed.enabled === "boolean"
          ? parsed.enabled
          : defaultSettings.enabled,
      volume:
        typeof parsed.volume === "number"
          ? Math.max(0, Math.min(1, parsed.volume))
          : defaultSettings.volume,
    };
  } catch {
    return defaultSettings;
  }
}

export function saveSoundSettings(
  settings: Partial<typeof defaultSettings>
) {
  const next = { ...getSettings(), ...settings };

  if (typeof window !== "undefined") {
    localStorage.setItem(
      "timo-sound-settings",
      JSON.stringify(next)
    );
  }
}

export function playSound(
  name: TimoSound,
  options: { loop?: boolean; restart?: boolean } = {}
) {
  if (typeof window === "undefined") return;

  const settings = getSettings();

  if (!settings.enabled || settings.volume <= 0) return;

  const previous = activeSounds.get(name);

  if (previous) {
    if (!options.restart) return;

    previous.pause();
    previous.currentTime = 0;
    activeSounds.delete(name);
  }

  const audio = new Audio(`/sounds/${soundFiles[name]}`);

  audio.volume = settings.volume;
  audio.loop = options.loop ?? false;

  activeSounds.set(name, audio);

  audio.addEventListener("ended", () => {
    if (activeSounds.get(name) === audio) {
      activeSounds.delete(name);
    }
  });

  audio.addEventListener("error", () => {
    if (activeSounds.get(name) === audio) {
      activeSounds.delete(name);
      console.warn(`TIMO: не удалось загрузить звук ${name}`);
    }
  });

  void audio.play().catch((error) => {
    console.warn("TIMO sound playback failed:", error);
    if (activeSounds.get(name) === audio) {
      activeSounds.delete(name);
    }
  });
}

export function stopSound(name: TimoSound) {
  const audio = activeSounds.get(name);
  if (!audio) return;

  audio.pause();
  audio.currentTime = 0;
  activeSounds.delete(name);
}

export function stopAllSounds() {
  activeSounds.forEach((audio) => {
    audio.pause();
    audio.currentTime = 0;
  });

  activeSounds.clear();
}