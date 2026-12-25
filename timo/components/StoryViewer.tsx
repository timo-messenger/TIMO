"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Story = {
  id: number;
  author: string;
  kind: string; // "image" | "video"
  url: string;  // готовая ссылка из getPublicUrl
};

type Comment = {
  id: number;
  author_label: string;
  text: string;
};

type Props = {
  stories: Story[];
  startIndex: number;
  currentUserId: string;
  userEmail: string;
  dark: boolean;
  accent: string;
  onClose: () => void;
};

export default function StoryViewer({
  stories,
  startIndex,
  currentUserId,
  userEmail,
  dark,
  accent,
  onClose,
}: Props) {
  const [index, setIndex] = useState(startIndex);
  const story = stories[index];

  const [liked, setLiked] = useState(false);
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);

  // Загружаем лайки и комментарии для текущей истории
  useEffect(() => {
    if (!story) return;
    let alive = true;

    (async () => {
      const { data: likeData } = await supabase
        .from("story_likes")
        .select("user_id")
        .eq("story_id", story.id);
      if (!alive) return;
      setLikes(likeData?.length ?? 0);
      setLiked(likeData?.some((l) => l.user_id === currentUserId) ?? false);

      const { data: commentData } = await supabase
        .from("story_comments")
        .select("id, author_label, text")
        .eq("story_id", story.id)
        .order("created_at", { ascending: true });
      if (alive) setComments((commentData as Comment[]) ?? []);
    })();

    return () => {
      alive = false;
    };
  }, [story?.id, currentUserId]);

  const next = useCallback(() => {
    setIndex((i) => Math.min(i + 1, stories.length - 1));
  }, [stories.length]);

  const prev = useCallback(() => setIndex((i) => Math.max(i - 1, 0)), []);

  async function toggleLike() {
    if (!story) return;
    if (liked) {
      await supabase
        .from("story_likes")
        .delete()
        .eq("story_id", story.id)
        .eq("user_id", currentUserId);
      setLiked(false);
      setLikes((n) => Math.max(0, n - 1));
    } else {
      const { error } = await supabase
        .from("story_likes")
        .insert({ story_id: story.id, user_id: currentUserId });
      if (error) console.error("Не удалось поставить лайк:", error.message);
      else {
        setLiked(true);
        setLikes((n) => n + 1);
      }
    }
  }

  async function sendComment() {
    if (!story || !text.trim() || sending) return;
    setSending(true);
    const { data, error } = await supabase
      .from("story_comments")
      .insert({
        story_id: story.id,
        user_id: currentUserId,
        author_label: userEmail,
        text: text.trim(),
      })
      .select("id, author_label, text")
      .single();
    setSending(false);
    if (!error && data) {
      setComments((c) => [...c, data as Comment]);
      setText("");
    } else if (error) {
      alert("Не удалось отправить комментарий: " + error.message);
    }
  }

  if (!story) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-black/90 flex items-center justify-center">
      {/* Кнопка закрытия */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-white text-3xl w-12 h-12 flex items-center justify-center hover:opacity-70"
        aria-label="Закрыть"
      >
        ✕
      </button>

      {/* Полоски прогресса историй */}
      <div className="absolute left-4 right-4 top-4 flex gap-1">
        {stories.map((_, i) => (
          <div
            key={i}
            className={`h-1 flex-1 rounded-full ${i <= index ? "bg-white" : "bg-white/30"}`}
          />
        ))}
      </div>

      {/* Автор истории */}
      <div className="absolute left-4 top-8 flex items-center gap-3 text-white">
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br ${accent} font-bold`}
        >
          {story.author[0]?.toUpperCase() ?? "?"}
        </div>
        <p className="text-sm font-bold">{story.author}</p>
      </div>

      {/* Стрелки навигации */}
      {index > 0 && (
        <button
          onClick={prev}
          className="absolute left-4 text-white text-4xl px-4 py-8 hover:opacity-60"
          aria-label="Предыдущая"
        >
          ‹
        </button>
      )}
      {index < stories.length - 1 && (
        <button
          onClick={next}
          className="absolute right-4 text-white text-4xl px-4 py-8 hover:opacity-60"
          aria-label="Следующая"
        >
          ›
        </button>
      )}

      {/* Медиа */}
      <div className="flex h-full items-center justify-center px-10 pb-40 pt-16">
        <div className="aspect-[9/16] max-h-full w-full max-w-sm overflow-hidden rounded-3xl bg-black">
          {story.kind === "video" ? (
            <video
              src={story.url}
              className="h-full w-full object-cover"
              autoPlay
              muted
              playsInline
              loop
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={story.url} alt="История" className="h-full w-full object-cover" />
          )}
        </div>
      </div>

      {/* Лайки и комментарии */}
      <div className="absolute bottom-0 left-0 right-0 flex justify-center p-4">
        <div
          className={`w-full max-w-sm space-y-3 rounded-3xl p-4 backdrop-blur-xl ${
            dark ? "bg-white/10" : "bg-black/50"
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              onClick={toggleLike}
              className="text-2xl transition hover:scale-110"
              aria-label="Лайк"
            >
              {liked ? "❤️" : "🤍"}
            </button>
            <span className="text-white text-sm font-bold">{likes}</span>
          </div>

          <div className="space-y-2 max-h-40 overflow-y-auto">
            {comments.length === 0 && (
              <p className="text-white/50 text-sm">Пока нет комментариев — будьте первым!</p>
            )}
            {comments.map((c) => (
              <div key={c.id} className="text-sm">
                <span className="text-white font-semibold">
                  {c.author_label || "Пользователь"}:
                </span>{" "}
                <span className="text-white/90">{c.text}</span>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendComment()}
              placeholder="Написать комментарий..."
              className="flex-1 rounded-full bg-white/10 text-white px-4 py-2 text-sm outline-none placeholder:text-white/40"
            />
            <button
              onClick={sendComment}
              disabled={sending || !text.trim()}
              className="rounded-full bg-gradient-to-br from-orange-400 to-amber-500 text-white px-4 py-2 text-sm font-bold disabled:opacity-40"
            >
              Отправить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
