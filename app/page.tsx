"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { playSound, stopSound, stopAllSounds, saveSoundSettings } from "@/lib/timo-audio";

// ТИПЫ

type Message = { id: number; text: string; time: string; mine: boolean; kind: string; url?: string; name?: string; size?: number };
type MessageRow = { id: number; text: string; created_at: string; user_id: string; kind: string; file_path: string | null };
type Chat = {
  id: number;
  name: string;
  avatar: string;
  avatar_url: string | null;
  description: string | null;
  color: string;
  preview: string;
  time: string;
  unread: number;
  messages: Message[];
  is_group: boolean;
  my_role: string;
  allow_members_add: boolean;
  allow_members_send: boolean;
};
type Story = { id: string; author: string; kind: string; url: string; caption: string | null };
type StoryComment = { id: number; author_label: string; text: string };
type Profile = { id: string; email: string; nickname: string | null; avatar_url: string | null; bio: string | null };
type Member = { user_id: string; role: string; email: string };
type PersonRef = { user_id: string; label: string };
type Sticker = { id: number; url: string };
type CallStatus = "idle" | "calling" | "incoming" | "active";
type CallState = { status: CallStatus; chatId: number | null; withVideo: boolean; peerName: string };
type SignalPayload = {
  type: "offer" | "answer" | "ice" | "hangup";
  chatId?: number;
  from?: string;
  fromEmail?: string;
  to?: string;
  video?: boolean;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};
type Pending = { file: File; url: string; kind: "image" | "video" | "file" };
type StoryPublish = { file: File; url: string; kind: "image" | "video" };
type StickerMaker = { file: File; url: string };

const APP_VERSION = "2.3.0";

// ОБОИ ЧАТОВ

const WALLPAPERS = [
  { name: "Классика", css: "", dark: false },
  { name: "Закат", css: "linear-gradient(160deg, #ff9d6f 0%, #ff6fa5 45%, #b06ffb 100%)", dark: false },
  { name: "Океан", css: "linear-gradient(160deg, #7dd3fc 0%, #3b82f6 55%, #6366f1 100%)", dark: false },
  { name: "Мята", css: "linear-gradient(160deg, #bbf7d0 0%, #6ee7b7 50%, #93c5fd 100%)", dark: false },
  { name: "Роза", css: "linear-gradient(160deg, #fecdd3 0%, #fb7185 50%, #a78bfa 100%)", dark: false },
  { name: "Ночь", css: "linear-gradient(160deg, #241442 0%, #3b1160 55%, #0f0a33 100%)", dark: true },
];

// БЫСТРЫЕ ЭМОДЗИ (вставляются в текст сообщения)

const QUICK_EMOJI = ["😂", "❤️", "🔥", "👍", "😍", "😅", "🤯", "😎", "🥲", "🙏", "💯", "🎉"];

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1)} МБ`;
}

function pickRecorderMime(withVideo: boolean): string {
  const candidates = withVideo
    ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
    : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
  if (typeof MediaRecorder === "undefined") return "";
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

function Icon({ name, size = 22, className = "" }: { name: string; size?: number; className?: string }) {
  return (
    <img
      src={`/icons/${name}.png`}
      width={size}
      height={size}
      alt=""
      draggable={false}
      className={`select-none ${className}`}
    />
  );
}

// ПРОСМОТР ИСТОРИЙ: ЛАЙКИ, КОММЕНТАРИИ, ПРОСМОТРЫ, УДАЛЕНИЕ

function StoryViewer({
  items,
  authorLabel,
  startIndex,
  userId,
  userEmail,
  isMine,
  accent,
  onDelete,
  onClose,
}: {
  items: Story[];
  authorLabel: string;
  startIndex: number;
  userId: string;
  userEmail: string;
  isMine: boolean;
  accent: string;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(startIndex);
  const story = items[index];

  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState<StoryComment[]>([]);
  const [commentText, setCommentText] = useState("");
  const [sending, setSending] = useState(false);
  const [commentError, setCommentError] = useState("");

  const [viewers, setViewers] = useState<PersonRef[]>([]);
  const [likedBy, setLikedBy] = useState<PersonRef[]>([]);

  const [storyMenuOpen, setStoryMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function loadPeople(userIds: string[]): Promise<PersonRef[]> {
    if (userIds.length === 0) return [];
    const { data } = await supabase.from("profiles").select("id,nickname,email").in("id", userIds);
    return (data ?? []).map((p) => ({ user_id: p.id, label: p.nickname || p.email.split("@")[0] || p.email }));
  }

  useEffect(() => {
    if (!story) return;
    let alive = true;

    (async () => {
      try {
        await supabase.from("story_views").upsert(
          { story_id: story.id, user_id: userId },
          { onConflict: "story_id,user_id" }
        );
      } catch {
        console.error("Не удалось отметить просмотр");
      }

      const { data: likeRows } = await supabase
        .from("story_likes")
        .select("user_id")
        .eq("story_id", story.id);
      if (!alive) return;
      setLikes(likeRows?.length ?? 0);
      setLiked(!!likeRows?.some((l) => l.user_id === userId));

      const { data: commentRows } = await supabase
        .from("story_comments")
        .select("id, author_label, text")
        .eq("story_id", story.id)
        .order("created_at");
      if (alive) setComments((commentRows as StoryComment[]) ?? []);

      if (isMine) {
        const likeIds = likeRows ? [...new Set(likeRows.map((l) => l.user_id))] : [];
        const { data: viewRows } = await supabase
          .from("story_views")
          .select("user_id")
          .eq("story_id", story.id)
          .order("created_at", { ascending: false });
        const viewIds = viewRows ? [...new Set(viewRows.map((x) => x.user_id))] : [];

        const [viewRefs, likeRefs] = await Promise.all([loadPeople(viewIds), loadPeople(likeIds)]);
        if (!alive) return;
        setViewers(viewRefs);
        setLikedBy(likeRefs);
      }
    })();

    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id, userId, isMine]);

  async function toggleLike() {
    if (!story) return;
    if (liked) {
      await supabase.from("story_likes")
        .delete()
        .eq("story_id", story.id)
        .eq("user_id", userId);
      setLiked(false);
      setLikes((n) => Math.max(0, n - 1));
      setLikedBy((prev) => prev.filter((p) => p.user_id !== userId));
    } else {
      const { error } = await supabase
        .from("story_likes")
        .insert({ story_id: story.id, user_id: userId });
      if (error) console.error("Не удалось поставить лайк:", error.message);
      else {
        setLiked(true);
        setLikes((n) => n + 1);
        setLikedBy((prev) => [
          { user_id: userId, label: userEmail.split("@")[0] || "вы" },
          ...prev.filter((p) => p.user_id !== userId),
        ]);
      }
    }
  }

  async function sendComment() {
    if (!story || !commentText.trim() || sending) return;
    setSending(true);
    setCommentError("");

    const { data, error } = await supabase
      .from("story_comments")
      .insert({
        story_id: story.id,
        user_id: userId,
        author_label: userEmail,
        text: commentText.trim(),
      })
      .select("id, author_label, text")
      .single();

    setSending(false);

    if (!error && data) {
      setComments((c) => [...c, data as StoryComment]);
      setCommentText("");
    } else if (error) {
      console.error("Не удалось отправить комментарий:", error.message);
      setCommentError(`Не отправилось: ${error.message}`);
    }
  }

  async function deleteStory() {
    if (!story || deleting) return;
    if (!confirm("Удалить эту историю?")) return;
    setDeleting(true);

    try {
      const path = new URL(story.url).pathname.split("/object/public/timo-media/")[1];
      if (path) await supabase.storage.from("timo-media").remove([decodeURIComponent(path)]);
    } catch {}

    const { error } = await supabase.from("stories").delete().eq("id", story.id);
    setDeleting(false);

    if (error) {
      alert(`Не удалось удалить историю: ${error.message}`);
      return;
    }

    setStoryMenuOpen(false);
    onClose();
    onDelete();
  }

  if (!story) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/90 backdrop-blur-xl">
      <div className="absolute left-4 right-4 top-4 flex gap-1">
        {items.map((_, i) => (
          <div key={i} className={`h-1 flex-1 rounded-full ${i <= index ? "bg-white" : "bg-white/30"}`} />
        ))}
      </div>

      <div className="absolute left-4 top-8 flex items-center gap-3 text-white">
        <div className={`flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br ${accent} font-bold`}>
          {authorLabel[0]?.toUpperCase() ?? "?"}
        </div>
        <p className="text-sm font-bold">{authorLabel}</p>
      </div>

      <button type="button" onClick={onClose}
        className="absolute right-4 top-8 rounded-xl bg-white/10 px-3 py-2 text-white transition hover:bg-white/20">
        ✕
      </button>

      {isMine && (
        <div className="absolute right-16 top-8">
          <button type="button" onClick={() => setStoryMenuOpen((v) => !v)}
            className="rounded-xl bg-white/10 px-3 py-2 text-xl text-white transition hover:bg-white/20">⋮</button>

          {storyMenuOpen && (
            <div className="absolute right-0 top-full mt-2 w-44 overflow-hidden rounded-2xl bg-neutral-900/95 shadow-2xl ring-1 ring-white/10">
              <button type="button" onClick={deleteStory} disabled={deleting}
                className="block w-full px-4 py-3 text-left text-sm text-red-400 hover:bg-white/10 disabled:opacity-50">
                {deleting ? "Удаляем..." : "🗑 Удалить историю"}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="relative flex h-full items-center justify-center px-10 pb-48 pt-16">
        {story.kind === "video" ? (
          <video src={story.url} controls autoPlay playsInline className="max-h-full max-w-full rounded-3xl" />
        ) : (
          <img src={story.url} alt="История" className="max-h-full max-w-full rounded-3xl" />
        )}

        {story.caption && (
          <div className="absolute inset-x-0 bottom-40 z-10 flex justify-center px-10">
            <p className="max-w-full rounded-2xl bg-black/50 px-4 py-2 text-center text-xl font-bold text-white backdrop-blur-sm">
              {story.caption}
            </p>
          </div>
        )}
      </div>

      {index > 0 && (
        <button type="button" onClick={() => setIndex((i) => i - 1)}
          className="absolute left-2 top-1/2 h-16 w-10 -translate-y-1/2 rounded-2xl bg-white/10 text-2xl text-white transition hover:bg-white/20">‹</button>
      )}
      {index < items.length - 1 && (
        <button type="button" onClick={() => setIndex((i) => i + 1)}
          className="absolute right-2 top-1/2 h-16 w-10 -translate-y-1/2 rounded-2xl bg-white/10 text-2xl text-white transition hover:bg-white/20">›</button>
      )}

      <div className="absolute bottom-0 left-0 right-0 flex justify-center p-4">
        <div className="w-full max-w-md space-y-3 rounded-3xl bg-black/50 p-4 backdrop-blur-xl">
          {isMine && (
            <div className="flex gap-2 text-xs text-white/90">
              <div className="flex-1 rounded-2xl bg-white/10 p-2">
                <p className="font-bold">👁 Просмотры · {viewers.length}</p>
                <p className="truncate text-white/70">
                  {viewers.length === 0 ? "Пока никто не смотрел" : viewers.map((v) => v.label).join(", ")}
                </p>
              </div>
              <div className="flex-1 rounded-2xl bg-white/10 p-2">
                <p className="font-bold">❤️ Лайки · {likedBy.length}</p>
                <p className="truncate text-white/70">
                  {likedBy.length === 0 ? "Пока никто не лайкнул" : likedBy.map((v) => v.label).join(", ")}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-3">
            <button type="button" onClick={toggleLike} className="text-2xl transition hover:scale-110" title="Лайк">
              {liked ? "❤️" : "🤍"}
            </button>
            <span className="text-sm font-bold text-white">{likes}</span>
          </div>

          <div className="max-h-32 space-y-2 overflow-y-auto">
            {comments.length === 0 && (
              <p className="text-sm text-white/50">Пока нет комментариев — будьте первым!</p>
            )}
            {comments.map((c) => (
              <div key={c.id} className="text-sm text-white">
                <span className="font-semibold">{c.author_label || "Пользователь"}:</span>{" "}
                <span className="text-white/90">{c.text}</span>
              </div>
            ))}
          </div>

          {commentError && (
            <p className="rounded-xl bg-red-500/20 px-3 py-2 text-xs text-red-300">{commentError}</p>
          )}

          <div className="flex gap-2">
            <input value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendComment()}
              placeholder="Написать комментарий..."
              className="min-w-0 flex-1 rounded-2xl bg-white/10 px-4 py-2.5 text-sm text-white outline-none placeholder:text-white/40" />
            <button type="button" onClick={sendComment} disabled={sending || !commentText.trim()}
              className="rounded-2xl bg-gradient-to-br from-orange-400 to-amber-500 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">
              Отправить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  // АВТОРИЗАЦИЯ

  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");

  // ПРОФИЛЬ

  const [myProfile, setMyProfile] = useState<Profile | null>(null);
  const [profileNickname, setProfileNickname] = useState("");
  const [profileBio, setProfileBio] = useState("");
  const [profileAvatarFile, setProfileAvatarFile] = useState<File | null>(null);
  const [profileAvatarPreview, setProfileAvatarPreview] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved, setProfileSaved] = useState("");
  const profileAvatarInputRef = useRef<HTMLInputElement | null>(null);

  // УВЕДОМЛЕНИЯ И ЗВУК

  const [soundOn, setSoundOn] = useState(true);
  const [soundVolume, setSoundVolume] = useState(70);
  const [notifyOn, setNotifyOn] = useState(true);

  // ИНТЕРФЕЙС

  const [chats, setChats] = useState<Chat[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [dark, setDark] = useState(false);
  const [blue, setBlue] = useState(false);
  const [settings, setSettings] = useState(false);
  const [circleOpen, setCircleOpen] = useState(false);
  const [circleError, setCircleError] = useState("");
  const [chatNotice, setChatNotice] = useState("");

  // ОБОИ ЧАТОВ

  const [wallpapers, setWallpapers] = useState<Record<string, number>>({});
  const [wpOpen, setWpOpen] = useState(false);

  // ЗАКРЫТЫЕ ЧАТЫ

  const [closedChats, setClosedChats] = useState<number[]>([]);

  // НОВЫЙ ЧАТ / ГРУППА

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatTab, setNewChatTab] = useState<"group" | "people">("group");
  const [contacts, setContacts] = useState<Profile[]>([]);
  const [emailQuery, setEmailQuery] = useState("");
  const [foundUsers, setFoundUsers] = useState<Profile[]>([]);
  const [groupName, setGroupName] = useState("");
  const [groupDescription, setGroupDescription] = useState("");
  const [groupAvatar, setGroupAvatar] = useState<File | null>(null);
  const [groupAvatarUrl, setGroupAvatarUrl] = useState("");
  const groupAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const [groupMembers, setGroupMembers] = useState<Profile[]>([]);
  const [newChatError, setNewChatError] = useState("");
  const [creatingChat, setCreatingChat] = useState(false);

  // УЧАСТНИКИ ГРУППЫ

  const [membersOpen, setMembersOpen] = useState<number | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [myRole, setMyRole] = useState("member");

  // НАСТРОЙКИ ГРУППЫ

  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const [gsName, setGsName] = useState("");
  const [gsDesc, setGsDesc] = useState("");
  const [gsAdd, setGsAdd] = useState(false);
  const [gsSend, setGsSend] = useState(true);
  const [gsSaving, setGsSaving] = useState(false);

  // ВЛОЖЕНИЯ

  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // СТИКЕРЫ

  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [stickerPanelOpen, setStickerPanelOpen] = useState(false);
  const [stickerMaker, setStickerMaker] = useState<StickerMaker | null>(null);
  const [stickerText, setStickerText] = useState("");
  const [stickerBusy, setStickerBusy] = useState(false);
  const stickerFileInputRef = useRef<HTMLInputElement | null>(null);

  // ИСТОРИИ

  const [stories, setStories] = useState<Story[]>([]);
  const [storyViewer, setStoryViewer] = useState<{ author: string; index: number } | null>(null);
  const [storyError, setStoryError] = useState("");
  const [myStoryNotice, setMyStoryNotice] = useState(false);
  const storyInputRef = useRef<HTMLInputElement | null>(null);
  const [storyPublish, setStoryPublish] = useState<StoryPublish | null>(null);
  const [storyCaption, setStoryCaption] = useState("");
  const [storyVisibility, setStoryVisibility] = useState<"all" | "contacts">("all");
  const [storyHours, setStoryHours] = useState<24 | 48>(24);
  const [contactEmails, setContactEmails] = useState<string[]>([]);
  const [storyBusy, setStoryBusy] = useState(false);

  // ЗАПИСЬ ГОЛОСА И КРУЖКОВ

  const [recording, setRecording] = useState<"audio" | "video" | null>(null);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const sendAfterStopRef = useRef(true);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  // ЗВОНКИ

  const [call, setCall] = useState<CallState>({ status: "idle", chatId: null, withVideo: false, peerName: "" });
  const [callMuted, setCallMuted] = useState(false);
  const [callCamOff, setCallCamOff] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);
  const callRef = useRef<CallState>(call);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const callChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const incomingRef = useRef<SignalPayload | null>(null);
  const myUidRef = useRef<string | null>(null);
  const peerUidRef = useRef<string | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
const ICE = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    {
      urls: [
        "turn:openrelay.metered.ca:80",
        "turn:openrelay.metered.ca:443",
        "turns:openrelay.metered.ca:443",
      ],
      username: "openrelayproject",
      credential: "openrelayproject",
    },
  ],
};


  useEffect(() => { callRef.current = call; }, [call]);

  useEffect(() => {
    return () => stopAllSounds();
  }, []);

  useEffect(() => {
    if (chatNotice) {
      const t = setTimeout(() => setChatNotice(""), 3000);
      return () => clearTimeout(t);
    }
  }, [chatNotice]);

  // ПОЛУЧЕНИЕ СЕССИИ

  useEffect(() => {
    let mounted = true;

    async function loadSession() {
      const { data, error } = await supabase.auth.getSession();
      if (!mounted) return;
      if (error) setAuthError(error.message);
      setSession(data.session);
      setAuthLoading(false);

      if (data.session && typeof Notification !== "undefined" && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
    }

    loadSession();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (!mounted) return;
      setSession(newSession);
      setAuthLoading(false);
    });

    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  // ЗАГРУЗКА МОЕГО ПРОФИЛЯ

  useEffect(() => {
    if (!session) return;

    (async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id,email,nickname,avatar_url,bio")
        .eq("id", session.user.id)
        .maybeSingle();

      const profile = (data as Profile) ?? {
        id: session.user.id,
        email: session.user.email ?? "",
        nickname: null,
        avatar_url: null,
        bio: null,
      };

      setMyProfile(profile);
      setProfileNickname(profile.nickname ?? "");
      setProfileBio(profile.bio ?? "");
      setProfileAvatarPreview(profile.avatar_url ?? "");
    })();
  }, [session]);

  // ФИРМЕННЫЕ ЗВУКИ TIMO

  function notifyNewMessage(chatName: string, text: string) {
    if (document.visibilityState === "visible") return;
    if (soundOn) playSound("messageIn");
    if (notifyOn && typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(`TIMO · ${chatName}`, { body: text });
    }
  }

  // СОХРАНЕНИЕ ПРОФИЛЯ

  async function saveProfile() {
    if (!session || !myProfile || profileSaving) return;
    setProfileSaving(true);
    setProfileSaved("");

    try {
      let avatarUrl = myProfile.avatar_url;

      if (profileAvatarFile) {
        const path = `avatars/${session.user.id}/${Date.now()}`;
        const { error: upErr } = await supabase.storage.from("timo-media").upload(path, profileAvatarFile);
        if (!upErr) {
          avatarUrl = supabase.storage.from("timo-media").getPublicUrl(path).data.publicUrl;
        } else {
          console.error("Не удалось загрузить аватарку:", upErr.message);
        }
      }

      const { error } = await supabase
        .from("profiles")
        .update({
          nickname: profileNickname.trim() || null,
          bio: profileBio.trim() || null,
          avatar_url: avatarUrl,
        })
        .eq("id", session.user.id);

      if (error) throw error;

      setMyProfile((prev) => prev ? { ...prev, nickname: profileNickname.trim() || null, bio: profileBio.trim() || null, avatar_url: avatarUrl } : prev);
      setProfileAvatarFile(null);
      setProfileSaved("Профиль сохранён!");
      setTimeout(() => setProfileSaved(""), 3000);
    } catch (error) {
      console.error("Не удалось сохранить профиль:", error);
      setProfileSaved("Ошибка сохранения профиля");
    } finally {
      setProfileSaving(false);
    }
  }

  // ВОССТАНОВЛЕНИЕ НАСТРОЕК

  useEffect(() => {
    try {
      const saved = localStorage.getItem("timo-wallpapers");
      if (saved) setWallpapers(JSON.parse(saved));
    } catch {}
    try {
      const savedClosed = localStorage.getItem("timo-closed-chats");
      if (savedClosed) setClosedChats(JSON.parse(savedClosed));
    } catch {}
    try {
      const savedSound = localStorage.getItem("timo-sound");
      if (savedSound !== null) {
        const enabled = savedSound === "1";
        setSoundOn(enabled);
        saveSoundSettings({ enabled });
      }
      const savedAudioSettings = localStorage.getItem("timo-sound-settings");
      if (savedAudioSettings) {
        const parsed = JSON.parse(savedAudioSettings);
        if (typeof parsed.volume === "number") {
          setSoundVolume(Math.round(Math.max(0, Math.min(1, parsed.volume)) * 100));
        }
        if (savedSound === null && typeof parsed.enabled === "boolean") {
          setSoundOn(parsed.enabled);
        }
      }
      const savedNotify = localStorage.getItem("timo-notify");
      if (savedNotify !== null) setNotifyOn(savedNotify === "1");
    } catch {}
  }, []);

  // КАНАЛ ЗВОНКОВ

  useEffect(() => {
    if (!session) return;

    myUidRef.current = session.user.id;

    const channel = supabase.channel("timo-call-signal", {
      config: { broadcast: { self: false } },
    });

    channel.on("broadcast", { event: "signal" }, ({ payload }) => {
      handleSignal(payload as SignalPayload);
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") callChannelRef.current = channel;
    });

    return () => {
      supabase.removeChannel(channel);
      callChannelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  function sendSignal(payload: SignalPayload) {
    callChannelRef.current?.send({ type: "broadcast", event: "signal", payload });
  }

  function handleSignal(payload: SignalPayload) {
    const myId = myUidRef.current;
    if (!myId) return;

    switch (payload.type) {
      case "offer": {
        if (payload.from === myId) return;
        if (callRef.current.status !== "idle") return;
        incomingRef.current = payload;
        peerUidRef.current = payload.from ?? null;
        playSound("incomingRingtone", { loop: true, restart: true });
        setCall({
          status: "incoming",
          chatId: payload.chatId ?? null,
          withVideo: !!payload.video,
          peerName: payload.fromEmail || "Собеседник",
        });
        break;
      }
      case "answer": {
        if (payload.to !== myId) return;
        const pc = pcRef.current;
        if (pc && callRef.current.status === "calling" && payload.sdp) {
          stopSound("ringback");
          peerUidRef.current = payload.from ?? null;
          pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)).catch(() => {});
          pendingIceRef.current.forEach((c) => pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}));
          pendingIceRef.current = [];
          setCall((prev) => ({ ...prev, status: "active" }));
        }
        break;
      }
      case "ice": {
        if (payload.to && payload.to !== myId) return;
        const pc = pcRef.current;
        if (pc && payload.candidate) {
          pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
        }
        break;
      }
      case "hangup": {
        if (payload.to && payload.to !== myId) return;
        endCall(false);
        break;
      }
    }
  }

  function wirePeer(pc: RTCPeerConnection, chatId: number, toUid: string | null) {
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal({ type: "ice", chatId, from: myUidRef.current ?? undefined, to: toUid ?? undefined, candidate: event.candidate.toJSON() });
      }
    };
    pc.ontrack = (event) => {
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = event.streams[0];
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = event.streams[0];
    };

    let connectedSoundPlayed = false;
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected" && !connectedSoundPlayed) {
        connectedSoundPlayed = true;
        stopSound("ringback");
        stopSound("incomingRingtone");
        playSound("callConnected");
      } else if (pc.connectionState === "failed") {
        stopSound("ringback");
        stopSound("incomingRingtone");
        playSound("connectionLost");
      }
    };
  }

  async function startCall(chat: Chat, video: boolean) {
    if (callRef.current.status !== "idle" || !session) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video });
      localStreamRef.current = stream;

      const pc = new RTCPeerConnection(ICE);
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      wirePeer(pc, chat.id, null);
      pcRef.current = pc;

      setCallMuted(false);
      setCallCamOff(false);
      setCall({ status: "calling", chatId: chat.id, withVideo: video, peerName: chat.name });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      sendSignal({
        type: "offer",
        chatId: chat.id,
        from: session.user.id,
        fromEmail: session.user.email,
        video,
        sdp: offer,
      });
      playSound("callStart");
      playSound("ringback", { loop: true, restart: true });
    } catch (error) {
      console.error("Не удалось начать звонок:", error);
      endCall(false);
    }
  }

  async function acceptCall() {
    const offer = incomingRef.current;
    if (!offer || !session) return;

    stopSound("incomingRingtone");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!offer.video });
      localStreamRef.current = stream;

      const pc = new RTCPeerConnection(ICE);
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      wirePeer(pc, offer.chatId ?? 0, offer.from ?? null);
      pcRef.current = pc;

      await pc.setRemoteDescription(new RTCSessionDescription(offer.sdp!));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      setCallMuted(false);
      setCallCamOff(false);
      setCall((prev) => ({ ...prev, status: "active" }));

      sendSignal({
        type: "answer",
        chatId: offer.chatId,
        from: session.user.id,
        to: offer.from,
        sdp: answer,
      });

      incomingRef.current = null;
    } catch (error) {
      console.error("Не удалось принять звонок:", error);
      endCall(true);
    }
  }

  function declineCall() {
    stopSound("incomingRingtone");
    playSound("callRejected");
    const offer = incomingRef.current;
    if (offer) {
      sendSignal({ type: "hangup", chatId: offer.chatId, from: myUidRef.current ?? undefined, to: offer.from });
    }
    incomingRef.current = null;
    endCall(false);
  }

  function endCall(notify: boolean) {
    const wasActive = callRef.current.status === "active" || call.status === "active";
    stopSound("ringback");
    stopSound("incomingRingtone");
    if (wasActive) playSound("callEnd");

    if (notify && peerUidRef.current) {
      sendSignal({ type: "hangup", from: myUidRef.current ?? undefined, to: peerUidRef.current });
    }

    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;

    try { pcRef.current?.close(); } catch {}
    pcRef.current = null;
    incomingRef.current = null;
    peerUidRef.current = null;
    setCallMuted(false);
    setCallCamOff(false);
    setCall({ status: "idle", chatId: null, withVideo: false, peerName: "" });
  }

  function toggleMute() {
    const next = !callMuted;
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setCallMuted(next);
    playSound(next ? "microphoneOff" : "microphoneOn");
  }

  function toggleCallCam() {
    const next = !callCamOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
    setCallCamOff(next);
    playSound(next ? "cameraOff" : "cameraOn");
  }

  useEffect(() => {
    if (call.withVideo && call.status !== "idle" && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [call.status, call.withVideo]);

  // ТАЙМЕРЫ

  useEffect(() => {
    if (recording) {
      setRecordSeconds(0);
      const id = setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      return () => clearInterval(id);
    }
  }, [recording]);

  useEffect(() => {
    if (call.status === "active") {
      setCallSeconds(0);
      const id = setInterval(() => setCallSeconds((s) => s + 1), 1000);
      return () => clearInterval(id);
    }
  }, [call.status]);

  // КОНТАКТЫ

  async function loadContacts() {
    if (!session) return;

    const { data: myChats } = await supabase
      .from("chat_members")
      .select("chat_id")
      .eq("user_id", session.user.id);

    if (!myChats || myChats.length === 0) { setContacts([]); return; }

    const chatIds = myChats.map((m) => Number(m.chat_id));

    const { data: others } = await supabase
      .from("chat_members")
      .select("user_id")
      .in("chat_id", chatIds)
      .neq("user_id", session.user.id);

    const uniq = [...new Set((others ?? []).map((o) => o.user_id))];
    if (uniq.length === 0) { setContacts([]); return; }

    const { data: profs } = await supabase
      .from("profiles")
      .select("id,email,nickname,avatar_url,bio")
      .in("id", uniq);

    setContacts((profs as Profile[]) ?? []);
  }

  // ЗАГРУЗКА ЧАТОВ

  type ChatRow = {
    id: unknown;
    name: string;
    avatar: string;
    avatar_url: string | null;
    description: string | null;
    color: string;
    is_group?: boolean;
    allow_members_add?: boolean;
    allow_members_send?: boolean;
  };

  async function loadChats() {
    if (!session) return;

    const { data: memberships } = await supabase
      .from("chat_members")
      .select("chat_id, role")
      .eq("user_id", session.user.id);

    const roleMap = new Map((memberships ?? []).map((m) => [Number(m.chat_id), m.role || "member"]));

    let rows: ChatRow[] | null = null;

    if (memberships && memberships.length > 0) {
      const ids = memberships.map((m) => Number(m.chat_id));
      const { data } = await supabase.from("chats").select("*").in("id", ids).order("id");
      rows = (data as ChatRow[]) ?? null;
    } else {
      const { data } = await supabase.from("chats").select("*").order("id");
      rows = (data as ChatRow[]) ?? null;
    }

    if (!rows) return;

    const loaded: Chat[] = rows.map((row: ChatRow) => ({
      id: Number(row.id),
      name: row.name,
      avatar: row.avatar,
      avatar_url: row.avatar_url ?? null,
      description: row.description ?? null,
      color: row.color,
      preview: "",
      time: "",
      unread: 0,
      messages: [],
      is_group: !!row.is_group,
      my_role: roleMap.get(Number(row.id)) ?? "member",
      allow_members_add: !!row.allow_members_add,
      allow_members_send: row.allow_members_send !== false,
    }));

    const { data: lastMessages } = await supabase
      .from("messages")
      .select("chat_id, text, created_at")
      .order("created_at", { ascending: false })
      .limit(500);

    if (lastMessages) {
      const seen = new Set<number>();
      for (const row of lastMessages) {
        const chatId = Number(row.chat_id);
        if (seen.has(chatId)) continue;
        seen.add(chatId);
        const chat = loaded.find((item) => item.id === chatId);
        if (chat) {
          chat.preview = row.text;
          chat.time = formatTime(row.created_at);
        }
      }
    }

    setChats(loaded);
    setActiveId((previous) => previous ?? loaded[0]?.id ?? null);
  }

  useEffect(() => { loadChats(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [session]);


  // СООБЩЕНИЯ ЧАТА + ЖИВОЕ ОБНОВЛЕНИЕ

  useEffect(() => {
    if (!session || activeId === null) return;

    function mapRow(row: MessageRow): Message {
      const url = row.file_path
        ? supabase.storage.from("timo-media").getPublicUrl(row.file_path).data.publicUrl
        : undefined;

      let name: string | undefined;
      let size: number | undefined;
      if (row.kind === "file" && row.text) {
        try {
          const parsed = JSON.parse(row.text);
          name = parsed.name;
          size = typeof parsed.size === "number" ? parsed.size : undefined;
        } catch {
          name = row.text;
        }
      }

      return {
        id: Number(row.id),
        text: row.text,
        time: formatTime(row.created_at),
        mine: row.user_id === session!.user.id,
        kind: row.kind || "text",
        url,
        name,
        size,
      };
    }

    async function loadMessages() {
      const { data } = await supabase
        .from("messages")
        .select("*")
        .eq("chat_id", activeId)
        .order("created_at");
      if (!data) return;

      const loaded = data.map(mapRow);
      setChats((previous) =>
        previous.map((chat) => (chat.id === activeId ? { ...chat, messages: loaded } : chat))
      );
    }

    loadMessages();

    const chatName = chats.find((c) => c.id === activeId)?.name ?? "Чат";

    const channel = supabase
      .channel(`chat-${activeId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `chat_id=eq.${activeId}` },
        (payload) => {
          const newMessage = mapRow(payload.new as MessageRow);
          setChats((previous) =>
            previous.map((chat) =>
              chat.id === activeId
                ? {
                    ...chat,
                    preview: newMessage.kind === "text" ? newMessage.text : newMessage.name || "Вложение",
                    time: newMessage.time,
                    messages: chat.messages.some((i) => i.id === newMessage.id)
                      ? chat.messages
                      : [...chat.messages, newMessage],
                  }
                : chat
            )
          );

          if (!newMessage.mine) {
            notifyNewMessage(chatName, newMessage.kind === "text" ? newMessage.text : newMessage.name || "Вложение");
          }
        }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, activeId]);

  // ИСТОРИИ

  async function getContactEmails(): Promise<string[]> {
    if (!session) return [];
    const { data: myChats } = await supabase.from("chat_members").select("chat_id").eq("user_id", session.user.id);
    if (!myChats || myChats.length === 0) return [];
    const ids = myChats.map((m) => Number(m.chat_id));
    const { data: others } = await supabase
      .from("chat_members")
      .select("user_id")
      .in("chat_id", ids)
      .neq("user_id", session.user.id);
    const uniq = [...new Set((others ?? []).map((o) => o.user_id))];
    if (uniq.length === 0) return [];
    const { data: profs } = await supabase.from("profiles").select("email").in("id", uniq);
    return (profs ?? []).map((p) => p.email);
  }

  async function fetchStories() {
    if (!session) return;
    const emails = await getContactEmails();
    setContactEmails(emails);

    const { data } = await supabase.from("stories").select("*").order("created_at", { ascending: false });
    if (!data) return;

    const now = Date.now();
    const myEmail = session.user.email ?? "";
    const loaded = data
      .filter((row) => {
        if (row.expires_at && new Date(row.expires_at).getTime() <= now) return false;
        if (row.visibility === "contacts" && row.author !== myEmail && !emails.includes(row.author)) return false;
        return true;
      })
      .map((row) => ({
        id: row.id,
        author: row.author || "?",
        kind: row.kind || "image",
        caption: row.caption ?? null,
        url: supabase.storage.from("timo-media").getPublicUrl(row.file_path).data.publicUrl,
      }));

    setStories(loaded);
  }

  useEffect(() => {
    if (!session) return;

    fetchStories();

    const channel = supabase
      .channel("timo-stories")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "stories" }, () => {
        fetchStories();
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  function pickStoryFile(file: File | undefined | null) {
    if (!file) return;
    const kind = file.type.startsWith("video") ? "video" : "image";
    setStoryPublish({ file, url: URL.createObjectURL(file), kind });
    setStoryCaption("");
    setStoryVisibility("all");
    setStoryHours(24);
  }

  async function publishStory() {
    if (!storyPublish || !session || storyBusy) return;
    setStoryBusy(true);
    setStoryError("");

    const kind = storyPublish.kind;
    const path = `stories/${session.user.id}/${Date.now()}`;

    const { error: uploadError } = await supabase.storage.from("timo-media").upload(path, storyPublish.file);

    if (uploadError) {
      setStoryError(`Не удалось загрузить файл: ${uploadError.message}`);
      setStoryBusy(false);
      return;
    }

    const expiresAt = new Date(Date.now() + storyHours * 60 * 60 * 1000).toISOString();

    let saved = await supabase.from("stories").insert({
      kind, file_path: path, author: session.user.email,
      expires_at: expiresAt, caption: storyCaption.trim() || null, visibility: storyVisibility,
    });

    if (saved.error) {
      saved = await supabase.from("stories").insert({ kind, file_path: path, author: session.user.email, expires_at: expiresAt });
    }
    if (saved.error) {
      saved = await supabase.from("stories").insert({ kind, file_path: path, author: session.user.email });
    }

    if (saved.error) {
      setStoryError(`Не удалось опубликовать: ${saved.error.message}`);
    } else {
      URL.revokeObjectURL(storyPublish.url);
      setStoryPublish(null);
      setMyStoryNotice(true);
      await fetchStories();
    }

    setStoryBusy(false);
  }

  const myEmail = session?.user?.email ?? "";

  const storyGroups = useMemo(() => {
    const map = new Map<string, Story[]>();
    for (const s of stories) {
      const list = map.get(s.author) ?? [];
      list.push(s);
      map.set(s.author, list);
    }
    return Array.from(map.entries()).map(([author, items]) => ({ author, items }));
  }, [stories]);

  const myStoryGroup = storyGroups.find((g) => g.author === myEmail) ?? null;

  // ПОИСК ЛЮДЕЙ ПО ПОЧТЕ

  async function searchProfiles(q: string) {
    setEmailQuery(q);
    const term = q.trim();
    if (!term || !session) { setFoundUsers([]); return; }

    const { data } = await supabase
      .from("profiles")
      .select("id,email,nickname,avatar_url,bio")
      .ilike("email", `%${term}%`)
      .neq("id", session.user.id)
      .limit(5);

    setFoundUsers((data as Profile[]) ?? []);
  }

  // ЛИЧНЫЙ ЧАТ

  async function openPrivateChat(user: Profile) {
    if (!session || creatingChat) return;
    setCreatingChat(true);
    setNewChatError("");

    try {
      const { data: mine } = await supabase.from("chat_members").select("chat_id").eq("user_id", session.user.id);
      const { data: theirs } = await supabase.from("chat_members").select("chat_id").eq("user_id", user.id);

      if (mine && theirs) {
        const theirsIds = new Set(theirs.map((t) => Number(t.chat_id)));
        const common = mine.map((m) => Number(m.chat_id)).filter((id) => theirsIds.has(id));
        if (common.length > 0) {
          const { data: existing } = await supabase.from("chats").select("id,is_group").in("id", common);
          const personal = (existing ?? []).find((c) => !c.is_group);
          if (personal) {
            setNewChatOpen(false);
            setEmailQuery("");
            setFoundUsers([]);
            setActiveId(Number(personal.id));
            return;
          }
        }
      }

      const { data: chat, error: chatErr } = await supabase
        .from("chats")
        .insert({ name: (user.nickname || user.email.split("@")[0] || user.email), avatar: "👤", color: "bg-blue-500" })
        .select()
        .single();

      if (chatErr || !chat) throw chatErr ?? new Error("Не удалось создать чат");

      await supabase.from("chat_members").insert([
        { chat_id: chat.id, user_id: session.user.id },
        { chat_id: chat.id, user_id: user.id },
      ]);

      await loadChats();
      await loadContacts();
      setNewChatOpen(false);
      setEmailQuery("");
      setFoundUsers([]);
      setActiveId(Number(chat.id));
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Не удалось создать чат";
      console.error(msg);
      setNewChatError(msg);
    } finally {
      setCreatingChat(false);
    }
  }

  // СОЗДАНИЕ ГРУППЫ

  function pickGroupAvatar(file: File | undefined | null) {
    if (!file) return;
    setGroupAvatar(file);
    setGroupAvatarUrl(URL.createObjectURL(file));
  }

  async function createGroup() {
    if (!session || creatingChat || !groupName.trim()) return;
    setCreatingChat(true);
    setNewChatError("");

    try {
      let avatarUrl: string | null = null;

      if (groupAvatar) {
        const path = `avatars/${session.user.id}/${Date.now()}`;
        const { error: upErr } = await supabase.storage.from("timo-media").upload(path, groupAvatar);
        if (!upErr) {
          avatarUrl = supabase.storage.from("timo-media").getPublicUrl(path).data.publicUrl;
        } else {
          console.error("Не удалось загрузить аватарку:", upErr.message);
        }
      }

      const { data: chat, error: chatErr } = await supabase
        .from("chats")
        .insert({
          name: groupName.trim(),
          avatar: "👥",
          avatar_url: avatarUrl,
          description: groupDescription.trim() || null,
          color: "bg-violet-500",
          is_group: true,
          allow_members_add: false,
          allow_members_send: true,
        })
        .select()
        .single();

      if (chatErr || !chat) throw chatErr ?? new Error("Не удалось создать группу");

      const rows = [
        { chat_id: chat.id, user_id: session.user.id, role: "admin" },
        ...groupMembers.map((m) => ({ chat_id: chat.id, user_id: m.id, role: "member" })),
      ];

      const { error: memErr } = await supabase.from("chat_members").insert(rows);
      if (memErr) throw memErr;

      await loadChats();
      await loadContacts();
      setNewChatOpen(false);
      setNewChatTab("group");
      setGroupName("");
      setGroupDescription("");
      setGroupAvatar(null);
      setGroupAvatarUrl("");
      setGroupMembers([]);
      setEmailQuery("");
      setFoundUsers([]);
      setActiveId(Number(chat.id));
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Не удалось создать группу";
      console.error(msg);
      setNewChatError(msg);
    } finally {
      setCreatingChat(false);
    }
  }

  // НАСТРОЙКИ ГРУППЫ

  function openGroupSettings() {
    if (!activeChat) return;
    setGsName(activeChat.name);
    setGsDesc(activeChat.description ?? "");
    setGsAdd(activeChat.allow_members_add);
    setGsSend(activeChat.allow_members_send);
    setGroupSettingsOpen(true);
  }

  async function saveGroupSettings() {
    if (!activeChat || gsSaving) return;
    setGsSaving(true);

    const { error } = await supabase.from("chats").update({
      name: gsName.trim() || activeChat.name,
      description: gsDesc.trim() || null,
      allow_members_add: gsAdd,
      allow_members_send: gsSend,
    }).eq("id", activeChat.id);

    if (error) console.error("Не удалось сохранить настройки:", error.message);

    await loadChats();
    setGroupSettingsOpen(false);
    setGsSaving(false);
  }

  // УЧАСТНИКИ ГРУППЫ

  async function loadMembers(chatId: number) {
    const { data: mem } = await supabase
      .from("chat_members")
      .select("user_id, role")
      .eq("chat_id", chatId);

    if (!mem) return;

    const { data: profs } = await supabase
      .from("profiles")
      .select("id,email,nickname")
      .in("id", mem.map((m) => m.user_id));

    const labels = new Map((profs ?? []).map((p) => [p.id, p.nickname || p.email]));
    setMembers(mem.map((m) => ({ user_id: m.user_id, role: m.role || "member", email: labels.get(m.user_id) || "Участник" })));
    setMyRole(mem.find((m) => m.user_id === session?.user.id)?.role ?? "member");
  }

  async function openMembers(chat: Chat) {
    setMembersOpen(chat.id);
    await loadMembers(chat.id);
    await loadContacts();
  }

  async function addToGroup(user: Profile) {
    if (!membersOpen || !session) return;
    await supabase.from("chat_members").insert({ chat_id: membersOpen, user_id: user.id, role: "member" });
    await loadMembers(membersOpen);
    setEmailQuery("");
    setFoundUsers([]);
  }

  async function removeMember(user: Member) {
    if (!membersOpen) return;
    if (!confirm(`Удалить ${user.email} из группы?`)) return;
    await supabase.from("chat_members").delete().eq("chat_id", membersOpen).eq("user_id", user.user_id);
    await loadMembers(membersOpen);
  }

  async function toggleAdmin(user: Member) {
    if (!membersOpen) return;
    const next = user.role === "admin" ? "member" : "admin";
    await supabase.from("chat_members").update({ role: next }).eq("chat_id", membersOpen).eq("user_id", user.user_id);
    await loadMembers(membersOpen);
  }

  async function leaveGroup() {
    if (!membersOpen || !session) return;
    if (!confirm("Покинуть группу?")) return;
    await supabase.from("chat_members").delete().eq("chat_id", membersOpen).eq("user_id", session.user.id);
    setMembersOpen(null);
    setActiveId(null);
    await loadChats();
  }

  // ЗАКРЫТИЕ ЧАТОВ

  function closeChat(chatId: number) {
    setClosedChats((prev) => {
      const next = prev.includes(chatId) ? prev : [...prev, chatId];
      try { localStorage.setItem("timo-closed-chats", JSON.stringify(next)); } catch {}
      return next;
    });
    if (activeId === chatId) setActiveId(null);
  }

  function restoreChat(chatId: number) {
    setClosedChats((prev) => {
      const next = prev.filter((id) => id !== chatId);
      try { localStorage.setItem("timo-closed-chats", JSON.stringify(next)); } catch {}
      return next;
    });
  }

  // РЕГИСТРАЦИЯ И ВХОД

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    setAuthNotice("");

    try {
      if (authMode === "register") {
        const { data, error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: { emailRedirectTo: `${window.location.origin}/` },
        });

        if (error) throw error;

        if (data.session) {
          setAuthNotice("Аккаунт успешно создан!");
          playSound("loginSuccess");
        }
        else setAuthNotice("Проверь почту и перейди по ссылке подтверждения аккаунта.");

        if (data.user) {
          await supabase.from("profiles").insert({ id: data.user.id, email: data.user.email ?? authEmail.trim() });

          const { data: newChat } = await supabase
            .from("chats")
            .insert({ name: "Мой чат", avatar: "🐱", color: "bg-orange-500" })
            .select()
            .single();

          if (newChat) {
            await supabase.from("chat_members").insert({ chat_id: newChat.id, user_id: data.user.id });
          }
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword });
        if (error) throw error;
        playSound("loginSuccess");
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : "Не удалось выполнить операцию.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    endCall(false);
    const { error } = await supabase.auth.signOut();
    if (error) setAuthError(error.message);
  }

  const activeChat = chats.find((chat) => chat.id === activeId);

  const openChats = useMemo(
    () => chats.filter((chat) => !closedChats.includes(chat.id)),
    [chats, closedChats]
  );

  const closedChatsList = useMemo(
    () => chats.filter((chat) => closedChats.includes(chat.id)),
    [chats, closedChats]
  );

  const filteredChats = useMemo(() => {
    const query = search.trim().toLowerCase();
    return openChats.filter((chat) => chat.name.toLowerCase().includes(query));
  }, [openChats, search]);

  // ПРАВА В АКТИВНОМ ЧАТЕ

  function canSend(): boolean {
    if (!activeChat) return false;
    if (activeChat.is_group && activeChat.my_role !== "admin" && !activeChat.allow_members_send) {
      setChatNotice("Писать в этой группе могут только администраторы");
      return false;
    }
    return true;
  }

  const canAddMembersHere = activeChat
    ? (activeChat.my_role === "admin" || activeChat.allow_members_add)
    : false;

  // ОФОРМЛЕНИЕ

  const accent = blue ? "from-blue-500 to-indigo-500" : "from-orange-400 to-amber-500";
  const panel = dark ? "liquid liquid-dark text-white" : "liquid text-stone-800";
  const glassCard = dark ? "liquid liquid-dark" : "liquid";
  const glassBtn = dark ? "liquid liquid-dark liquid-hover" : "liquid liquid-hover";
  const secondary = dark ? "text-stone-400" : "text-stone-500";
  const muted = dark ? "hover:bg-white/10" : "hover:bg-white/60";
  const myLabel = myProfile?.nickname || myEmail.split("@")[0] || "Я";

  function setWallpaper(chatId: number, index: number) {
    setWallpapers((prev) => {
      const next = { ...prev, [String(chatId)]: index };
      try { localStorage.setItem("timo-wallpapers", JSON.stringify(next)); } catch {}
      return next;
    });
  }

  const wallpaperIndex = activeId !== null ? wallpapers[String(activeId)] ?? 0 : 0;
  const currentWallpaper = WALLPAPERS[wallpaperIndex] ?? WALLPAPERS[0];

  // ФАЙЛЫ СООБЩЕНИЙ

  async function insertMessage(payload: { text: string; kind: string; file_path?: string }): Promise<boolean> {
    if (activeId === null || !session) return false;
    const { error } = await supabase.from("messages").insert({
      chat_id: activeId,
      user_id: session.user.id,
      ...payload,
    });
    if (error) {
      console.error("Не удалось отправить сообщение:", error.message);
      playSound("sendError");
      return false;
    }
    return true;
  }

  async function uploadMessage(kind: "voice" | "video" | "image" | "file", blob: Blob, ext: string, label: string): Promise<boolean> {
    if (activeId === null || !session) return false;
    if (!canSend()) return false;

    const path = `${session.user.id}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from("timo-media").upload(path, blob);

    if (uploadError) {
      console.error("Не удалось загрузить файл:", uploadError.message);
      playSound("sendError");
      return false;
    }

    const sent = await insertMessage({ text: label, kind, file_path: path });
    if (sent) playSound("fileSent");
    return sent;
  }

  function pickAttachment(file: File | undefined | null) {
    setAttachMenuOpen(false);
    if (!file) return;

    const kind = file.type.startsWith("image") ? "image" : file.type.startsWith("video") ? "video" : "file";
    if (pending) URL.revokeObjectURL(pending.url);
    setPending({ file, url: URL.createObjectURL(file), kind });
  }

  function removePending() {
    if (pending) URL.revokeObjectURL(pending.url);
    setPending(null);
  }

  const pendingKindLabel = pending
    ? pending.kind === "image" ? "Фото" : pending.kind === "video" ? "Видео" : "Документ"
    : "";

  async function sendPending() {
    if (!pending || activeId === null || !session) return;
    if (!canSend()) return;

    const { file, kind } = pending;
    const ext = (file.name.split(".").pop() || "bin").toLowerCase();
    const label = kind === "image" ? "Фото" : kind === "video" ? "Видео" : JSON.stringify({ name: file.name, size: file.size });

    const sent = await uploadMessage(kind, file, ext, label);
    if (!sent) return;
    URL.revokeObjectURL(pending.url);
    setPending(null);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      await sendPending();
      return;
    }
    const text = message.trim();
    if (!text || activeId === null || !session) return;
    if (!canSend()) return;

    const sent = await insertMessage({ text, kind: "text" });
    if (sent) {
      playSound("messageOut");
      setMessage("");
    }
  }

  // СТИКЕРЫ

  async function loadStickers() {
    if (!session) return;
    const { data } = await supabase.from("stickers").select("id,file_path").order("created_at", { ascending: false });
    setStickers((data ?? []).map((r) => ({
      id: Number(r.id),
      url: supabase.storage.from("timo-media").getPublicUrl(r.file_path).data.publicUrl,
    })));
  }

  useEffect(() => { loadStickers(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [session]);

  async function sendStickerImage(st: Sticker) {
    if (activeId === null || !session) return;
    if (!canSend()) return;
    const { data: row } = await supabase.from("stickers").select("file_path").eq("id", st.id).maybeSingle();
    if (!row) return;
    const sent = await insertMessage({ text: "Стикер", kind: "sticker", file_path: row.file_path });
    if (sent) {
      playSound("reaction");
      setStickerPanelOpen(false);
    }
  }

  function wrapStickerText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let current = "";
    for (const w of words) {
      const test = current ? current + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && current) { lines.push(current); current = w; }
      else current = test;
    }
    if (current) lines.push(current);
    return lines;
  }

  async function makeSticker() {
    if (!stickerMaker || !session || stickerBusy) return;
    setStickerBusy(true);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Не удалось открыть изображение"));
        img.src = stickerMaker.url;
      });

      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas недоступен");

      const scale = Math.min(size / img.width, size / img.height);
      ctx.drawImage(img, (size - img.width * scale) / 2, (size - img.height * scale) / 2, img.width * scale, img.height * scale);

      if (stickerText.trim()) {
        ctx.font = "bold 44px sans-serif";
        ctx.textAlign = "center";
        const lines = wrapStickerText(ctx, stickerText.trim(), size - 60);
        lines.forEach((line, i) => {
          const y = size - 28 - (lines.length - 1 - i) * 54;
          ctx.lineWidth = 8;
          ctx.strokeStyle = "rgba(0,0,0,0.75)";
          ctx.strokeText(line, size / 2, y);
          ctx.fillStyle = "#fff";
          ctx.fillText(line, size / 2, y);
        });
      }

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Не удалось сохранить картинку");

      const path = `stickers/${session.user.id}/${Date.now()}.png`;
      const { error: upErr } = await supabase.storage.from("timo-media").upload(path, blob);
      if (upErr) throw upErr;

      const { error: insErr } = await supabase.from("stickers").insert({ owner: session.user.id, file_path: path });
      if (insErr) throw insErr;

      URL.revokeObjectURL(stickerMaker.url);
      setStickerMaker(null);
      setStickerText("");
      await loadStickers();
    } catch (error) {
      console.error("Не удалось создать стикер:", error);
      alert(`Не удалось создать стикер: ${error instanceof Error ? error.message : "ошибка"}`);
    } finally {
      setStickerBusy(false);
    }
  }

  // КОПИРОВАНИЕ И УДАЛЕНИЕ СООБЩЕНИЙ

  async function copyMessage(item: Message) {
    if (item.kind !== "text") return;
    try {
      await navigator.clipboard.writeText(item.text);
    } catch {
      console.error("Не удалось скопировать сообщение");
    }
  }

  async function deleteMessage(item: Message) {
    if (!confirm("Удалить это сообщение?")) return;
    const { error } = await supabase.from("messages").delete().eq("id", item.id);
    if (error) {
      console.error("Не удалось удалить сообщение:", error.message);
      return;
    }
    setChats((previous) =>
      previous.map((chat) =>
        chat.id === activeId
          ? { ...chat, messages: chat.messages.filter((m) => m.id !== item.id) }
          : chat
      )
    );
  }

  // ГОЛОСОВАЯ ЗАПИСЬ

  async function startAudioRecording() {
    if (!canSend()) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = pickRecorderMime(false);
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      sendAfterStopRef.current = true;

      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        if (!sendAfterStopRef.current) return;
        const ext = (recorder.mimeType || "audio/webm").includes("mp4") ? "mp4" : "webm";
        await uploadMessage("voice", new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" }), ext, "Голосовое сообщение");
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording("audio");
      playSound("voiceStart");
    } catch (error) {
      console.error("Нет доступа к микрофону:", error);
    }
  }

  function stopRecording(send: boolean) {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    sendAfterStopRef.current = send;
    if (send) playSound(recording === "video" ? "circleStop" : "voiceStop");
    recorder.stop();
    mediaRecorderRef.current = null;
    setRecording(null);
  }

  // ВИДЕОКРУЖОК

  async function openCircle() {
    setCircleError("");
    setCircleOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      previewStreamRef.current = stream;
    } catch (error) {
      console.error("Нет доступа к камере:", error);
      setCircleError("Нет доступа к камере. Разреши доступ в браузере и попробуй снова.");
    }
  }

  useEffect(() => {
    if (circleOpen && videoPreviewRef.current && previewStreamRef.current) {
      videoPreviewRef.current.srcObject = previewStreamRef.current;
    }
  }, [circleOpen, recording]);

  function closeCircle() {
    if (recording === "video") { stopRecording(false); return; }
    previewStreamRef.current?.getTracks().forEach((track) => track.stop());
    previewStreamRef.current = null;
    setCircleOpen(false);
    setCircleError("");
  }

  async function recordCircle() {
    const stream = previewStreamRef.current;
    if (!stream) {
      setCircleError("Камера недоступна. Закрой окно, разреши доступ и открой снова.");
      return;
    }
    if (recording === "video") return;

    try {
      const mimeType = pickRecorderMime(true);
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

      chunksRef.current = [];
      sendAfterStopRef.current = true;

      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        previewStreamRef.current = null;
        setCircleOpen(false);
        setCircleError("");
        if (!sendAfterStopRef.current) return;
        const ext = (recorder.mimeType || "video/webm").includes("mp4") ? "mp4" : "webm";
        await uploadMessage("video", new Blob(chunksRef.current, { type: recorder.mimeType || "video/webm" }), ext, "Видеокружок");
      };

      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording("video");
      playSound("circleStart");
    } catch (error) {
      console.error("Запись не поддерживается:", error);
      setCircleError("Запись видео не поддерживается этим браузером.");
    }
  }

  // ЭКРАН ЗАГРУЗКИ

  if (authLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#ffd9a3] via-[#ff8fb8] to-[#7c6cf6]">
        <div className="text-center">
          <img src="/icons/logo.png" alt="TIMO" className="mx-auto h-20 w-20" />
          <h1 className="mt-3 text-3xl font-black text-stone-800">TIMO</h1>
          <p className="mt-3 text-sm text-stone-700">Загружаем мессенджер...</p>
        </div>
      </main>
    );
  }

  // ЭКРАН ВХОДА

  if (!session) {
    return (
      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-br from-[#ffd9a3] via-[#ff8fb8] to-[#7c6cf6] p-5">
        <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-orange-300/50 blur-[110px]" />
        <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-indigo-400/40 blur-[110px]" />

        <div className="liquid relative w-full max-w-md rounded-[32px] p-7 shadow-2xl sm:p-10">
          <div className="mb-8 text-center">
            <img src="/icons/logo.png" alt="TIMO" className="mx-auto mb-4 h-20 w-20" />
            <h1 className="text-4xl font-black tracking-tight text-stone-800">TIMO</h1>
            <p className="mt-2 text-[10px] font-bold tracking-[0.3em] text-stone-400">YOUR MESSENGER</p>
          </div>

          <h2 className="text-center text-2xl font-black text-stone-800">
            {authMode === "register" ? "Создать аккаунт" : "С возвращением!"}
          </h2>
          <p className="mb-7 mt-2 text-center text-sm text-stone-500">
            {authMode === "register" ? "Присоединяйся к миру TIMO" : "Войди, чтобы продолжить общение"}
          </p>

          <form onSubmit={handleAuth} className="space-y-4">
            <input type="email" required autoComplete="email" value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)} placeholder="Электронная почта"
              className="w-full rounded-2xl border border-white bg-white/75 px-4 py-4 text-sm text-stone-800 outline-none focus:ring-2 focus:ring-orange-300" />
            <input type="password" required minLength={6}
              autoComplete={authMode === "register" ? "new-password" : "current-password"}
              value={authPassword} onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Пароль (минимум 6 символов)"
              className="w-full rounded-2xl border border-white bg-white/75 px-4 py-4 text-sm text-stone-800 outline-none focus:ring-2 focus:ring-orange-300" />

            {authError && <div className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-600">{authError}</div>}
            {authNotice && <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{authNotice}</div>}

            <button type="submit" disabled={authBusy}
              className="w-full rounded-2xl bg-gradient-to-r from-orange-400 to-amber-500 p-4 font-bold text-white shadow-lg transition hover:scale-[1.02] disabled:opacity-50">
              {authBusy ? "Подождите..." : authMode === "register" ? "Зарегистрироваться" : "Войти"}
            </button>
          </form>

          <button type="button"
            onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setAuthError(""); setAuthNotice(""); }}
            className="mt-6 w-full text-center text-sm font-bold text-orange-600 transition hover:text-orange-700">
            {authMode === "register" ? "Уже есть аккаунт? Войти" : "Нет аккаунта? Зарегистрироваться"}
          </button>

          <p className="mt-8 text-center text-xs text-stone-400">TIMO · Общение становится ближе 🧡</p>
        </div>
      </main>
    );
  }

  // ОСНОВНОЙ ИНТЕРФЕЙС

  return (
    <main className={`min-h-screen overflow-hidden transition-colors duration-500 ${dark ? "bg-gradient-to-br from-[#241442] via-[#3b1160] to-[#0f0a33]" : "bg-gradient-to-br from-[#ffd9a3] via-[#ff8fb8] to-[#7c6cf6]"}`}>
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className={`absolute -left-40 -top-40 h-[560px] w-[560px] rounded-full blur-[130px] ${blue ? "bg-blue-400/40" : "bg-orange-300/50"}`} />
        <div className={`absolute -bottom-40 -right-40 h-[560px] w-[560px] rounded-full blur-[130px] ${dark ? "bg-indigo-500/30" : "bg-amber-200/60"}`} />
      </div>

      <div className="relative mx-auto flex min-h-screen max-w-[1600px] p-2 sm:p-4 lg:p-6">
        <section className={`w-full overflow-hidden rounded-[28px] shadow-2xl lg:rounded-[36px] ${panel}`} style={{ minHeight: "calc(100vh - 48px)" }}>
          <div className="flex w-full">
            {/* БОКОВАЯ ПАНЕЛЬ */}

            <aside className={`flex w-full shrink-0 flex-col border-r lg:w-[360px] xl:w-[390px] ${dark ? "border-white/10" : "border-white/60"} ${activeId !== null && !settings ? "hidden lg:flex" : "flex"}`}>
              <div className="flex items-center justify-between px-6 pb-4 pt-7">
                <div className="flex items-center gap-3">
                  <img src="/icons/logo.png" alt="TIMO" className="h-12 w-12" />
                  <div>
                    <h1 className="text-2xl font-black tracking-tight">TIMO</h1>
                    <p className={`text-[10px] font-semibold tracking-[0.25em] ${secondary}`}>YOUR MESSENGER</p>
                  </div>
                </div>

                <button type="button" onClick={() => setSettings((v) => !v)} className={`rounded-2xl p-2 ${glassBtn}`} title="Настройки">
                  <Icon name="gear" size={26} />
                </button>
              </div>

              {/* РЯД ИСТОРИЙ */}

              <div className="flex gap-3 overflow-x-auto px-5 pb-4 pt-1">
                <button type="button" onClick={() => storyInputRef.current?.click()}
                  className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-full bg-white/60 shadow-inner ring-1 ring-white/70 transition hover:scale-105 dark:bg-white/10"
                  title="Добавить историю">
                  <Icon name="story-add" size={34} />
                </button>

                {myStoryGroup && (
                  <button type="button" key="my-stories"
                    onClick={() => setStoryViewer({ author: myStoryGroup.author, index: 0 })}
                    className="relative shrink-0 rounded-full p-[3px] ring-2 ring-amber-400"
                    style={{ background: "linear-gradient(135deg,#f97316,#ec4899,#8b5cf6)" }}
                    title="Моя история">
                    <div className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br ${accent}`}>
                      {profileAvatarPreview ? (
                        <img src={profileAvatarPreview} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <span className="font-bold text-white">{myLabel[0]?.toUpperCase()}</span>
                      )}
                    </div>
                  </button>
                )}

                {storyGroups.filter((g) => g.author !== myEmail).map((group) => (
                  <button type="button" key={group.author}
                    onClick={() => setStoryViewer({ author: group.author, index: 0 })}
                    className="relative shrink-0 rounded-full p-[3px]"
                    style={{ background: "linear-gradient(135deg,#f97316,#ec4899,#8b5cf6)" }}
                    title={group.author}>
                    <div className={`flex h-12 w-12 items-center justify-center rounded-full font-bold text-white bg-gradient-to-br ${accent}`}>
                      {group.author[0]?.toUpperCase() ?? "?"}
                    </div>
                  </button>
                ))}
              </div>

              {myStoryNotice && myStoryGroup && (
                <button type="button"
                  onClick={() => { setStoryViewer({ author: myStoryGroup.author, index: 0 }); setMyStoryNotice(false); }}
                  className={`mx-5 mb-2 rounded-xl bg-gradient-to-r from-orange-400 to-amber-500 px-3 py-2.5 text-sm font-bold text-white shadow-lg transition hover:scale-[1.01]`}>
                  👁 Просмотреть мою историю
                </button>
              )}

              {storyError && (
                <p className="mx-5 mb-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-500">{storyError}</p>
              )}

              <input ref={storyInputRef} type="file" accept="image/*,video/*" className="hidden"
                onChange={(e) => { pickStoryFile(e.target.files?.[0]); e.target.value = ""; }} />

              {settings ? (
                <div className="flex-1 overflow-y-auto px-5 pb-6">
                  <button type="button" onClick={() => setSettings(false)} className={`mb-6 rounded-xl px-3 py-2 text-sm ${glassBtn}`}>← Назад к чатам</button>

                  <h2 className="mb-5 text-2xl font-black">Настройки</h2>

                  {/* ПРОФИЛЬ */}

                  <div className={`mb-4 rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">Мой профиль</p>

                    <div className="mt-3 flex items-center gap-4">
                      <button type="button" onClick={() => profileAvatarInputRef.current?.click()}
                        className={`h-16 w-16 shrink-0 overflow-hidden rounded-2xl ${dark ? "bg-white/10" : "bg-white/70"} ${profileAvatarPreview ? "" : "flex items-center justify-center"}`}
                        title="Сменить аватарку">
                        {profileAvatarPreview ? (
                          <img src={profileAvatarPreview} alt="Аватар" className="h-full w-full object-cover" />
                        ) : (
                          <span className="text-2xl">📷</span>
                        )}
                      </button>
                      <p className={`text-xs ${secondary}`}>Нажмите на квадрат, чтобы выбрать аватарку</p>
                      <input ref={profileAvatarInputRef} type="file" accept="image/*" className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          setProfileAvatarFile(f);
                          setProfileAvatarPreview(f ? URL.createObjectURL(f) : myProfile?.avatar_url ?? "");
                          e.target.value = "";
                        }} />
                    </div>

                    <input value={profileNickname} onChange={(e) => setProfileNickname(e.target.value)}
                      placeholder="Ник (как вас видят другие)..."
                      className={`mt-3 w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                    <textarea value={profileBio} onChange={(e) => setProfileBio(e.target.value)}
                      placeholder="Описание профиля (о себе)..."
                      rows={2}
                      className={`mt-2 w-full resize-none rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                    <button type="button" onClick={saveProfile} disabled={profileSaving}
                      className="mt-3 w-full rounded-xl bg-gradient-to-r from-orange-400 to-amber-500 p-3 text-sm font-bold text-white disabled:opacity-40">
                      {profileSaving ? "Сохраняем..." : "Сохранить профиль"}
                    </button>

                    {profileSaved && <p className={`mt-2 text-xs ${profileSaved.includes("Ошибка") ? "text-red-500" : "text-emerald-500"}`}>{profileSaved}</p>}
                  </div>

                  {/* ОФОРМЛЕНИЕ */}

                  <div className={`mb-4 rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">Оформление</p>
                    <p className={`mt-1 text-sm ${secondary}`}>Выбери внешний вид TIMO</p>

                    <button type="button" onClick={() => setDark((v) => !v)} className={`mt-4 flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
                      <span>🌙 Тёмная тема</span><span>{dark ? "Включена" : "Выключена"}</span>
                    </button>

                    <button type="button" onClick={() => setBlue((v) => !v)} className={`mt-2 flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
                      <span>🎨 Синяя тема</span><span>{blue ? "Включена" : "Выключена"}</span>
                    </button>
                  </div>

                  {/* УВЕДОМЛЕНИЯ И ЗВУК */}

                  <div className={`mb-4 rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">Уведомления и звук</p>

                    <button type="button" onClick={() => {
                      setNotifyOn((v) => { const n = !v; try { localStorage.setItem("timo-notify", n ? "1" : "0"); } catch {} return n; });
                      if (typeof Notification !== "undefined" && Notification.permission === "default") {
                        Notification.requestPermission().catch(() => {});
                      }
                    }} className={`mt-3 flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
                      <span>🔔 Системные уведомления</span><span>{notifyOn ? "Включены" : "Выключены"}</span>
                    </button>

                    <button type="button" onClick={() => {
                      const next = !soundOn;
                      setSoundOn(next);
                      try { localStorage.setItem("timo-sound", next ? "1" : "0"); } catch {}
                      saveSoundSettings({ enabled: next });
                      if (next) playSound("messageIn", { restart: true });
                      else stopAllSounds();
                    }} className={`mt-2 flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
                      <span>🔊 Звуки TIMO</span><span>{soundOn ? "Включены" : "Выключены"}</span>
                    </button>

                    <div className={`mt-3 rounded-xl p-3 ${dark ? "bg-white/5" : "bg-white/50"}`}>
                      <div className="mb-2 flex items-center justify-between text-sm">
                        <label htmlFor="timo-sound-volume" className="font-medium">Громкость</label>
                        <span className={secondary}>{soundVolume}%</span>
                      </div>
                      <input
                        id="timo-sound-volume"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={soundVolume}
                        disabled={!soundOn}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          setSoundVolume(value);
                          saveSoundSettings({ volume: value / 100 });
                        }}
                        className="w-full accent-orange-500 disabled:opacity-40"
                      />
                      <button type="button" disabled={!soundOn} onClick={() => playSound("messageIn", { restart: true })}
                        className={`mt-3 w-full rounded-xl px-3 py-2 text-xs font-bold ${glassBtn} disabled:opacity-40`}>
                        ▶ Проверить звучание
                      </button>
                    </div>
                  </div>

                  {/* ЗАКРЫТЫЕ ЧАТЫ */}

                  <div className={`mb-4 rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">Закрытые чаты</p>
                    {closedChatsList.length === 0 ? (
                      <p className={`mt-2 text-sm ${secondary}`}>Пока нет закрытых чатов</p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {closedChatsList.map((chat) => (
                          <div key={chat.id} className={`flex items-center justify-between gap-2 rounded-xl p-2 ${glassBtn}`}>
                            <span className="truncate text-sm">{chat.avatar} {chat.name}</span>
                            <button type="button" onClick={() => restoreChat(chat.id)} className="shrink-0 text-xs font-bold text-orange-500">Вернуть</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* АККАУНТ */}

                  <div className={`rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">Аккаунт</p>
                    <p className={`mt-2 break-all text-sm ${secondary}`}>{session.user.email}</p>
                    <button type="button" onClick={handleLogout}
                      className="mt-4 w-full rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-500 transition hover:bg-red-500/20">
                      Выйти из аккаунта
                    </button>
                  </div>

                  {/* О ПРИЛОЖЕНИИ */}

                  <div className={`mt-4 rounded-2xl p-4 ${glassCard}`}>
                    <p className="font-bold">О приложении</p>
                    <p className={`mt-2 text-sm ${secondary}`}>TIMO — мессенджер с собственным характером.</p>
                    <div className={`mt-3 space-y-1 text-xs ${secondary}`}>
                      <p>Версия приложения: {APP_VERSION}</p>
                      <p>Группы с настройками · Стикеры · Истории с текстом · Звонки · Обои</p>
                      <p>Сделано с 🧡 в TIMO</p>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="px-5 pb-4 pt-1">
                    <div className={`flex items-center gap-3 rounded-2xl px-4 py-3 ${glassCard}`}>
                      <span className={`text-xl ${secondary}`}>⌕</span>
                      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Поиск по чатам..."
                        className="w-full bg-transparent text-sm outline-none placeholder:text-stone-400" />
                    </div>
                  </div>

                  <div className="flex items-center justify-between px-6 pb-3">
                    <p className="text-xs font-bold uppercase tracking-widest">Сообщения</p>
                    <div className="flex items-center gap-2">
                      <span className={`text-xs ${secondary}`}>{filteredChats.length} чата</span>
                      <button type="button" onClick={() => {
                        setNewChatOpen(true);
                        setNewChatError("");
                        setNewChatTab("group");
                        loadContacts();
                      }}
                        className={`rounded-xl px-2.5 py-1 text-sm font-bold ${glassBtn}`} title="Новая группа или чат">+</button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto px-3 pb-5">
                    {filteredChats.length === 0 && (
                      <div className="flex flex-col items-center px-4 py-10">
                        <Icon name="chat" size={64} />
                        <p className={`mt-4 text-center text-sm ${secondary}`}>Пока нет чатов — нажмите «+»</p>
                      </div>
                    )}

                    {filteredChats.map((chat) => (
                      <div key={chat.id} role="button" tabIndex={0}
                        onClick={() => { setActiveId(chat.id); setSettings(false); }}
                        onKeyDown={(e) => { if (e.key === "Enter") { setActiveId(chat.id); setSettings(false); } }}
                        className={`group/item mb-1 flex w-full cursor-pointer items-center gap-3 rounded-2xl p-3 text-left transition ${activeId === chat.id ? (dark ? "bg-white/15" : "bg-white/80 shadow-sm") : muted}`}>
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl">
                          {chat.avatar_url ? (
                            <img src={chat.avatar_url} alt="" className="h-12 w-12 object-cover" />
                          ) : (
                            <div className={`flex h-12 w-12 items-center justify-center rounded-2xl ${chat.color} text-lg font-bold text-white`}>{chat.avatar}</div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-sm font-bold">{chat.name}</p>
                            <span className={`shrink-0 text-[10px] ${secondary}`}>{chat.time}</span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className={`truncate text-xs ${secondary}`}>{chat.preview || (chat.is_group ? "Группа" : "")}</p>
                            {chat.unread > 0 && (
                              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[10px] font-bold text-white">{chat.unread}</span>
                            )}
                          </div>
                        </div>

                        <button type="button" onClick={(e) => { e.stopPropagation(); closeChat(chat.id); }}
                          className={`shrink-0 rounded-lg p-1 text-xs opacity-0 transition group-hover/item:opacity-100 hover:text-red-500 ${dark ? "hover:bg-white/20" : "hover:bg-black/10"}`}
                          title="Закрыть чат">✕</button>
                      </div>
                    ))}
                  </div>

                  <div className={`border-t p-4 ${dark ? "border-white/10" : "border-white/60"}`}>
                    <div className={`flex items-center gap-3 rounded-2xl p-3 ${glassBtn}`}>
                      <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-2xl">
                        {profileAvatarPreview ? (
                          <img src={profileAvatarPreview} alt="" className="h-11 w-11 object-cover" />
                        ) : (
                          <div className={`flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br ${accent} font-bold text-white`}>
                            {(myProfile?.nickname?.[0] || myEmail[0] || "T").toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold">{myLabel}</p>
                        <p className={`truncate text-xs ${secondary}`}>{myProfile?.bio || session.user.email}</p>
                      </div>
                      <button type="button" onClick={() => setSettings(true)} className={secondary} title="Настройки аккаунта">•••</button>
                    </div>
                  </div>
                </>
              )}
            </aside>

            {/* ОКНО ПЕРЕПИСКИ */}

            <section className={`flex min-w-0 flex-1 flex-col ${activeId !== null && !settings ? "flex" : "hidden lg:flex"}`}>
              {activeChat ? (
                <>
                  <header className={`relative flex items-center justify-between border-b px-4 py-4 sm:px-7 ${dark ? "border-white/10" : "border-white/60"}`}>
                    <div className="flex min-w-0 items-center gap-3">
                      <button type="button" onClick={() => setActiveId(null)} className={`rounded-xl p-2 lg:hidden ${glassBtn}`}>←</button>

                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl">
                        {activeChat.avatar_url ? (
                          <img src={activeChat.avatar_url} alt="" className="h-11 w-11 object-cover" />
                        ) : (
                          <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${activeChat.color} font-bold text-white`}>{activeChat.avatar}</div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="truncate font-bold">{activeChat.name}</p>
                        <p className={`truncate text-xs ${secondary}`}>
                          {activeChat.is_group
                            ? (activeChat.description || `Группа · ${activeChat.my_role === "admin" ? "вы админ" : ""}`)
                            : "Личный чат"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {activeChat.is_group && (
                        <>
                          <button type="button" onClick={() => openMembers(activeChat)} className={`rounded-xl p-2.5 ${glassBtn}`} title="Участники">👥</button>
                          {activeChat.my_role === "admin" && (
                            <button type="button" onClick={openGroupSettings} className={`rounded-xl p-2.5 ${glassBtn}`} title="Настройки группы">
                              <Icon name="gear" size={22} />
                            </button>
                          )}
                        </>
                      )}
                      <button type="button" onClick={() => setWpOpen((v) => !v)} className={`rounded-xl p-2.5 ${glassBtn}`} title="Обои чата">🎨</button>
                      <button type="button" onClick={() => startCall(activeChat, false)} className={`rounded-xl p-2.5 ${glassBtn}`} title="Голосовой звонок">
                        <Icon name="phone" size={24} />
                      </button>
                      <button type="button" onClick={() => startCall(activeChat, true)} className={`rounded-xl p-2.5 ${glassBtn}`} title="Видеозвонок">
                        <Icon name="cam-flip" size={24} />
                      </button>
                    </div>

                    {wpOpen && (
                      <div className={`lg-attach absolute right-4 top-full z-40 mt-2 rounded-2xl p-3 shadow-2xl ${glassCard}`}>
                        <p className="mb-2 text-xs font-bold uppercase tracking-widest">Обои чата</p>
                        <div className="flex gap-2">
                          {WALLPAPERS.map((w, i) => (
                            <button key={w.name} type="button"
                              onClick={() => { setWallpaper(activeChat.id, i); setWpOpen(false); }}
                              className={`h-14 w-14 rounded-xl border-2 transition hover:scale-105 ${wallpaperIndex === i ? "border-white ring-2 ring-orange-300" : "border-white/40"}`}
                              style={w.css ? { background: w.css } : undefined}
                              title={w.name} />
                          ))}
                        </div>
                      </div>
                    )}
                  </header>

                  <div className={`flex flex-1 flex-col overflow-y-auto px-4 py-6 sm:px-8 ${currentWallpaper.dark ? "text-white" : ""}`} style={currentWallpaper.css ? { background: currentWallpaper.css } : undefined}>
                    {activeChat.messages.length === 0 && (
                      <div className="flex flex-1 items-center justify-center">
                        <p className={`text-sm ${secondary}`}>Пока пусто — напишите первое сообщение!</p>
                      </div>
                    )}

                    {activeChat.messages.length > 0 && (
                      <div className="mb-6 text-center">
                        <span className={`rounded-full px-4 py-2 text-[10px] font-semibold ${dark ? "bg-white/10 text-stone-400" : "bg-white/70 text-stone-500"}`}>СЕГОДНЯ</span>
                      </div>
                    )}

                    {activeChat.messages.map((item) => (
                      <div key={item.id} className={`group mb-3 flex ${item.mine ? "justify-end" : "justify-start"}`}>
                        <div className={`max-w-[85%] rounded-[22px] px-4 py-3 sm:max-w-[65%] ${
                          item.mine
                            ? `rounded-br-md bg-gradient-to-br ${accent} text-white shadow-lg`
                            : dark ? "rounded-bl-md bg-white/10" : "rounded-bl-md border border-white/70 bg-white/65"
                        }`}>
                          {item.kind === "sticker" && item.url ? (
                            <img src={item.url} alt="Стикер" className="max-h-40 w-auto rounded-2xl" />
                          ) : item.kind === "sticker" ? (
                            <p className="text-6xl leading-none">{item.text}</p>
                          ) : item.kind === "voice" && item.url ? (
                            <audio controls src={item.url} className="block h-10" />
                          ) : item.kind === "video" && item.url ? (
                            <video controls playsInline src={item.url} className="max-h-72 rounded-2xl" />
                          ) : item.kind === "image" && item.url ? (
                            <img src={item.url} alt="Фото" className="max-h-72 rounded-2xl object-cover" />
                          ) : item.kind === "file" && item.url ? (
                            <a href={item.url} download={item.name ?? "файл"}
                              className={`flex items-center gap-3 rounded-2xl px-3 py-2 ${item.mine ? "bg-white/20" : dark ? "bg-black/20" : "bg-black/10"}`}>
                              <span className="text-2xl">📄</span>
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-bold">{item.name ?? "Файл"}</span>
                                <span className={`block text-xs ${item.mine ? "text-white/75" : secondary}`}>
                                  {item.size ? formatBytes(item.size) : "Документ"}
                                </span>
                              </span>
                              <span className="ml-auto text-lg">⬇</span>
                            </a>
                          ) : (
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{item.text}</p>
                          )}

                          <div className="mt-1 flex items-center justify-end gap-1">
                            <p className={`text-[10px] ${item.mine ? "text-white/75" : secondary}`}>
                              {item.time} {item.mine ? "✓✓" : ""}
                            </p>

                            <div className="flex gap-1 opacity-0 transition group-hover:opacity-100">
                              {item.kind === "text" && (
                                <button type="button" onClick={() => copyMessage(item)}
                                  className={`rounded-lg px-1.5 py-0.5 text-xs ${dark ? "hover:bg-white/20" : "hover:bg-black/10"}`}
                                  title="Скопировать">⧉</button>
                              )}
                              {item.mine && (
                                <button type="button" onClick={() => deleteMessage(item)}
                                  className={`rounded-lg px-1.5 py-0.5 text-xs hover:text-red-500 ${dark ? "hover:bg-white/20" : "hover:bg-black/10"}`}
                                  title="Удалить">✕</button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="relative px-4 pb-5 sm:px-7 sm:pb-7">
                    {chatNotice && (
                      <p className="mb-2 rounded-xl bg-red-500/10 px-3 py-2 text-center text-xs text-red-500">{chatNotice}</p>
                    )}

                    {pending && (
                      <div className={`lg-attach mb-2 flex items-center gap-3 rounded-[24px] p-3 ${glassCard}`}>
                        {pending.kind === "image" ? (
                          <img src={pending.url} alt="Предпросмотр" className="h-14 w-14 rounded-xl object-cover" />
                        ) : pending.kind === "video" ? (
                          <video src={pending.url} muted autoPlay loop playsInline className="h-14 w-14 rounded-xl object-cover" />
                        ) : (
                          <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-black/10 text-2xl">📄</span>
                        )}

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold">{pending.file.name}</p>
                          <p className={`text-xs ${secondary}`}>
                            {pendingKindLabel} · {formatBytes(pending.file.size)} · готово к отправке
                          </p>
                        </div>

                        <button type="button" onClick={removePending} className={`rounded-xl px-3 py-2 ${glassBtn}`} title="Убрать">✕</button>
                      </div>
                    )}

                    {stickerPanelOpen && (
                      <div className={`lg-attach mb-2 rounded-[24px] p-3 ${glassCard}`}>
                        <div className="mb-2 flex items-center justify-between">
                          <p className="text-xs font-bold uppercase tracking-widest">Стикеры</p>
                          <button type="button" onClick={() => setStickerPanelOpen(false)} className={`rounded-lg px-2 py-1 text-xs ${glassBtn}`}>✕</button>
                        </div>

                        <div className="mb-3 flex flex-wrap gap-1">
                          {QUICK_EMOJI.map((e) => (
                            <button key={e} type="button"
                              onClick={() => setMessage((m) => (m ? m + " " : "") + e)}
                              className={`h-10 w-10 rounded-xl text-2xl transition hover:scale-110 ${glassBtn}`}>{e}</button>
                          ))}
                        </div>

                        {stickers.length > 0 && (
                          <div className="mb-3 grid max-h-40 grid-cols-4 gap-2 overflow-y-auto">
                            {stickers.map((st) => (
                              <button key={st.id} type="button" onClick={() => sendStickerImage(st)}
                                className="overflow-hidden rounded-xl bg-white/50 p-1 transition hover:scale-105 dark:bg-white/10">
                                <img src={st.url} alt="Стикер" className="h-20 w-full object-contain" />
                              </button>
                            ))}
                          </div>
                        )}

                        <button type="button" onClick={() => stickerFileInputRef.current?.click()}
                          className="w-full rounded-xl bg-gradient-to-r from-orange-400 to-amber-500 p-2.5 text-sm font-bold text-white">
                          🎨 Сделать свой стикер
                        </button>
                        <input ref={stickerFileInputRef} type="file" accept="image/*" className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) { setStickerMaker({ file: f, url: URL.createObjectURL(f) }); setStickerText(""); setStickerPanelOpen(false); }
                            e.target.value = "";
                          }} />
                      </div>
                    )}

                    {attachMenuOpen && (
                      <div className={`lg-attach absolute bottom-full left-4 z-40 mb-2 w-48 rounded-2xl p-2 shadow-2xl sm:left-7 ${glassCard}`}>
                        {[
                          { label: "🖼 Фото", open: () => photoInputRef.current?.click() },
                          { label: "📷 Камера", open: () => cameraInputRef.current?.click() },
                          { label: "🎬 Видео", open: () => videoInputRef.current?.click() },
                          { label: "📄 Файл", open: () => fileInputRef.current?.click() },
                        ].map((option) => (
                          <button key={option.label} type="button" onClick={option.open}
                            className={`block w-full rounded-xl px-3 py-2.5 text-left text-sm ${dark ? "hover:bg-white/10" : "hover:bg-white/60"}`}>
                            {option.label}
                          </button>
                        ))}
                      </div>
                    )}

                    <form onSubmit={sendMessage} className={`flex items-center gap-2 rounded-[24px] p-2 ${glassCard}`}>
                      {recording === "audio" ? (
                        <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-3">
                          <span className="text-red-500">● Запись · {recordSeconds} с</span>
                          <span className={`truncate text-sm ${secondary}`}>Говорите... нажмите стрелку, чтобы отправить</span>
                        </div>
                      ) : (
                        <>
                          <button type="button" onClick={() => { setAttachMenuOpen((v) => !v); setStickerPanelOpen(false); }} className={`rounded-xl p-3 text-xl ${glassBtn} ${secondary}`} title="Вложения">+</button>
                          <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickAttachment(e.target.files?.[0])} />
                          <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickAttachment(e.target.files?.[0])} />
                          <input ref={videoInputRef} type="file" accept="video/*" className="hidden" onChange={(e) => pickAttachment(e.target.files?.[0])} />
                          <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => pickAttachment(e.target.files?.[0])} />

                          <button type="button" onClick={() => { setStickerPanelOpen((v) => !v); setAttachMenuOpen(false); }} className={`rounded-xl p-3 text-2xl ${glassBtn}`} title="Стикеры и эмодзи">😊</button>

                          {!pending && (
                            <input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Написать сообщение..."
                              className="min-w-0 flex-1 bg-transparent px-2 py-3 text-sm outline-none placeholder:text-stone-400" />
                          )}
                          {pending && (
                            <span className={`min-w-0 flex-1 truncate px-2 py-3 text-sm ${secondary}`}>
                              Вложение выбрано — жмите ↑
                            </span>
                          )}
                        </>
                      )}

                      {recording === "audio" && (
                        <button type="button" onClick={() => stopRecording(false)} className={`rounded-xl p-3 ${glassBtn}`} title="Отменить запись">✕</button>
                      )}

                      {recording !== "audio" && (
                        <button type="button" onClick={openCircle} className={`rounded-xl p-3 ${glassBtn}`} title="Видеокружок">
                          <Icon name="video" size={22} />
                        </button>
                      )}

                      <button
                        type={recording === "audio" ? "button" : "submit"}
                        onClick={recording === "audio" ? () => stopRecording(true) : undefined}
                        disabled={recording !== "audio" && !message.trim() && !pending}
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${accent} text-xl font-bold text-white shadow-lg transition hover:scale-105 disabled:opacity-40 ${recording === "audio" ? "animate-pulse" : ""}`}
                        title={recording === "audio" ? "Отправить голосовое" : "Отправить"}>
                        ↑
                      </button>

                      {recording === null && (
                        <button type="button" onClick={startAudioRecording} className={`rounded-xl p-3 ${glassBtn}`} title="Голосовое сообщение">
                          <Icon name="mic" size={22} />
                        </button>
                      )}
                    </form>

                    <p className={`mt-3 text-center text-[10px] ${secondary}`}>TIMO · Общение становится ближе</p>
                  </div>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                  <img src="/icons/logo.png" alt="TIMO" className="mb-5 h-24 w-24" />
                  <h2 className="text-3xl font-black">Добро пожаловать в TIMO</h2>
                  <p className={`mt-3 max-w-sm text-sm ${secondary}`}>Выбери чат слева или создайте группу через «+».</p>
                </div>
              )}
            </section>
          </div>
        </section>
      </div>

      {/* НОВЫЙ ЧАТ / ГРУППА */}

      {newChatOpen && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-7 shadow-2xl ${panel}`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-2xl font-black">Новый разговор</h2>
              <button type="button" onClick={() => setNewChatOpen(false)} className={`rounded-xl px-3 py-2 ${glassBtn}`}>✕</button>
            </div>

            <div className={`mb-5 flex rounded-2xl p-1 ${glassCard}`}>
              <button type="button" onClick={() => { setNewChatTab("group"); setEmailQuery(""); setFoundUsers([]); loadContacts(); }}
                className={`flex-1 rounded-xl px-3 py-2 text-sm font-bold ${newChatTab === "group" ? "bg-gradient-to-br from-orange-400 to-amber-500 text-white" : ""}`}>
                Группа
              </button>
              <button type="button" onClick={() => { setNewChatTab("people"); setEmailQuery(""); setFoundUsers([]); loadContacts(); }}
                className={`flex-1 rounded-xl px-3 py-2 text-sm font-bold ${newChatTab === "people" ? "bg-gradient-to-br from-orange-400 to-amber-500 text-white" : ""}`}>
                Люди
              </button>
            </div>

            {newChatError && (
              <p className="mb-3 rounded-2xl bg-red-500/10 p-3 text-sm text-red-500">{newChatError}</p>
            )}

            {newChatTab === "group" ? (
              <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
                <div className="flex items-center gap-4">
                  <button type="button" onClick={() => groupAvatarInputRef.current?.click()}
                    className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl ${dark ? "bg-white/10" : "bg-white/70"} ${groupAvatarUrl ? "" : "flex items-center justify-center"}`}
                    title="Выбрать аватарку группы">
                    {groupAvatarUrl ? (
                      <img src={groupAvatarUrl} alt="Аватарка группы" className="h-full w-full object-cover" />
                    ) : (
                      <span className="text-2xl">📷</span>
                    )}
                  </button>
                  <p className={`text-xs ${secondary}`}>Нажмите, чтобы выбрать аватарку группы</p>
                  <input ref={groupAvatarInputRef} type="file" accept="image/*" className="hidden"
                    onChange={(e) => pickGroupAvatar(e.target.files?.[0])} />
                </div>

                <input value={groupName} onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Название группы..."
                  className={`w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                <textarea value={groupDescription} onChange={(e) => setGroupDescription(e.target.value)}
                  placeholder="Описание группы (необязательно)..."
                  rows={2}
                  className={`w-full resize-none rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                <input value={emailQuery} onChange={(e) => searchProfiles(e.target.value)}
                  placeholder="Добавить участников: контакты или поиск по почте..."
                  className={`w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                {groupMembers.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {groupMembers.map((m) => (
                      <span key={m.id} className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs ${dark ? "bg-white/10" : "bg-white/70"}`}>
                        {m.nickname || m.email.split("@")[0]}
                        <button type="button" onClick={() => setGroupMembers((prev) => prev.filter((x) => x.id !== m.id))} className="text-red-500">✕</button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  {(emailQuery.trim() ? foundUsers : contacts).map((user) => (
                    <button key={user.id} type="button"
                      onClick={() => {
                        if (groupMembers.some((m) => m.id === user.id)) return;
                        setGroupMembers((prev) => [...prev, user]);
                        setEmailQuery("");
                        setFoundUsers([]);
                      }}
                      className={`flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${glassBtn}`}>
                      <div className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br ${accent} text-xs font-bold text-white`}>
                        {(user.nickname?.[0] ?? user.email[0])?.toUpperCase()}
                      </div>
                      <span className="min-w-0 flex-1 truncate text-sm">{user.nickname || user.email}</span>
                      <span className="shrink-0 text-xs font-bold text-orange-500">+ Добавить</span>
                    </button>
                  ))}

                  {!emailQuery.trim() && contacts.length === 0 && (
                    <p className={`text-sm ${secondary}`}>Пока нет контактов — можно создать группу без участников и добавить людей позже.</p>
                  )}
                </div>

                <button type="button" onClick={createGroup} disabled={creatingChat || !groupName.trim()}
                  className="w-full rounded-2xl bg-gradient-to-r from-orange-400 to-amber-500 p-3 font-bold text-white disabled:opacity-40">
                  {creatingChat ? "Создаём..." : groupMembers.length === 0 ? "Создать группу (можно без участников)" : "Создать группу"}
                </button>
              </div>
            ) : (
              <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                {!emailQuery.trim() && (
                  <>
                    <p className="text-xs font-bold uppercase tracking-widest">Контакты</p>
                    {contacts.length === 0 && (
                      <p className={`text-sm ${secondary}`}>Пока нет контактов — воспользуйтесь поиском по почте ниже.</p>
                    )}
                    {contacts.map((user) => (
                      <button key={user.id} type="button" disabled={creatingChat}
                        onClick={() => openPrivateChat(user)}
                        className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition ${glassBtn}`}>
                        <div className={`flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br ${accent} font-bold text-white`}>
                          {user.avatar_url ? (
                            <img src={user.avatar_url} alt="" className="h-full w-full object-cover" />
                          ) : (
                            (user.nickname?.[0] ?? user.email[0])?.toUpperCase()
                          )}
                        </div>
                        <span className="min-w-0 flex-1 truncate text-sm">{user.nickname || user.email.split("@")[0]}</span>
                        <span className={`shrink-0 text-xs ${secondary}`}>{user.email}</span>
                      </button>
                    ))}
                    <p className={`pt-2 text-xs ${secondary}`}>Или найдите нового человека по почте:</p>
                  </>
                )}

                <input value={emailQuery} onChange={(e) => searchProfiles(e.target.value)}
                  placeholder="Поиск по электронной почте..."
                  className={`w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

                {foundUsers.map((user) => (
                  <button key={user.id} type="button" disabled={creatingChat}
                    onClick={() => openPrivateChat(user)}
                    className={`flex w-full items-center gap-3 rounded-2xl p-3 text-left transition ${glassBtn}`}>
                    <div className={`flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br ${accent} font-bold text-white`}>
                      {(user.nickname?.[0] ?? user.email[0])?.toUpperCase()}
                    </div>
                    <span className="min-w-0 flex-1 truncate text-sm">{user.nickname || user.email}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* НАСТРОЙКИ ГРУППЫ */}

      {groupSettingsOpen && activeChat && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-7 shadow-2xl ${panel}`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-2xl font-black">Настройки группы</h2>
              <button type="button" onClick={() => setGroupSettingsOpen(false)} className={`rounded-xl px-3 py-2 ${glassBtn}`}>✕</button>
            </div>

            <input value={gsName} onChange={(e) => setGsName(e.target.value)} placeholder="Название группы"
              className={`mb-3 w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

            <textarea value={gsDesc} onChange={(e) => setGsDesc(e.target.value)} placeholder="Описание группы..." rows={2}
              className={`mb-3 w-full resize-none rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

            <button type="button" onClick={() => setGsAdd((v) => !v)} className={`mb-2 flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
              <span>👤 Добавлять участников</span>
              <span className="font-bold">{gsAdd ? "все" : "только админы"}</span>
            </button>

            <button type="button" onClick={() => setGsSend((v) => !v)} className={`flex w-full items-center justify-between rounded-xl p-3 ${glassBtn}`}>
              <span>💬 Писать сообщения</span>
              <span className="font-bold">{gsSend ? "все" : "только админы"}</span>
            </button>

            <button type="button" onClick={saveGroupSettings} disabled={gsSaving}
              className="mt-4 w-full rounded-2xl bg-gradient-to-r from-orange-400 to-amber-500 p-3 font-bold text-white disabled:opacity-40">
              {gsSaving ? "Сохраняем..." : "Сохранить настройки"}
            </button>
          </div>
        </div>
      )}

      {/* УЧАСТНИКИ ГРУППЫ */}

      {membersOpen !== null && activeChat && (
        <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-7 shadow-2xl ${panel}`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-2xl font-black">Участники</h2>
              <button type="button" onClick={() => setMembersOpen(null)} className={`rounded-xl px-3 py-2 ${glassBtn}`}>✕</button>
            </div>

            <p className={`mb-4 text-sm ${secondary}`}>
              {members.length} участн. {myRole === "admin" ? "· Вы админ" : ""}
            </p>

            {canAddMembersHere && (
              <>
                {contacts.filter((c) => !members.some((m) => m.user_id === c.id)).length > 0 && (
                  <>
                    <p className="mb-2 text-xs font-bold uppercase tracking-widest">Из контактов</p>
                    <div className="mb-3 flex flex-wrap gap-2">
                      {contacts.filter((c) => !members.some((m) => m.user_id === c.id)).map((c) => (
                        <button key={c.id} type="button" onClick={() => addToGroup(c)}
                          className={`rounded-full px-3 py-1.5 text-xs font-bold ${glassBtn}`}>
                          + {c.nickname || c.email.split("@")[0]}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <input value={emailQuery} onChange={(e) => searchProfiles(e.target.value)}
                  placeholder="Добавить по почте..."
                  className={`mb-3 w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />
                {foundUsers.map((user) => (
                  <button key={user.id} type="button" onClick={() => addToGroup(user)}
                    className={`mb-2 flex w-full items-center gap-3 rounded-2xl p-2.5 text-left transition ${glassBtn}`}>
                    <span className="min-w-0 flex-1 truncate text-sm">{user.nickname || user.email}</span>
                    <span className="shrink-0 text-xs font-bold text-orange-500">+ Добавить</span>
                  </button>
                ))}
              </>
            )}

            <div className="max-h-56 space-y-2 overflow-y-auto">
              {members.map((m) => (
                <div key={m.user_id} className={`flex items-center gap-2 rounded-2xl p-2.5 ${dark ? "bg-white/5" : "bg-white/50"}`}>
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${accent} text-xs font-bold text-white`}>
                    {m.email[0]?.toUpperCase() ?? "?"}
                  </div>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {m.email}{m.user_id === session.user.id ? " (вы)" : ""}
                    {m.role === "admin" && <span className="ml-1 text-[10px] font-bold text-amber-500">админ</span>}
                  </span>

                  {myRole === "admin" && m.user_id !== session.user.id && (
                    <>
                      <button type="button" onClick={() => toggleAdmin(m)}
                        className={`shrink-0 rounded-lg px-1.5 py-1 text-[10px] font-bold ${m.role === "admin" ? "text-stone-500" : "text-amber-500"}`}
                        title={m.role === "admin" ? "Снять админа" : "Сделать админом"}>
                        {m.role === "admin" ? "снять" : "↑ админ"}
                      </button>
                      <button type="button" onClick={() => removeMember(m)}
                        className="shrink-0 rounded-lg p-1 text-xs hover:text-red-500" title="Удалить участника">✕</button>
                    </>
                  )}
                </div>
              ))}
            </div>

            <button type="button" onClick={leaveGroup}
              className="mt-5 w-full rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-500 transition hover:bg-red-500/20">
              Покинуть группу
            </button>
          </div>
        </div>
      )}

      {/* ПРЕДОСМОТР ИСТОРИИ */}

      {storyPublish && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/80 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-5 shadow-2xl ${panel}`}>
            <h2 className="mb-3 text-xl font-black">Публикация истории</h2>

            <div className="mb-3 flex max-h-72 items-center justify-center overflow-hidden rounded-2xl bg-black/20">
              {storyPublish.kind === "video" ? (
                <video src={storyPublish.url} autoPlay muted loop playsInline className="max-h-72 w-full object-contain" />
              ) : (
                <img src={storyPublish.url} alt="Предпросмотр" className="max-h-72 w-full object-contain" />
              )}
            </div>

            <input value={storyCaption} onChange={(e) => setStoryCaption(e.target.value)}
              placeholder="Текст на истории (необязательно)..."
              className={`mb-3 w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

            <div className="mb-2 flex gap-2">
              <button type="button" onClick={() => setStoryVisibility("all")}
                className={`flex-1 rounded-xl p-2.5 text-sm font-bold ${glassBtn} ${storyVisibility === "all" ? "ring-2 ring-orange-400" : ""}`}>Всем</button>
              <button type="button" onClick={() => setStoryVisibility("contacts")}
                className={`flex-1 rounded-xl p-2.5 text-sm font-bold ${glassBtn} ${storyVisibility === "contacts" ? "ring-2 ring-orange-400" : ""}`}>Только контактам</button>
            </div>

            <div className="mb-4 flex gap-2">
              <button type="button" onClick={() => setStoryHours(24)}
                className={`flex-1 rounded-xl p-2.5 text-sm font-bold ${glassBtn} ${storyHours === 24 ? "ring-2 ring-orange-400" : ""}`}>24 часа</button>
              <button type="button" onClick={() => setStoryHours(48)}
                className={`flex-1 rounded-xl p-2.5 text-sm font-bold ${glassBtn} ${storyHours === 48 ? "ring-2 ring-orange-400" : ""}`}>48 часов</button>
            </div>

            {storyError && <p className="mb-2 text-xs text-red-500">{storyError}</p>}

            <div className="flex gap-2">
              <button type="button" onClick={() => { URL.revokeObjectURL(storyPublish.url); setStoryPublish(null); }}
                className={`flex-1 rounded-xl p-3 text-sm font-bold ${glassBtn}`}>Отмена</button>
              <button type="button" onClick={publishStory} disabled={storyBusy}
                className="flex-1 rounded-xl bg-gradient-to-r from-orange-400 to-amber-500 p-3 text-sm font-bold text-white disabled:opacity-40">
                {storyBusy ? "Публикуем..." : "Опубликовать"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* МАСТЕР СТИКЕРОВ */}

      {stickerMaker && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-7 shadow-2xl ${panel}`}>
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-2xl font-black">Свой стикер</h2>
              <button type="button" onClick={() => { URL.revokeObjectURL(stickerMaker.url); setStickerMaker(null); setStickerText(""); }} className={`rounded-xl px-3 py-2 ${glassBtn}`}>✕</button>
            </div>

            <div className="mb-3 flex justify-center">
              <img src={stickerMaker.url} alt="Стикер" className="max-h-56 rounded-2xl object-contain" />
            </div>

            <input value={stickerText} onChange={(e) => setStickerText(e.target.value)}
              placeholder="Текст на стикере (необязательно)..."
              className={`mb-2 w-full rounded-2xl px-4 py-3 text-sm outline-none ${dark ? "bg-white/10" : "bg-white/70"}`} />

            <div className="mb-4 flex flex-wrap gap-1">
              {QUICK_EMOJI.map((e) => (
                <button key={e} type="button" onClick={() => setStickerText((t) => t + e)}
                  className={`h-9 w-9 rounded-xl text-xl ${glassBtn}`}>{e}</button>
              ))}
            </div>

            <button type="button" onClick={makeSticker} disabled={stickerBusy}
              className="w-full rounded-2xl bg-gradient-to-r from-orange-400 to-amber-500 p-3 font-bold text-white disabled:opacity-40">
              {stickerBusy ? "Создаём..." : "Сохранить стикер"}
            </button>
          </div>
        </div>
      )}

      {/* ЭКРАН ЗВОНКА */}

      {call.status !== "idle" && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-xl">
          {call.withVideo ? (
            <video ref={remoteVideoRef} autoPlay playsInline className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <audio ref={remoteAudioRef} autoPlay />
          )}

          {!call.withVideo && (
            <div className="text-center text-white">
              <div className="mx-auto mb-6 flex h-28 w-28 items-center justify-center rounded-full bg-gradient-to-br from-orange-400 to-amber-500 text-5xl font-black text-white shadow-2xl">
                {call.peerName[0]?.toUpperCase() || "?"}
              </div>
            </div>
          )}

          <div className="absolute left-4 top-4 max-w-[60%] text-white">
            <p className="text-xl font-black">{call.peerName}</p>
            <p className="text-sm text-white/70">
              {call.status === "calling" && "Звоним..."}
              {call.status === "incoming" && "Входящий звонок"}
              {call.status === "active" && `${Math.floor(callSeconds / 60)}:${String(callSeconds % 60).padStart(2, "0")}`}
            </p>
          </div>

          {call.withVideo && (
            <video ref={localVideoRef} autoPlay muted playsInline className="absolute bottom-28 right-4 h-40 w-28 rounded-2xl border-2 border-white/40 object-cover" />
          )}

          <div className="absolute bottom-10 flex items-center gap-4">
            {call.status === "incoming" ? (
              <>
                <button type="button" onClick={declineCall} className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 transition hover:scale-105" title="Отклонить">
                  <Icon name="decline-call" size={40} />
                </button>
                <button type="button" onClick={acceptCall} className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 transition hover:scale-105" title="Принять">
                  <Icon name="accept-call" size={40} />
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={toggleMute} className={`flex h-14 w-14 items-center justify-center rounded-full bg-white/10 transition hover:scale-105 ${callMuted ? "ring-2 ring-red-400" : ""}`} title="Микрофон">
                  <Icon name="mic-off" size={30} className={callMuted ? "" : "opacity-40"} />
                </button>

                {call.withVideo && (
                  <button type="button" onClick={toggleCallCam} className={`flex h-14 w-14 items-center justify-center rounded-full bg-white/10 transition hover:scale-105 ${callCamOff ? "ring-2 ring-red-400" : ""}`} title="Камера">
                    <Icon name="cam-off" size={30} className={callCamOff ? "" : "opacity-40"} />
                  </button>
                )}

                <button type="button" onClick={() => endCall(true)} className="flex h-16 w-16 items-center justify-center rounded-full bg-white/10 transition hover:scale-105" title="Завершить звонок">
                  <Icon name="decline-call" size={40} />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* ПРОСМОТР ИСТОРИЙ */}

      {storyViewer && (() => {
        const group = storyGroups.find((g) => g.author === storyViewer.author);
        if (!group) return null;
        const authorLabel = group.author === myEmail ? myLabel : (group.author.split("@")[0] || group.author);
        return (
          <StoryViewer
            items={group.items}
            authorLabel={authorLabel}
            startIndex={storyViewer.index}
            userId={session.user.id}
            userEmail={session.user.email ?? ""}
            isMine={group.author === myEmail}
            accent={accent}
            onDelete={fetchStories}
            onClose={() => setStoryViewer(null)}
          />
        );
      })()}

      {/* ВИДЕОКРУЖОК */}

      {circleOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-2xl">
          <div className={`lg-modal w-full max-w-sm rounded-[32px] p-7 text-center shadow-2xl ${panel}`}>
            <div className="mb-5 flex justify-end">
              <button type="button" onClick={closeCircle} className={`rounded-xl px-3 py-2 ${glassBtn}`}>✕</button>
            </div>

            <div className={`mx-auto flex h-48 w-48 items-center justify-center overflow-hidden rounded-full border-4 ${dark ? "border-white/20" : "border-white/60"} bg-black/20`}>
              <video ref={videoPreviewRef} autoPlay muted playsInline className="h-full w-full rounded-full object-cover" />
            </div>

            <h2 className="mt-7 text-2xl font-black">Видеокружок</h2>
            <p className={`mt-2 text-sm ${secondary}`}>
              {recording === "video" ? `Идёт запись · ${recordSeconds} с` : "Нажми кнопку и запиши кругленькое видео"}
            </p>

            {circleError && (
              <p className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-600">{circleError}</p>
            )}

            <div className="mt-6 flex items-center justify-center gap-3">
              <button type="button" onClick={() => stopRecording(false)} disabled={recording !== "video"} className={`rounded-xl px-4 py-3 text-sm ${glassBtn} disabled:opacity-40`}>Отменить</button>
              <button type="button" onClick={() => (recording === "video" ? stopRecording(true) : recordCircle())}
                className={`flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br ${accent} text-white shadow-lg transition hover:scale-105`}
                title={recording === "video" ? "Отправить" : "Записать"}>
                {recording === "video" ? <Icon name="video" size={28} /> : <span className="text-xl">◉</span>}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
