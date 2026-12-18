"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { getSupabaseClient, hasSupabaseConfig } from "@/lib/supabase";

type Section = "home" | "cards" | "activities" | "profile";
type Idea = { id: string; title: string; details: string; category: string; votes: number; status: string; author: string; authorId?: string; createdAt?: string };
type StoredIdea = Omit<Idea, "id"> & { id?: string };
type CloudIdea = { id: string; title: string; details: string; category: string; votes: number; status: "pending" | "approved"; author_name: string; author_id: string; created_at?: string };
type IdeaSort = "popular" | "new";
type CloudMember = { user_id: string; display_name: string; created_at: string; post_count: number };
type CloudAdmin = { user_id: string; display_name: string; created_at: string; is_current_user: boolean; is_super_admin: boolean };
type AdminTab = "ideas" | "accounts" | "admins";
type PendingAdminDelete = { kind: "idea" | "account"; id: string; label: string };
type Flashcard = { id: string; prompt: string; options: string[]; explanation: string; topic: string };
type CardDeck = { subject: string; title: string; count: number; cards: Flashcard[] };
type CardRank = { name: string; minPoints: number; nextRank: { name: string; minPoints: number } | null };
type SubmittedAnswer = { optionIndex: number; correctOptionIndex: number; delta: number; totalAfter: number; alreadyAnswered: boolean };
type WrongAnswerReview = { question: Flashcard; selectedOptionIndex: number; correctOptionIndex: number };
type CardQuestionRow = { question_id: string; prompt: string; options: string[]; explanation: string; topic: string };
type LeaderboardEntry = { rank_position: number; user_id: string | null; display_name: string; points: number; is_current_user: boolean };
type LeaderboardPeriod = "all" | "week";
type CloudMemberProfile = { user_id: string; display_name: string; author_ids: string[]; ideas_count: number; reputation: number; card_points: number; weekly_points: number; is_current_user: boolean };
type IdeaComment = { id: string; idea_id: string; author_id: string; author_name: string; body: string; created_at: string };
type IconName = "home" | "cards" | "activities" | "profile" | "settings";
type AuthMode = "login" | "register" | "recover";
type LocalAccount = { login: string; passwordSalt: string; passwordHash: string; recoverySalt: string; recoveryHash: string };
type DailyProgress = { date: string; answered: number; streak: number; lastGoalDate: string };
type ThemePreference = "light" | "dark" | "system";
type UserConfirmAction = { kind: "quiz" } | { kind: "logout" } | { kind: "delete-idea"; ideaId: string; label: string } | { kind: "delete-comment"; commentId: string; ideaId: string; label: string };
type ModalName = "confirm" | "user-confirm" | "recovery" | "admin" | "idea" | "session" | "settings" | "leaderboard" | "member-profile";
type PortalWindow = Window & { __classPortalHandleBack?: () => boolean };

const DAILY_GOAL = 10;

const publicBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const publicAsset = (path: string) => `${publicBasePath}${path}`;
const appBuildId = process.env.NEXT_PUBLIC_APP_BUILD_ID ?? "";
const publicSiteUrl = "https://daviddosov5-cmyk.github.io/YES/";
const cardRanks = [
  { name: "Новичок", minPoints: 0 },
  { name: "Искатель", minPoints: 10 },
  { name: "Знаток", minPoints: 25 },
  { name: "Эрудит", minPoints: 50 },
  { name: "Мастер", minPoints: 100 },
  { name: "Легенда", minPoints: 200 },
];
const navigationItems: [Section, string][] = [["home", "Главная"], ["cards", "Карточки"], ["activities", "15 минут"], ["profile", "Профиль"]];

function pluralRu(count: number, one: string, few: string, many: string) {
  const absolute = Math.abs(count);
  const lastTwo = absolute % 100;
  const last = absolute % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function formatPoints(points: number) {
  return `${points} ${pluralRu(points, "балл", "балла", "баллов")}`;
}

function normalizeCardPoints(points: number) {
  return Math.max(0, Math.min(100000, Math.trunc(points)));
}

function wrongAnswerLabel(delta: number) {
  if (delta >= 0) return "Ошибка · счёт не изменился";
  return `Ошибка · −${formatPoints(Math.abs(delta))}`;
}

function ideaCountLabel(count: number) {
  return `${count} ${pluralRu(count, "идея", "идеи", "идей")}`;
}

function formatCommentDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function commentDeletePreview(text: string) {
  const clean = text.trim();
  return clean.length > 70 ? `${clean.slice(0, 70)}…` : clean;
}

function isMissingCommentsError(error: { code?: string; message?: string }) {
  return error.code === "42P01" || error.code === "PGRST205" || /class_idea_comments|could not find the table|does not exist/i.test(error.message ?? "");
}

function isMissingProfileFunctionError(error: { code?: string; message?: string }) {
  return error.code === "PGRST202" || error.code === "42883" || /get_class_member_profile|could not find the function|does not exist/i.test(error.message ?? "");
}

function dayCountLabel(count: number) {
  return `${count} ${pluralRu(count, "день", "дня", "дней")}`;
}

function ideaCategoryLabel(category: string) {
  return category.trim().toLocaleLowerCase("ru-RU").replace(/[ё]/g, "е") === "15 минутка" ? "15 минут" : category;
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function dateKeyToDayNumber(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

function dayGap(earlier: string, later: string) {
  const earlierDay = dateKeyToDayNumber(earlier);
  const laterDay = dateKeyToDayNumber(later);
  return earlierDay === null || laterDay === null ? Number.NaN : laterDay - earlierDay;
}

function initialDailyProgress(): DailyProgress {
  return { date: todayKey(), answered: 0, streak: 0, lastGoalDate: "" };
}

function getCardRank(points: number): CardRank {
  let levelIndex = 0;
  for (let index = 1; index < cardRanks.length; index += 1) {
    if (points < cardRanks[index].minPoints) break;
    levelIndex = index;
  }
  const current = cardRanks[levelIndex];
  const next = cardRanks[levelIndex + 1] ?? null;
  return { name: current.name, minPoints: current.minPoints, nextRank: next };
}

function randomHex(byteCount: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(byteCount)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomRecoveryCode() {
  const range = 100_000_000;
  const limit = Math.floor(0x1_0000_0000 / range) * range;
  let value = crypto.getRandomValues(new Uint32Array(1))[0];
  while (value >= limit) value = crypto.getRandomValues(new Uint32Array(1))[0];
  return String(value % range).padStart(8, "0");
}

function randomUuid() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function hashSecret(secret: string, saltHex: string) {
  const salt = new Uint8Array((saltHex.match(/.{2}/g) ?? []).map((part) => Number.parseInt(part, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 150_000, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function getPortalAuthClient() {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session) {
    const { error: signInError } = await client.auth.signInAnonymously();
    if (signInError) throw signInError;
  }
  return client;
}

function readPortalAuthSalts(data: unknown) {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const values = row as { password_salt?: unknown; recovery_salt?: unknown };
  return typeof values.password_salt === "string" && typeof values.recovery_salt === "string"
    ? { passwordSalt: values.password_salt, recoverySalt: values.recovery_salt }
    : null;
}

function fromCloudIdea(idea: CloudIdea): Idea {
  return { id: idea.id, title: idea.title, details: idea.details, category: idea.category, votes: idea.votes, status: idea.status === "approved" ? "Одобрено" : "На проверке", author: idea.author_name, authorId: idea.author_id, createdAt: idea.created_at };
}

function triggerPressHaptic() {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
}

function fromCardQuestion(row: CardQuestionRow): Flashcard {
  return { id: row.question_id, prompt: row.prompt, options: row.options, explanation: row.explanation, topic: row.topic };
}

const deckCatalog: { subject: string; title: string; count: number }[] = [
  { subject: "math", title: "Математика", count: 260 },
  { subject: "russian", title: "Русский язык", count: 260 },
  { subject: "english", title: "Английский язык", count: 260 },
  { subject: "kazakh", title: "Казахский язык", count: 50 },
  { subject: "history_kz", title: "История Казахстана", count: 50 },
  { subject: "world_history", title: "Всемирная история", count: 50 },
];

function shuffleCards(cards: Flashcard[]) {
  const shuffled = [...cards];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function questionCountLabel(count: number) {
  return `${count} ${pluralRu(count, "вопрос", "вопроса", "вопросов")}`;
}

function getSessionLengthOptions(remaining: number) {
  const presets = [
    { value: 10, label: "Быстро" },
    { value: 15, label: "Обычно" },
    { value: 50, label: "Побольше" },
  ].filter((option) => option.value < remaining);
  return remaining > 0 ? [...presets, { value: remaining, label: "Все оставшиеся" }] : [];
}

function deckCountLabel(remaining: number, total: number, loaded: boolean) {
  return loaded ? `Осталось ${remaining} из ${total}` : `${total} вопросов`;
}

function isFifteenMinuteIdea(idea: Idea) {
  return idea.category.trim().toLocaleLowerCase("ru-RU").replace(/[ё]/g, "е") === "15 минутка";
}

function subjectLabel(subject: string) {
  const labels: Record<string, string> = {
    math: "Математика",
    russian: "Русский язык",
    english: "Английский язык",
    kazakh: "Казахский язык",
    history_kz: "История Казахстана",
    world_history: "Всемирная история",
  };
  return labels[subject] ?? "Карточки";
}

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
    cards: <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
    activities: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    profile: <><circle cx="12" cy="8" r="3.5"/><path d="M4 20c.7-3.7 3.7-5.5 8-5.5s7.3 1.8 8 5.5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/><path d="M12 1.5v2M12 20.5v2M1.5 12h2M20.5 12h2M4.57 4.57l1.42 1.42M18.01 18.01l1.42 1.42M4.57 19.43l1.42-1.42M18.01 5.99l1.42-1.42"/></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="tab-icon" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function EmptyState({ description, illustrate = true }: { description: string; illustrate?: boolean }) {
  return <div className="empty-state"><p>Пока ничего нет</p><small>{description}</small>{illustrate && <Image className="empty-illustration" src={publicAsset("/empty-state.svg")} width={224} height={168} alt="" unoptimized/>}</div>;
}

export default function Home() {
  const [section, setSection] = useState<Section>("home");
  const [navDirection, setNavDirection] = useState<"forward" | "backward">("forward");
  const [nickname, setNickname] = useState("");
  const [currentUserId, setCurrentUserId] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>("ideas");
  const [ideaSubmitting, setIdeaSubmitting] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [votingIdeaIds, setVotingIdeaIds] = useState<string[]>([]);
  const [members, setMembers] = useState<CloudMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [adminError, setAdminError] = useState("");
  const [admins, setAdmins] = useState<CloudAdmin[]>([]);
  const [adminsLoading, setAdminsLoading] = useState(false);
  const [adminActionId, setAdminActionId] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<{ buildId: string } | null>(null);
  const [pendingAdminDelete, setPendingAdminDelete] = useState<PendingAdminDelete | null>(null);
  const [adminActionLoading, setAdminActionLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<UserConfirmAction | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState("");
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaDetails, setIdeaDetails] = useState("");
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [ideaSort, setIdeaSort] = useState<IdeaSort>("popular");
  const [voted, setVoted] = useState<string[]>([]);
  const [decks, setDecks] = useState<CardDeck[]>(deckCatalog.map((deck) => ({ ...deck, cards: [] })));
  const [cardBankLoaded, setCardBankLoaded] = useState(false);
  const [cardBankError, setCardBankError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [cardAnswerError, setCardAnswerError] = useState("");
  const [answerSubmitting, setAnswerSubmitting] = useState(false);
  const [activeDeck, setActiveDeck] = useState<number | null>(null);
  const [pendingDeckIndex, setPendingDeckIndex] = useState<number | null>(null);
  const [pendingDeckNavigatesToCards, setPendingDeckNavigatesToCards] = useState(false);
  const [sessionLength, setSessionLength] = useState(15);
  const [startingDeck, setStartingDeck] = useState(false);
  const [shuffledCards, setShuffledCards] = useState<Flashcard[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, SubmittedAnswer>>({});
  const [quizFinished, setQuizFinished] = useState(false);
  const [sessionCorrect, setSessionCorrect] = useState(0);
  const [sessionIncorrect, setSessionIncorrect] = useState(0);
  const [sessionSkippedQuestions, setSessionSkippedQuestions] = useState(0);
  const [sessionPointsDelta, setSessionPointsDelta] = useState(0);
  const [sessionWrongQuestions, setSessionWrongQuestions] = useState<WrongAnswerReview[]>([]);
  const [showSessionReview, setShowSessionReview] = useState(false);
  const [cardPoints, setCardPoints] = useState(0);
  const [daily, setDaily] = useState<DailyProgress>(() => ({ date: "", answered: 0, streak: 0, lastGoalDate: "" }));
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardError, setLeaderboardError] = useState("");
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardPeriod, setLeaderboardPeriod] = useState<LeaderboardPeriod>("all");
  const [weeklyLeaderboard, setWeeklyLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [weeklyLeaderboardError, setWeeklyLeaderboardError] = useState("");
  const [weeklyLeaderboardLoading, setWeeklyLeaderboardLoading] = useState(false);
  const [profileMemberId, setProfileMemberId] = useState<string | null>(null);
  const [memberProfile, setMemberProfile] = useState<CloudMemberProfile | null>(null);
  const [memberProfileError, setMemberProfileError] = useState("");
  const [memberProfileLoading, setMemberProfileLoading] = useState(false);
  const [commentsByIdea, setCommentsByIdea] = useState<Record<string, IdeaComment[]>>({});
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsUnavailable, setCommentsUnavailable] = useState("");
  const [openCommentsIds, setOpenCommentsIds] = useState<string[]>([]);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentSubmittingId, setCommentSubmittingId] = useState<string | null>(null);
  const [commentErrors, setCommentErrors] = useState<Record<string, string>>({});
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [isCloudSuperAdmin, setIsCloudSuperAdmin] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const localIdeasRef = useRef<Idea[]>([]);
  const ideaListRef = useRef<HTMLDivElement | null>(null);
  const ideaFlipTopsRef = useRef<Map<string, number>>(new Map());
  const lockedActionsRef = useRef(new Set<string>());
  const profileRequestRef = useRef(0);
  const pressEffectsRef = useRef(true);
  const scoredQuestionIndexes = useRef(new Set<number>());
  const cardPointsRef = useRef(0);
  const closeModalRef = useRef<() => boolean>(() => false);
  const refreshCommentsRef = useRef<() => Promise<boolean>>(async () => false);
  const modalTriggerRef = useRef<HTMLElement | null>(null);
  const modalIsOpenRef = useRef(false);
  const modalLastFocusRef = useRef<Partial<Record<ModalName, HTMLElement>>>({});
  const [themePreference, setThemePreference] = useState<ThemePreference>("light");
  const [systemTheme, setSystemTheme] = useState<"light" | "dark">("light");
  const [pressEffects, setPressEffects] = useState(true);
  const theme = themePreference === "system" ? systemTheme : themePreference;
  const [authReady, setAuthReady] = useState(false);
  const [account, setAccount] = useState<LocalAccount | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authLogin, setAuthLogin] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [recoveryCodeToShow, setRecoveryCodeToShow] = useState("");
  const [recoveryCopied, setRecoveryCopied] = useState(false);
  const topModal: ModalName | null = pendingAdminDelete ? "confirm" : confirmAction ? "user-confirm" : recoveryCodeToShow ? "recovery" : profileMemberId ? "member-profile" : showAdminPanel ? "admin" : showForm ? "idea" : pendingDeckIndex !== null ? "session" : showSettings ? "settings" : showLeaderboard ? "leaderboard" : null;

  function lockAction(key: string) {
    if (lockedActionsRef.current.has(key)) return false;
    lockedActionsRef.current.add(key);
    return true;
  }

  function unlockAction(key: string) {
    window.setTimeout(() => lockedActionsRef.current.delete(key), 500);
  }

  async function refreshComments() {
    const client = getSupabaseClient();
    if (!client) {
      setCommentsLoaded(true);
      setCommentsUnavailable("Комментарии доступны только при подключённом общем хранилище.");
      return false;
    }
    if (!lockAction("load-comments")) return false;
    setCommentsLoading(true);
    try {
      const { data, error } = await client.from("class_idea_comments")
        .select("id,idea_id,author_id,author_name,body,created_at")
        .order("created_at", { ascending: true });
      if (error) {
        setCommentsLoaded(true);
        setCommentsUnavailable(isMissingCommentsError(error)
          ? "Комментарии пока недоступны. Попроси администратора обновить базу."
          : "Не удалось загрузить комментарии. Проверь интернет и попробуй ещё раз.");
        return false;
      }
      const grouped: Record<string, IdeaComment[]> = {};
      for (const row of ((data ?? []) as IdeaComment[])) {
        (grouped[row.idea_id] ??= []).push(row);
      }
      setCommentsByIdea(grouped);
      setCommentsUnavailable("");
      setCommentsLoaded(true);
      return true;
    } catch {
      setCommentsLoaded(true);
      setCommentsUnavailable("Не удалось загрузить комментарии. Проверь интернет и попробуй ещё раз.");
      return false;
    } finally {
      setCommentsLoading(false);
      unlockAction("load-comments");
    }
  }

  useEffect(() => {
    const storedNick = localStorage.getItem("class6b-nickname");
    const storedIdeas = localStorage.getItem("class6b-ideas-v2");
    const storedVotes = localStorage.getItem("class6b-votes-v2");
    const storedCardPoints = Number(localStorage.getItem("class6b-card-points-v1") ?? "0");
    if (Number.isFinite(storedCardPoints)) {
      cardPointsRef.current = normalizeCardPoints(storedCardPoints);
      setCardPoints(cardPointsRef.current);
    }
    if (storedNick) setNickname(storedNick);
    let restoredIdeas: Idea[] = [];
    try {
      const parsedIdeas = JSON.parse(storedIdeas ?? "[]") as StoredIdea[];
      if (Array.isArray(parsedIdeas)) {
        restoredIdeas = parsedIdeas.map((idea) => ({ ...idea, id: typeof idea.id === "string" ? idea.id : randomUuid() }));
      }
    } catch { localStorage.removeItem("class6b-ideas-v2"); }
    localIdeasRef.current = restoredIdeas;
    setIdeas(restoredIdeas);
    try {
      const parsedVotes = JSON.parse(storedVotes ?? "[]") as string[];
      if (Array.isArray(parsedVotes)) {
        setVoted(restoredIdeas.filter((idea) => parsedVotes.includes(idea.id) || parsedVotes.includes(idea.title)).map((idea) => idea.id));
      }
    } catch { localStorage.removeItem("class6b-votes-v2"); }
    let storedAccount: LocalAccount | null = null;
    try {
      const parsedAccount = JSON.parse(localStorage.getItem("class6b-account-v1") ?? "null") as LocalAccount | null;
      if (parsedAccount && typeof parsedAccount.login === "string" && typeof parsedAccount.passwordHash === "string" && typeof parsedAccount.passwordSalt === "string" && typeof parsedAccount.recoveryHash === "string" && typeof parsedAccount.recoverySalt === "string") storedAccount = parsedAccount;
      else if (parsedAccount) localStorage.removeItem("class6b-account-v1");
    } catch { localStorage.removeItem("class6b-account-v1"); }
    setAccount(storedAccount);
    setAuthMode("login");
    setAuthLogin(storedAccount?.login ?? "");
    const savedSession = localStorage.getItem("class6b-session-v1");
    setIsAuthenticated(Boolean(storedAccount && savedSession === storedAccount.login));
    setAuthReady(true);
    const savedTheme = localStorage.getItem("class6b-theme");
    if (savedTheme === "light" || savedTheme === "dark" || savedTheme === "system") setThemePreference(savedTheme);
    if (localStorage.getItem("class6b-press-effects-v1") === "off") {
      setPressEffects(false);
      pressEffectsRef.current = false;
    }
    const today = todayKey();
    let restoredDaily = initialDailyProgress();
    try {
      const rawDaily = localStorage.getItem("class6b-daily-v1");
      if (rawDaily) {
        const parsed = JSON.parse(rawDaily) as Partial<DailyProgress>;
        if (parsed && typeof parsed === "object") {
          const lastGoalDate = typeof parsed.lastGoalDate === "string" ? parsed.lastGoalDate : "";
          const storedStreak = Number(parsed.streak);
          let streak = Number.isFinite(storedStreak) ? Math.max(0, Math.trunc(storedStreak)) : 0;
          if (lastGoalDate && dayGap(lastGoalDate, today) > 1) streak = 0;
          const storedAnswered = Number(parsed.answered);
          restoredDaily = {
            date: typeof parsed.date === "string" ? parsed.date : today,
            answered: Number.isFinite(storedAnswered) ? Math.max(0, Math.trunc(storedAnswered)) : 0,
            streak,
            lastGoalDate,
          };
          if (restoredDaily.date !== today) restoredDaily = { ...restoredDaily, date: today, answered: 0 };
        }
      }
    } catch {
      localStorage.removeItem("class6b-daily-v1");
    }
    setDaily(restoredDaily);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (nickname) localStorage.setItem("class6b-nickname", nickname);
    else localStorage.removeItem("class6b-nickname");
  }, [authReady, nickname]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-ideas-v2", JSON.stringify(ideas)); }, [authReady, ideas]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-votes-v2", JSON.stringify(voted)); }, [authReady, voted]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-card-points-v1", String(cardPoints)); }, [authReady, cardPoints]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-daily-v1", JSON.stringify(daily)); }, [authReady, daily]);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !cloudReady || !showLeaderboard || !client) return;

    let cancelled = false;
    const isWeekly = leaderboardPeriod === "week";
    const refreshLeaderboard = async () => {
      if (isWeekly) setWeeklyLeaderboardLoading(true);
      else setLeaderboardLoading(true);
      const { data, error } = await client.rpc(isWeekly ? "get_class_card_weekly_leaderboard" : "get_class_card_leaderboard");
      if (cancelled) return;
      if (error) {
        if (isWeekly) {
          setWeeklyLeaderboardError("Недельный рейтинг пока недоступен. Попроси администратора обновить базу.");
          setWeeklyLeaderboard([]);
        } else {
          setLeaderboardError("Список лидеров пока недоступен. Попробуй позже или попроси администратора обновить приложение.");
          setLeaderboard([]);
        }
      } else if (isWeekly) {
        setWeeklyLeaderboardError("");
        setWeeklyLeaderboard((Array.isArray(data) ? data : []) as LeaderboardEntry[]);
      } else {
        setLeaderboardError("");
        setLeaderboard((Array.isArray(data) ? data : []) as LeaderboardEntry[]);
      }
      if (isWeekly) setWeeklyLeaderboardLoading(false);
      else setLeaderboardLoading(false);
    };

    void refreshLeaderboard();
    const timer = window.setInterval(() => { void refreshLeaderboard(); }, 10_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [authReady, isAuthenticated, cloudReady, showLeaderboard, leaderboardPeriod]);

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!media) return;
    const syncSystemTheme = () => setSystemTheme(media.matches ? "dark" : "light");
    syncSystemTheme();
    media.addEventListener?.("change", syncSystemTheme);
    return () => media.removeEventListener?.("change", syncSystemTheme);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("class6b-theme", themePreference);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute("content", theme === "dark" ? "#17151e" : "#f5f4fa");
  }, [authReady, theme, themePreference]);

  useEffect(() => {
    if (!authReady) return;
    localStorage.setItem("class6b-press-effects-v1", pressEffects ? "on" : "off");
    document.documentElement.dataset.press = pressEffects ? "on" : "off";
  }, [authReady, pressEffects]);

  useEffect(() => {
    if (!appBuildId) return;

    let cancelled = false;
    const checkForUpdate = async () => {
      try {
        const response = await fetch(`${publicAsset("/version.json")}?t=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json() as { buildId?: unknown };
        if (cancelled || typeof data.buildId !== "string" || !data.buildId) return;
        const remoteBuildId = data.buildId;
        if (remoteBuildId !== appBuildId) {
          setUpdateInfo((current) => (current?.buildId === remoteBuildId ? current : { buildId: remoteBuildId }));
        }
      } catch {
        // Offline or version.json is missing — the current version keeps working.
      }
    };

    void checkForUpdate();
    const timer = window.setInterval(() => { void checkForUpdate(); }, 60_000);
    const checkWhenVisible = () => { if (document.visibilityState === "visible") void checkForUpdate(); };
    const checkWhenOnline = () => { void checkForUpdate(); };
    document.addEventListener("visibilitychange", checkWhenVisible);
    window.addEventListener("online", checkWhenOnline);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      window.removeEventListener("online", checkWhenOnline);
    };
  }, []);

  function applyUpdate() {
    if (!updateInfo) return;
    if (Capacitor.isNativePlatform()) {
      window.open(publicSiteUrl, "_system");
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.set("v", updateInfo.buildId);
    window.location.replace(url.toString());
  }

  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !client) return;

    let cancelled = false;
    let channel: ReturnType<typeof client.channel> | null = null;
    let accountChannel: ReturnType<typeof client.channel> | null = null;
    let commentsChannel: ReturnType<typeof client.channel> | null = null;
    let accountCheckTimer: ReturnType<typeof setInterval> | null = null;
    let verifyCloudUser: (() => void) | null = null;
    let accountWasDeleted = false;
    let targetCloudUserId = localStorage.getItem("class6b-cloud-user-v1");
    const clearDeletedAccount = async () => {
      if (cancelled || accountWasDeleted) return;
      accountWasDeleted = true;
      const eventCleanup = targetCloudUserId
        ? client.from("class_account_events").delete().eq("user_id", targetCloudUserId).then(() => undefined, () => undefined)
        : Promise.resolve();
      await Promise.race([eventCleanup, new Promise<void>((resolve) => setTimeout(resolve, 1200))]);
      try { await client.auth.signOut({ scope: "local" }); } catch { /* Clear this device even if Supabase is unreachable. */ }
      ["class6b-account-v1", "class6b-session-v1", "class6b-nickname", "class6b-cloud-user-v1", "class6b-ideas-v2", "class6b-votes-v2", "class6b-card-points-v1", "class6b-daily-v1"].forEach((key) => localStorage.removeItem(key));
      localIdeasRef.current = [];
      setAccount(null);
      setNickname("");
      setCurrentUserId("");
      setIdeas([]);
      setVoted([]);
      cardPointsRef.current = 0;
      setCardPoints(0);
      setDaily(initialDailyProgress());
      setIsAuthenticated(false);
      setIsCloudAdmin(false);
      setIsCloudSuperAdmin(false);
      setCloudReady(false);
      setCardBankLoaded(false);
      setCloudError("");
      setCommentsByIdea({});
      setCommentsLoaded(false);
      setCommentsLoading(false);
      setCommentsUnavailable("");
      setOpenCommentsIds([]);
      setCommentDrafts({});
      setCommentErrors({});
      setProfileMemberId(null);
      setMemberProfile(null);
      setMemberProfileError("");
      setLeaderboard([]);
      setWeeklyLeaderboard([]);
      setMembers([]);
      setAdmins([]);
      setAdminError("");
      setAuthMode("register");
      setAuthLogin("");
      setAuthPassword("");
      setAuthNotice("Аккаунт удалён. Логин и вход на этом устройстве очищены — можно зарегистрироваться заново.");
      setSection("home");
      setShowSettings(false);
      setShowAdminPanel(false);
    };
    const isDeletedUserError = (error: { status?: number; code?: string; message?: string }) =>
      error.code === "user_not_found" || error.status === 404 || /user.*(not found|does not exist)/i.test(error.message ?? "");
    const showCloudError = () => {
      if (!cancelled) {
        setCloudReady(false);
        setCloudError("Не удалось подключиться к общему хранилищу. Проверь интернет и попробуй ещё раз.");
      }
    };
    const refreshIdeas = async () => {
      const { data, error } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes,author_id,created_at")
        .order("created_at", { ascending: false });
      if (error) { showCloudError(); return; }
      if (!cancelled) setIdeas(((data ?? []) as CloudIdea[]).map(fromCloudIdea));
    };
    const connectCloud = async () => {
      setCloudError("");
      setCloudReady(false);
      setCardBankLoaded(false);
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) { showCloudError(); return; }

      const knownUserId = localStorage.getItem("class6b-cloud-user-v1");
      let user = sessionData.session?.user ?? null;
      if (!user && knownUserId) { clearDeletedAccount(); return; }
      if (!user) {
        const { data, error } = await client.auth.signInAnonymously();
        if (error) { showCloudError(); return; }
        user = data.user;
      }
      if (!user || cancelled) { if (!cancelled) showCloudError(); return; }

      const { data: verifiedUser, error: verificationError } = await client.auth.getUser();
      if (verificationError) {
        if (isDeletedUserError(verificationError)) clearDeletedAccount();
        else showCloudError();
        return;
      }
      if (!verifiedUser.user || (knownUserId && knownUserId !== verifiedUser.user.id)) { clearDeletedAccount(); return; }
      user = verifiedUser.user;
      targetCloudUserId = user.id;
      localStorage.setItem("class6b-cloud-user-v1", user.id);
      setCurrentUserId(user.id);

      if (account?.login && account.passwordHash && account.passwordSalt && account.recoveryHash) {
        try {
          const { data: portalLoginValid, error: portalLoginError } = await client.rpc("verify_portal_login", {
            target_login: account.login,
            target_password_hash: account.passwordHash,
          });
          if (!portalLoginError && portalLoginValid !== true) {
            await client.rpc("register_portal_account", {
              target_login: account.login,
              target_password_salt: account.passwordSalt,
              target_password_hash: account.passwordHash,
              target_recovery_salt: account.recoverySalt,
              target_recovery_hash: account.recoveryHash,
            });
          }
        } catch { /* Older local accounts are migrated on their next successful login if SQL is not ready yet. */ }
      }

      const cloudNickname = nickname.trim().slice(0, 32);
      const savedCloudNickname = typeof user.user_metadata?.class_nickname === "string"
        ? user.user_metadata.class_nickname.trim().slice(0, 32)
        : "";
      if (savedCloudNickname !== cloudNickname) {
        const { data: updatedUser, error: nicknameError } = await client.auth.updateUser({
          data: { class_nickname: cloudNickname || null },
        });
        if (nicknameError) setCloudError("Не удалось обновить логин в общем профиле. Проверь интернет и зайди ещё раз.");
        else if (updatedUser.user) user = updatedUser.user;
      }

      const { data: initialRemoteRows, error: ideasError } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes,author_id,created_at")
        .order("created_at", { ascending: false });
      if (ideasError) { showCloudError(); return; }
      let remoteRows = initialRemoteRows;

      const remoteIds = new Set(((remoteRows ?? []) as CloudIdea[]).map((idea) => idea.id));
      const oldLocalIdeas = localIdeasRef.current.filter((idea) => !remoteIds.has(idea.id));
      if (oldLocalIdeas.length) {
        const { error } = await client.from("class_ideas").upsert(
          oldLocalIdeas.map((idea) => ({
            id: idea.id,
            title: idea.title,
            details: idea.details,
            category: idea.category,
            author_name: idea.author || nickname || "Пользователь",
            author_id: user.id,
            status: "pending",
            votes: 0,
          })),
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) { showCloudError(); return; }
        const refreshed = await client.from("class_ideas")
          .select("id,title,details,category,author_name,status,votes,author_id,created_at")
          .order("created_at", { ascending: false });
        if (refreshed.error) { showCloudError(); return; }
        remoteRows = refreshed.data;
      }

      const { data: voteRows, error: votesError } = await client.from("class_idea_votes")
        .select("idea_id")
        .eq("user_id", user.id);
      if (votesError) { showCloudError(); return; }

      const { data: adminResult, error: adminError } = await client.rpc("is_class_admin");
      if (adminError) { showCloudError(); return; }
      const adminAccess = Boolean(adminResult);
      let superAdminAccess = false;
      if (adminAccess) {
        const { data: superAdminResult, error: superAdminError } = await client.rpc("is_class_super_admin");
        if (!superAdminError) superAdminAccess = Boolean(superAdminResult);
      }
      if (cancelled) return;

      setIdeas(((remoteRows ?? []) as CloudIdea[]).map(fromCloudIdea));
      setVoted((voteRows ?? []).map((vote) => vote.idea_id as string));
      setIsCloudAdmin(adminAccess);
      setIsCloudSuperAdmin(superAdminAccess);
      setCloudReady(true);
      setCardBankError("");
      setSessionError("");
      void Promise.all(deckCatalog.map((deck) => client.rpc("get_class_card_questions", { target_subject: deck.subject })))
        .then((results) => {
          if (cancelled) return;
          const failed = results.some((result) => result.error);
          if (failed) {
            setCardBankError("Карточки не загрузились. Попробуй позже или попроси администратора обновить приложение.");
            return;
          }
          setDecks(deckCatalog.map((deck, index) => ({
            ...deck,
            cards: (Array.isArray(results[index].data) ? results[index].data : []).map((row) => fromCardQuestion(row as CardQuestionRow)),
          })));
          setCardBankLoaded(true);
          setCardBankError("");
        })
        .catch(() => { if (!cancelled) setCardBankError("Не удалось загрузить карточки. Проверь интернет и попробуй ещё раз."); });
      void client.rpc("get_class_card_points").then(({ data, error }) => {
        if (cancelled || error) return;
        const points = Number(data);
        if (!Number.isFinite(points)) return;
        cardPointsRef.current = normalizeCardPoints(points);
        setCardPoints(cardPointsRef.current);
      });
      const connectedUserId = user.id;
      channel = client.channel("class-ideas-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "class_ideas" }, () => { void refreshIdeas(); })
        .subscribe();
      accountChannel = client.channel("class-account-events")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "class_account_events", filter: `user_id=eq.${connectedUserId}` }, () => { void clearDeletedAccount(); })
        .subscribe();
      void refreshCommentsRef.current().then((loaded) => {
        if (cancelled || !loaded) return;
        commentsChannel = client.channel("class-comments-live")
          .on("postgres_changes", { event: "*", schema: "public", table: "class_idea_comments" }, () => { void refreshCommentsRef.current(); })
          .subscribe();
      });
      const checkDeletedAccount = () => {
        void client.auth.getUser().then(({ data, error }) => {
          if (error && isDeletedUserError(error)) clearDeletedAccount();
          else if (!error && data.user?.id !== connectedUserId) clearDeletedAccount();
        });
      };
      verifyCloudUser = checkDeletedAccount;
      accountCheckTimer = setInterval(checkDeletedAccount, 30_000);
      window.addEventListener("focus", checkDeletedAccount);
      window.addEventListener("online", checkDeletedAccount);
    };

    void connectCloud();
    return () => {
      cancelled = true;
      if (accountCheckTimer) clearInterval(accountCheckTimer);
      if (verifyCloudUser) {
        window.removeEventListener("focus", verifyCloudUser);
        window.removeEventListener("online", verifyCloudUser);
      }
      if (channel) void client.removeChannel(channel);
      if (accountChannel) void client.removeChannel(accountChannel);
      if (commentsChannel) void client.removeChannel(commentsChannel);
    };
  }, [authReady, isAuthenticated, nickname, account]);

  const pageTitle: Record<Section, string> = {
    home: "Что сегодня?",
    cards: "Карточки",
    activities: "15 минут",
    profile: "Мой профиль",
  };

  function toggleIdeaComments(ideaId: string) {
    const willOpen = !openCommentsIds.includes(ideaId);
    setOpenCommentsIds((current) => willOpen ? [...current, ideaId] : current.filter((id) => id !== ideaId));
    if (willOpen && !commentsLoaded && !commentsLoading) void refreshComments();
  }

  async function submitComment(event: React.FormEvent<HTMLFormElement>, ideaId: string) {
    event.preventDefault();
    const body = (commentDrafts[ideaId] ?? "").trim();
    if (!body) return;
    const actionKey = `comment:${ideaId}`;
    if (!lockAction(actionKey)) return;
    setCommentErrors((current) => {
      const next = { ...current };
      delete next[ideaId];
      return next;
    });
    const setIdeaError = (message: string) => setCommentErrors((current) => ({ ...current, [ideaId]: message }));
    const client = getSupabaseClient();
    if (!client) {
      setIdeaError("Комментарии доступны только при подключённом общем хранилище.");
      unlockAction(actionKey);
      return;
    }
    if (!cloudReady) {
      setIdeaError("Общее хранилище ещё подключается. Попробуй через секунду.");
      unlockAction(actionKey);
      return;
    }
    setCommentSubmittingId(ideaId);
    try {
      const { data: userData, error: userError } = await client.auth.getUser();
      if (userError || !userData.user) {
        setIdeaError("Не удалось отправить комментарий. Проверь подключение и попробуй ещё раз.");
        return;
      }
      const newComment = {
        id: randomUuid(),
        idea_id: ideaId,
        author_id: userData.user.id,
        author_name: (nickname.trim() || "Ученик").slice(0, 32),
        body,
      };
      const { data, error } = await client.from("class_idea_comments")
        .insert(newComment)
        .select("id,idea_id,author_id,author_name,body,created_at")
        .single();
      if (error || !data) {
        if (error && isMissingCommentsError(error)) {
          setCommentsUnavailable("Комментарии пока недоступны. Попроси администратора обновить базу.");
        }
        setIdeaError("Не удалось отправить комментарий. Попробуй ещё раз.");
        return;
      }
      const saved = data as IdeaComment;
      setCommentsByIdea((current) => ({
        ...current,
        [ideaId]: [...(current[ideaId] ?? []).filter((comment) => comment.id !== saved.id), saved],
      }));
      setCommentsUnavailable("");
      setCommentsLoaded(true);
      setCommentDrafts((current) => ({ ...current, [ideaId]: "" }));
    } catch {
      setIdeaError("Не удалось отправить комментарий. Проверь подключение и попробуй ещё раз.");
    } finally {
      setCommentSubmittingId(null);
      unlockAction(actionKey);
    }
  }

  async function openMemberProfile(userId: string) {
    const actionKey = `profile:${userId}`;
    if (!lockAction(actionKey)) return;
    const requestId = profileRequestRef.current + 1;
    profileRequestRef.current = requestId;
    setProfileMemberId(userId);
    setMemberProfile(null);
    setMemberProfileError("");
    setMemberProfileLoading(false);
    const client = getSupabaseClient();
    if (!client) {
      setMemberProfileError("Профили других учеников доступны только при подключённом общем хранилище.");
      unlockAction(actionKey);
      return;
    }
    if (!cloudReady) {
      setMemberProfileError("Общее хранилище ещё подключается. Попробуй через секунду.");
      unlockAction(actionKey);
      return;
    }
    setMemberProfileLoading(true);
    try {
      const { data, error } = await client.rpc("get_class_member_profile", { target_user_id: userId });
      if (profileRequestRef.current !== requestId) return;
      const row = (Array.isArray(data) ? data[0] : data) as Partial<CloudMemberProfile> | null;
      if (error || !row) {
        setMemberProfileError(error && isMissingProfileFunctionError(error)
          ? "Профили участников пока недоступны. Попроси администратора обновить базу."
          : "Не удалось загрузить профиль. Проверь интернет и попробуй ещё раз.");
        return;
      }
      setMemberProfile({
        user_id: typeof row.user_id === "string" ? row.user_id : userId,
        display_name: typeof row.display_name === "string" && row.display_name.trim() ? row.display_name.trim() : "Ученик",
        author_ids: Array.isArray(row.author_ids) ? row.author_ids.filter((id): id is string => typeof id === "string") : [userId],
        ideas_count: Math.max(0, Math.trunc(Number(row.ideas_count) || 0)),
        reputation: Math.max(0, Math.trunc(Number(row.reputation) || 0)),
        card_points: normalizeCardPoints(Number(row.card_points) || 0),
        weekly_points: Math.max(0, Math.trunc(Number(row.weekly_points) || 0)),
        is_current_user: Boolean(row.is_current_user),
      });
    } catch {
      if (profileRequestRef.current === requestId) setMemberProfileError("Не удалось загрузить профиль. Проверь интернет и попробуй ещё раз.");
    } finally {
      if (profileRequestRef.current === requestId) setMemberProfileLoading(false);
      unlockAction(actionKey);
    }
  }

  async function saveIdea(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ideaTitle.trim()) return;
    if (!lockAction("submit-idea")) return;
    setIdeaSubmitting(true);
    try {
      // The database stores the legacy category name; the interface always shows it as «15 минут».
      const idea: Idea = { id: randomUuid(), title: ideaTitle.trim(), details: ideaDetails.trim(), category: "15 минутка", votes: 0, status: "На проверке", author: (nickname || "Пользователь").slice(0, 20), createdAt: new Date().toISOString() };
      const client = getSupabaseClient();
      if (client) {
        if (!cloudReady) { setCloudError("Общее хранилище ещё подключается. Попробуй отправить идею через секунду."); return; }
        const { data: userData, error: userError } = await client.auth.getUser();
        if (userError || !userData.user) { setCloudError("Не удалось сохранить идею. Проверь подключение и попробуй ещё раз."); return; }
        const { data, error } = await client.from("class_ideas").insert({
          id: idea.id,
          title: idea.title,
          details: idea.details,
          category: idea.category,
          author_name: idea.author,
          author_id: userData.user.id,
        }).select("id,title,details,category,author_name,status,votes,author_id,created_at").single();
        if (error || !data) { setCloudError("Не удалось сохранить идею в общее хранилище. Попробуй ещё раз."); return; }
        setIdeas((current) => [fromCloudIdea(data as CloudIdea), ...current.filter((item) => item.id !== idea.id)]);
      } else {
        setIdeas((current) => [idea, ...current]);
      }
      setCloudError("");
      setIdeaTitle("");
      setIdeaDetails("");
      setShowForm(false);
      setSection("activities");
    } catch {
      setCloudError("Не удалось сохранить идею. Проверь подключение и попробуй ещё раз.");
    } finally {
      setIdeaSubmitting(false);
      unlockAction("submit-idea");
    }
  }

  async function toggleVote(ideaId: string) {
    const actionKey = `vote:${ideaId}`;
    if (!lockAction(actionKey)) return;
    setVotingIdeaIds((current) => current.includes(ideaId) ? current : [...current, ideaId]);
    try {
      const client = getSupabaseClient();
      const alreadyVoted = voted.includes(ideaId);
      if (client) {
        if (!cloudReady) { setCloudError("Общее хранилище ещё подключается. Попробуй проголосовать через секунду."); return; }
        const { data: userData, error: userError } = await client.auth.getUser();
        if (userError || !userData.user) { setCloudError("Не удалось сохранить голос. Проверь подключение и попробуй ещё раз."); return; }
        const result = alreadyVoted
          ? await client.from("class_idea_votes").delete().eq("idea_id", ideaId).eq("user_id", userData.user.id)
          : await client.from("class_idea_votes").insert({ idea_id: ideaId, user_id: userData.user.id });
        if (result.error) { setCloudError("Не удалось сохранить голос в общее хранилище. Попробуй ещё раз."); return; }
        setVoted((current) => alreadyVoted ? current.filter((item) => item !== ideaId) : [...current, ideaId]);
        const { data: refreshed, error } = await client.from("class_ideas").select("votes").eq("id", ideaId).single();
        if (error) { setCloudError("Голос сохранён, но счётчик пока не обновился."); return; }
        setIdeas((current) => current.map((idea) => idea.id === ideaId ? { ...idea, votes: refreshed.votes } : idea));
        setCloudError("");
        return;
      }

      if (alreadyVoted) {
        setVoted((current) => current.filter((item) => item !== ideaId));
        setIdeas((current) => current.map((idea) => idea.id === ideaId ? { ...idea, votes: Math.max(idea.votes - 1, 0) } : idea));
      } else {
        setVoted((current) => [...current, ideaId]);
        setIdeas((current) => current.map((idea) => idea.id === ideaId ? { ...idea, votes: idea.votes + 1 } : idea));
      }
    } catch {
      setCloudError("Не удалось сохранить голос. Проверь подключение и попробуй ещё раз.");
    } finally {
      setVotingIdeaIds((current) => current.filter((item) => item !== ideaId));
      unlockAction(actionKey);
    }
  }

  async function moderateIdea(ideaId: string) {
    const actionKey = `moderate:${ideaId}`;
    if (!lockAction(actionKey)) return;
    try {
      const client = getSupabaseClient();
      if (client) {
        if (!isCloudAdmin) { setCloudError("Для модерации нужны права администратора."); return; }
        const { error } = await client.from("class_ideas").update({ status: "approved" }).eq("id", ideaId);
        if (error) { setCloudError("Не удалось одобрить идею. Проверь права администратора."); return; }
      }
      setIdeas((current) => current.map((idea) => idea.id === ideaId ? { ...idea, status: "Одобрено" } : idea));
      setCloudError("");
    } catch {
      setCloudError("Не удалось одобрить идею. Проверь подключение и права администратора.");
    } finally {
      unlockAction(actionKey);
    }
  }

  async function loadClassMembers() {
    const client = getSupabaseClient();
    if (!client || !isCloudAdmin || !lockAction("load-class-members")) {
      if (!client || !isCloudAdmin) setAdminError("Список аккаунтов доступен только администратору при подключённом хранилище.");
      return;
    }
    setMembersLoading(true);
    setAdminError("");
    try {
      const { data, error } = await client.rpc("admin_list_class_members");
      if (error) {
        setAdminError("Не удалось загрузить аккаунты. Попробуй ещё раз позже.");
      } else {
        setMembers((data ?? []) as CloudMember[]);
      }
    } catch {
      setAdminError("Не удалось загрузить аккаунты. Проверь подключение и попробуй ещё раз.");
    } finally {
      setMembersLoading(false);
      unlockAction("load-class-members");
    }
  }

  async function loadClassAdmins() {
    const client = getSupabaseClient();
    if (!client || !isCloudSuperAdmin || !lockAction("load-class-admins")) {
      if (!client || !isCloudSuperAdmin) setAdminError("Список администраторов доступен только супер-администратору при подключённом хранилище.");
      return;
    }
    setAdminsLoading(true);
    setAdminError("");
    try {
      const { data, error } = await client.rpc("admin_list_class_admins");
      if (error) {
        setAdminError("Не удалось загрузить администраторов. Попроси обновить базу в Supabase и попробуй ещё раз.");
      } else {
        setAdmins((data ?? []) as CloudAdmin[]);
        setAdminError("");
      }
    } catch {
      setAdminError("Не удалось загрузить администраторов. Проверь подключение и попробуй ещё раз.");
    } finally {
      setAdminsLoading(false);
      unlockAction("load-class-admins");
    }
  }

  function openAdminTab(tab: AdminTab) {
    if (tab === "admins" && !isCloudSuperAdmin) return;
    setAdminTab(tab);
    setAdminError("");
    if (tab === "accounts") void loadClassMembers();
    if (tab === "admins") {
      void loadClassMembers();
      void loadClassAdmins();
    }
  }

  async function changeClassAdmin(targetUserId: string, makeAdmin: boolean) {
    const client = getSupabaseClient();
    if (!client || !isCloudSuperAdmin || adminActionId !== null || !lockAction("toggle-class-admin")) return;
    setAdminActionId(targetUserId);
    setAdminError("");
    try {
      const { data, error } = await client.rpc("admin_set_class_admin", {
        target_user_id: targetUserId,
        make_admin: makeAdmin,
      });
      if (error || data !== true) {
        setAdminError("Не удалось изменить права. Убедись, что в Supabase применена последняя миграция, и попробуй ещё раз.");
      } else {
        const [membersResult, adminsResult] = await Promise.all([
          client.rpc("admin_list_class_members"),
          client.rpc("admin_list_class_admins"),
        ]);
        if (!membersResult.error) setMembers((membersResult.data ?? []) as CloudMember[]);
        if (!adminsResult.error) setAdmins((adminsResult.data ?? []) as CloudAdmin[]);
      }
    } catch {
      setAdminError("Не удалось изменить права. Проверь подключение и попробуй ещё раз.");
    } finally {
      setAdminActionId(null);
      unlockAction("toggle-class-admin");
    }
  }

  function openAdminPanel() {
    if (!isCloudAdmin) return;
    setAdminTab("ideas");
    setAdminError("");
    setShowSettings(false);
    setShowAdminPanel(true);
  }

  function requestIdeaDeletion(idea: Idea) {
    setAdminError("");
    setPendingAdminDelete({ kind: "idea", id: idea.id, label: idea.title });
  }

  function requestAccountDeletion(member: CloudMember) {
    setAdminError("");
    setPendingAdminDelete({ kind: "account", id: member.user_id, label: member.display_name });
  }

  async function confirmAdminDeletion() {
    if (!pendingAdminDelete || adminActionLoading || !isCloudAdmin || !lockAction("admin-delete")) return;
    setAdminActionLoading(true);
    setAdminError("");
    const target = pendingAdminDelete;
    try {
      if (target.kind === "idea") {
        const client = getSupabaseClient();
        if (!client) {
          setAdminError("Хранилище не подключено. Идея не удалена.");
        } else {
          const { error } = await client.from("class_ideas").delete().eq("id", target.id);
          if (error) {
            setAdminError("Не удалось удалить идею. Проверь права администратора.");
          } else {
            setIdeas((current) => current.filter((idea) => idea.id !== target.id));
            setVoted((current) => current.filter((ideaId) => ideaId !== target.id));
            setCommentsByIdea((current) => {
              const next = { ...current };
              delete next[target.id];
              return next;
            });
            setOpenCommentsIds((current) => current.filter((ideaId) => ideaId !== target.id));
            setPendingAdminDelete(null);
          }
        }
      } else {
        const client = getSupabaseClient();
        if (!client) {
          setAdminError("Хранилище не подключено. Аккаунт не удалён.");
        } else {
          const { data, error } = await client.rpc("admin_delete_class_member", { target_user_id: target.id });
          if (error || data !== true) {
            setAdminError("Не удалось удалить аккаунт. Возможно, это администратор. Попробуй ещё раз позже.");
          } else {
            setMembers((current) => current.filter((member) => member.user_id !== target.id));
            const refreshed = await client.from("class_ideas").select("id,title,details,category,author_name,status,votes,author_id,created_at").order("created_at", { ascending: false });
            if (!refreshed.error) setIdeas(((refreshed.data ?? []) as CloudIdea[]).map(fromCloudIdea));
            const { data: refreshedLeaderboard, error: leaderboardRefreshError } = await client.rpc("get_class_card_leaderboard");
            if (!leaderboardRefreshError && Array.isArray(refreshedLeaderboard)) setLeaderboard(refreshedLeaderboard as LeaderboardEntry[]);
            const { data: refreshedWeekly, error: weeklyRefreshError } = await client.rpc("get_class_card_weekly_leaderboard");
            if (!weeklyRefreshError && Array.isArray(refreshedWeekly)) setWeeklyLeaderboard(refreshedWeekly as LeaderboardEntry[]);
            setPendingAdminDelete(null);
          }
        }
      }
    } catch {
      setAdminError("Не удалось выполнить действие. Проверь подключение и попробуй ещё раз.");
    } finally {
      setAdminActionLoading(false);
      unlockAction("admin-delete");
    }
  }

  function renderIdeaCard(idea: Idea) {
    const pending = idea.status === "На проверке";
    const ownPending = pending && myIdeaIds.has(idea.id);
    const approved = !pending;
    const comments = commentsByIdea[idea.id] ?? [];
    const commentsOpen = openCommentsIds.includes(idea.id);
    const draft = commentDrafts[idea.id] ?? "";
    const ideaCommentError = commentErrors[idea.id] ?? "";
    return <article className={approved ? "idea-row idea-card" : "idea-row"} data-idea-id={idea.id} key={idea.id}>
      <div className="idea-card-main">
        <div className="row-copy">
          <small>{ideaCategoryLabel(idea.category)} · {approved && idea.authorId ? <button type="button" className="idea-author-link" onClick={() => { void openMemberProfile(idea.authorId!); }}>{idea.author}</button> : idea.author}</small>
          <b>{idea.title}</b>
          {idea.details && <small>{idea.details}</small>}
          <small className={pending ? "idea-status pending" : "idea-status"}>{idea.status}</small>
        </div>
        {canModerate && pending ? <div className="moderation-actions"><button type="button" onClick={() => { void moderateIdea(idea.id); }}>Одобрить</button><button type="button" onClick={() => requestIdeaDeletion(idea)}>Убрать</button></div> : ownPending ? <div className="moderation-actions"><button type="button" className="danger-button" onClick={() => requestConfirm({ kind: "delete-idea", ideaId: idea.id, label: idea.title })}>Удалить</button></div> : pending ? <span className="idea-pending-note">Голосование откроется после проверки</span> : <button type="button" className={voted.includes(idea.id) ? "vote-button voted" : "vote-button"} disabled={votingIdeaIds.includes(idea.id)} onClick={() => { void toggleVote(idea.id); }}>{votingIdeaIds.includes(idea.id) ? "Сохраняю…" : voted.includes(idea.id) ? "Поддержано" : "Поддержать"} · {idea.votes}</button>}
      </div>
      {approved && <div className="idea-comments">
        <button type="button" className="idea-comments-toggle" aria-expanded={commentsOpen} aria-controls={`idea-comments-${idea.id}`} onClick={() => toggleIdeaComments(idea.id)}>
          <span>{comments.length ? `Комментарии · ${comments.length}` : "Комментарии"}</span>
          <span aria-hidden="true">{commentsOpen ? "Скрыть" : "Показать"}</span>
        </button>
        {commentsOpen && <div className="idea-comments-panel" id={`idea-comments-${idea.id}`}>
          {commentsUnavailable ? <>
            <p className="idea-comments-note">{commentsUnavailable}</p>
            <button type="button" className="idea-comments-retry" disabled={commentsLoading} onClick={() => { void refreshComments(); }}>{commentsLoading ? "Проверяю…" : "Проверить снова"}</button>
          </> : <>
            {commentsLoading && !comments.length ? <p className="idea-comments-note" role="status">Загружаю комментарии…</p> : comments.length ? <ul className="idea-comment-list">
              {comments.map((comment) => <li className="idea-comment" key={comment.id}>
                <div className="idea-comment-head">
                  <button type="button" className="idea-comment-author" onClick={() => { void openMemberProfile(comment.author_id); }}>{comment.author_name}</button>
                  <small>{formatCommentDate(comment.created_at)}</small>
                  {(comment.author_id === currentUserId || canModerate) && <button type="button" className="idea-comment-delete" onClick={() => requestConfirm({ kind: "delete-comment", commentId: comment.id, ideaId: idea.id, label: commentDeletePreview(comment.body) })}>Удалить</button>}
                </div>
                <p>{comment.body}</p>
              </li>)}
            </ul> : <p className="idea-comments-note">Комментариев пока нет. Будь первым.</p>}
            <form className="idea-comment-form" onSubmit={(event) => { void submitComment(event, idea.id); }}>
              <textarea aria-label={`Комментарий к идее «${idea.title}»`} maxLength={300} rows={2} value={draft} disabled={commentSubmittingId === idea.id} onChange={(event) => setCommentDrafts((current) => ({ ...current, [idea.id]: event.target.value }))} placeholder="Напиши короткий комментарий…"/>
              <div className="idea-comment-form-footer"><small>{draft.trim().length}/300</small><button type="submit" disabled={commentSubmittingId === idea.id || !draft.trim()}>{commentSubmittingId === idea.id ? "Отправляю…" : "Отправить"}</button></div>
              {ideaCommentError && <p className="error-message" role="alert">{ideaCommentError}</p>}
            </form>
          </>}
        </div>}
      </div>}
    </article>;
  }

  async function submitAuth(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lockAction("auth-submit")) return;
    setAuthSubmitting(true);
    setAuthError("");
    setAuthNotice("");
    const cleanLogin = authLogin.trim();
    const normalizedLogin = cleanLogin.toLowerCase();
    const hasMatchingLocalAccount = Boolean(account && normalizedLogin === account.login);
    const saveSession = (nextAccount: LocalAccount, displayName: string) => {
      localStorage.setItem("class6b-account-v1", JSON.stringify(nextAccount));
      localStorage.setItem("class6b-session-v1", nextAccount.login);
      setAccount(nextAccount);
      setNickname(displayName);
      localStorage.setItem("class6b-nickname", displayName);
      setIsAuthenticated(true);
      setAuthPassword("");
    };

    try {
      if (authMode === "register") {
        if (account && !hasSupabaseConfig()) { setAuthError("На этом устройстве уже есть профиль. Для нового аккаунта нужно общее хранилище."); return; }
        if (normalizedLogin.length < 3) { setAuthError("Логин должен быть не короче трёх символов."); return; }
        if (normalizedLogin === "admin") { setAuthError("Логин Admin уже зарезервирован."); return; }
        if (authPassword.length < 6) { setAuthError("Пароль должен содержать минимум 6 символов."); return; }
        const passwordSalt = randomHex(16);
        const recoverySalt = randomHex(16);
        const recoveryCode = randomRecoveryCode();
        const newAccount: LocalAccount = {
          login: normalizedLogin,
          passwordSalt,
          passwordHash: await hashSecret(authPassword, passwordSalt),
          recoverySalt,
          recoveryHash: await hashSecret(recoveryCode, recoverySalt),
        };
        if (hasSupabaseConfig()) {
          let client;
          try { client = await getPortalAuthClient(); }
          catch { setAuthError("Не удалось подключиться. Проверь интернет и попробуй ещё раз."); return; }
          if (!client) { setAuthError("Не получилось подключиться к хранилищу."); return; }
          const { data, error } = await client.rpc("register_portal_account", {
            target_login: newAccount.login,
            target_password_salt: newAccount.passwordSalt,
            target_password_hash: newAccount.passwordHash,
            target_recovery_salt: newAccount.recoverySalt,
            target_recovery_hash: newAccount.recoveryHash,
          });
          if (error) { setAuthError("Не удалось создать аккаунт. Попробуй ещё раз позже."); return; }
          if (data !== true) { setAuthError("Этот логин уже занят. Попробуй войти или выбери другой."); return; }
        }
        localStorage.setItem("class6b-account-v1", JSON.stringify(newAccount));
        localStorage.setItem("class6b-session-v1", newAccount.login);
        localStorage.setItem("class6b-nickname", cleanLogin);
        setAccount(newAccount);
        setNickname(cleanLogin);
        setIsAuthenticated(true);
        setAuthPassword("");
        setRecoveryCopied(false);
        setRecoveryCodeToShow(recoveryCode);
        return;
      }

      if (authMode === "recover") {
        if (normalizedLogin.length < 3) { setAuthError("Проверь логин."); return; }
        if (newPassword.length < 6) { setAuthError("Новый пароль должен содержать минимум 6 символов."); return; }
        const passwordSalt = randomHex(16);
        const passwordHash = await hashSecret(newPassword, passwordSalt);
        const nextRecoveryCode = randomRecoveryCode();
        const nextRecoverySalt = randomHex(16);
        const nextRecoveryHash = await hashSecret(nextRecoveryCode, nextRecoverySalt);
        if (hasSupabaseConfig()) {
          try {
            const client = await getPortalAuthClient();
            if (!client) throw new Error("Supabase is not configured");
            const { data: saltsData, error: saltsError } = await client.rpc("get_portal_auth_salts", { target_login: normalizedLogin });
            if (saltsError) throw saltsError;
            const salts = readPortalAuthSalts(saltsData);
            if (!salts) throw new Error("Auth salts are unavailable");
            const recoveryHash = await hashSecret(recoveryInput.trim(), salts.recoverySalt);
            const { data, error } = await client.rpc("reset_portal_password", {
              target_login: normalizedLogin,
              target_recovery_hash: recoveryHash,
              target_password_salt: passwordSalt,
              target_password_hash: passwordHash,
              next_recovery_salt: nextRecoverySalt,
              next_recovery_hash: nextRecoveryHash,
            });
            if (error) throw error;
            if (data !== true) { setAuthError("Логин или код восстановления не подошёл."); return; }
          } catch {
            setAuthError("Не удалось восстановить пароль. Проверь подключение и попробуй ещё раз.");
            return;
          }
        } else {
          if (!hasMatchingLocalAccount || !account?.recoveryHash) { setAuthError("Логин или код восстановления не подошёл."); return; }
          const localRecoveryHash = await hashSecret(recoveryInput.trim(), account.recoverySalt);
          if (localRecoveryHash !== account.recoveryHash) { setAuthError("Логин или код восстановления не подошёл."); return; }
        }
        const updatedAccount: LocalAccount = {
          login: normalizedLogin,
          passwordSalt,
          passwordHash,
          recoverySalt: nextRecoverySalt,
          recoveryHash: nextRecoveryHash,
        };
        localStorage.setItem("class6b-account-v1", JSON.stringify(updatedAccount));
        localStorage.removeItem("class6b-session-v1");
        setAccount(updatedAccount);
        setAuthMode("login");
        setAuthPassword("");
        setRecoveryInput("");
        setNewPassword("");
        setAuthNotice("Пароль обновлён. Сохрани новый код восстановления.");
        setRecoveryCopied(false);
        setRecoveryCodeToShow(nextRecoveryCode);
        return;
      }

      if (normalizedLogin.length < 3 || !authPassword) { setAuthError("Введи логин и пароль."); return; }
      if (hasSupabaseConfig()) {
        try {
          const client = await getPortalAuthClient();
          if (!client) throw new Error("Supabase is not configured");
          const { data: saltsData, error: saltsError } = await client.rpc("get_portal_auth_salts", { target_login: normalizedLogin });
          if (saltsError) throw saltsError;
          const salts = readPortalAuthSalts(saltsData);
          if (!salts) throw new Error("Auth salts are unavailable");
          const remotePasswordHash = await hashSecret(authPassword, salts.passwordSalt);
          const { data: valid, error: verifyError } = await client.rpc("verify_portal_login", {
            target_login: normalizedLogin,
            target_password_hash: remotePasswordHash,
          });
          if (verifyError) throw verifyError;
          if (valid === true) {
            saveSession({ login: normalizedLogin, passwordSalt: salts.passwordSalt, passwordHash: remotePasswordHash, recoverySalt: salts.recoverySalt, recoveryHash: "" }, cleanLogin);
            return;
          }

          if (hasMatchingLocalAccount && account) {
            const localPasswordHash = await hashSecret(authPassword, account.passwordSalt);
            if (localPasswordHash === account.passwordHash) {
              const migrationRecoverySalt = account.recoverySalt || randomHex(16);
              const migrationRecoveryHash = account.recoveryHash || await hashSecret(randomRecoveryCode(), migrationRecoverySalt);
              const { data: migrated, error: migrationError } = await client.rpc("register_portal_account", {
                target_login: account.login,
                target_password_salt: account.passwordSalt,
                target_password_hash: account.passwordHash,
                target_recovery_salt: migrationRecoverySalt,
                target_recovery_hash: migrationRecoveryHash,
              });
              if (migrationError) throw migrationError;
              if (migrated === true) {
                saveSession({ ...account, recoverySalt: migrationRecoverySalt, recoveryHash: migrationRecoveryHash }, cleanLogin);
                return;
              }
            }
          }
          setAuthError("Неверный логин или пароль.");
          return;
        } catch {
          if (hasMatchingLocalAccount && account) {
            const localPasswordHash = await hashSecret(authPassword, account.passwordSalt);
            if (localPasswordHash === account.passwordHash) {
              saveSession(account, cleanLogin);
              return;
            }
          }
          setAuthError("Не удалось подключиться. Проверь интернет и попробуй ещё раз.");
          return;
        }
      }

      if (!hasMatchingLocalAccount || !account) { setAuthError("Неверный логин или пароль."); return; }
      const candidate = await hashSecret(authPassword, account.passwordSalt);
      if (candidate !== account.passwordHash) { setAuthError("Неверный логин или пароль."); return; }
      saveSession(account, cleanLogin);
    } catch {
      setAuthError("Не получилось обработать данные входа. Попробуй ещё раз.");
    } finally {
      setAuthSubmitting(false);
      unlockAction("auth-submit");
    }
  }

  function performLogout() {
    localStorage.removeItem("class6b-session-v1");
    setAuthMode("login");
    setAuthLogin(account?.login ?? "");
    setAuthPassword("");
    setShowSettings(false);
    setIsAuthenticated(false);
  }

  function requestLogout() {
    setConfirmError("");
    setConfirmAction({ kind: "logout" });
  }

  function requestConfirm(action: UserConfirmAction) {
    setConfirmError("");
    setConfirmAction(action);
  }

  async function copyRecoveryCode() {
    if (!recoveryCodeToShow) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(recoveryCodeToShow);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      const helper = document.createElement("textarea");
      helper.value = recoveryCodeToShow;
      helper.setAttribute("readonly", "");
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.select();
      try { document.execCommand("copy"); } catch { /* The code stays visible if copying is blocked. */ }
      document.body.removeChild(helper);
    }
    setRecoveryCopied(true);
  }

  function recordDailyAnswer() {
    const today = todayKey();
    setDaily((current) => {
      const base = current.date === today ? current : { ...current, date: today, answered: 0 };
      const previousGoalDate = base.lastGoalDate;
      let streak = base.streak;
      if (previousGoalDate && dayGap(previousGoalDate, today) > 1) streak = 0;
      const answered = base.answered + 1;
      let lastGoalDate = previousGoalDate;
      if (answered >= DAILY_GOAL && previousGoalDate !== today) {
        lastGoalDate = today;
        streak = previousGoalDate && dayGap(previousGoalDate, today) === 1 ? streak + 1 : 1;
      }
      return { date: today, answered, streak, lastGoalDate };
    });
  }

  function closeSessionModal() {
    if (startingDeck) return;
    setPendingDeckIndex(null);
    setSessionError("");
  }

  function closeTopModal() {
    if (updateInfo) return true;
    if (pendingAdminDelete) {
      if (!adminActionLoading) setPendingAdminDelete(null);
      return true;
    }
    if (confirmAction) {
      if (!confirmLoading) {
        setConfirmAction(null);
        setConfirmError("");
      }
      return true;
    }
    if (recoveryCodeToShow) {
      setRecoveryCodeToShow("");
      setRecoveryCopied(false);
      return true;
    }
    if (profileMemberId) {
      setProfileMemberId(null);
      return true;
    }
    if (showAdminPanel) {
      setShowAdminPanel(false);
      return true;
    }
    if (showForm) {
      if (!ideaSubmitting) setShowForm(false);
      return true;
    }
    if (pendingDeckIndex !== null) {
      closeSessionModal();
      return true;
    }
    if (showSettings) {
      setShowSettings(false);
      return true;
    }
    if (showLeaderboard) {
      setShowLeaderboard(false);
      return true;
    }
    return false;
  }

  async function confirmUserAction() {
    if (!confirmAction || confirmLoading || !lockAction("user-confirm")) return;
    if (confirmAction.kind === "quiz") {
      unlockAction("user-confirm");
      setConfirmAction(null);
      returnToDecks();
      return;
    }
    if (confirmAction.kind === "logout") {
      unlockAction("user-confirm");
      setConfirmAction(null);
      performLogout();
      return;
    }
    if (confirmAction.kind === "delete-comment") {
      const { commentId, ideaId } = confirmAction;
      setConfirmLoading(true);
      setConfirmError("");
      try {
        const client = getSupabaseClient();
        if (client) {
          if (!cloudReady) {
            setConfirmError("Нет подключения к общему хранилищу. Попробуй ещё раз.");
            return;
          }
          const { data, error } = await client.from("class_idea_comments")
            .delete()
            .eq("id", commentId)
            .select("id");
          if (error || !Array.isArray(data) || !data.length) {
            setConfirmError("Не удалось удалить комментарий. Возможно, он уже удалён. Обнови приложение и попробуй ещё раз.");
            return;
          }
        }
        setCommentsByIdea((current) => ({
          ...current,
          [ideaId]: (current[ideaId] ?? []).filter((comment) => comment.id !== commentId),
        }));
        setConfirmAction(null);
      } catch {
        setConfirmError("Не удалось удалить комментарий. Проверь подключение и попробуй ещё раз.");
      } finally {
        setConfirmLoading(false);
        unlockAction("user-confirm");
      }
      return;
    }
    setConfirmLoading(true);
    setConfirmError("");
    const ideaId = confirmAction.ideaId;
    try {
      const client = getSupabaseClient();
      if (client) {
        if (!cloudReady) {
          setConfirmError("Нет подключения к общему хранилищу. Попробуй ещё раз.");
          return;
        }
        const { data: userData, error: userError } = await client.auth.getUser();
        if (userError || !userData.user) {
          setConfirmError("Не удалось удалить идею. Проверь подключение и попробуй ещё раз.");
          return;
        }
        const { data, error } = await client.from("class_ideas")
          .delete()
          .eq("id", ideaId)
          .eq("author_id", userData.user.id)
          .eq("status", "pending")
          .select("id");
        if (error || !Array.isArray(data) || !data.length) {
          setConfirmError("Не удалось удалить идею. Возможно, она уже проверена. Обнови приложение и попробуй ещё раз.");
          return;
        }
      }
      setIdeas((current) => current.filter((idea) => idea.id !== ideaId));
      setVoted((current) => current.filter((ideaIdItem) => ideaIdItem !== ideaId));
      setCommentsByIdea((current) => {
        const next = { ...current };
        delete next[ideaId];
        return next;
      });
      setOpenCommentsIds((current) => current.filter((ideaIdItem) => ideaIdItem !== ideaId));
      setConfirmAction(null);
    } catch {
      setConfirmError("Не удалось удалить идею. Проверь подключение и попробуй ещё раз.");
    } finally {
      setConfirmLoading(false);
      unlockAction("user-confirm");
    }
  }

  const currentQuestion = activeDeck === null ? null : shuffledCards[questionIndex] ?? null;
  const answeredCurrentQuestion = selectedAnswers[questionIndex] !== undefined;
  const completedQuestions = questionIndex + (answeredCurrentQuestion ? 1 : 0);
  const pendingDeckRemaining = pendingDeckIndex === null ? 0 : cardBankLoaded
    ? decks[pendingDeckIndex]?.cards.length ?? 0
    : deckCatalog[pendingDeckIndex]?.count ?? 260;
  const pendingSessionOptions = getSessionLengthOptions(pendingDeckRemaining);
  const visibleIdeas = ideas.filter(isFifteenMinuteIdea);
  const sortedVisibleIdeas = [...visibleIdeas].sort((a, b) => {
    if (ideaSort === "popular") return b.votes - a.votes;
    return (b.createdAt ?? "").localeCompare(a.createdAt ?? "");
  });
  const normalizedNickname = nickname.trim().toLocaleLowerCase("ru-RU");
  const myIdeas = visibleIdeas.filter((idea) => {
    const sameAuthor = idea.author.trim().toLocaleLowerCase("ru-RU") === normalizedNickname;
    const sameDevice = !idea.authorId || !currentUserId || idea.authorId === currentUserId;
    return Boolean(normalizedNickname && sameAuthor && sameDevice);
  });
  const myIdeaIds = new Set(myIdeas.map((idea) => idea.id));
  const reputation = myIdeas.reduce((total, idea) => total + idea.votes, 0);
  const cardRank = getCardRank(cardPoints);
  const cardRankProgress = cardRank.nextRank
    ? Math.max(0, Math.min(100, ((cardPoints - cardRank.minPoints) / (cardRank.nextRank.minPoints - cardRank.minPoints)) * 100))
    : 100;
  const canModerate = isCloudAdmin;
  const activeLeaderboard = leaderboardPeriod === "week" ? weeklyLeaderboard : leaderboard;
  const activeLeaderboardError = leaderboardPeriod === "week" ? weeklyLeaderboardError : leaderboardError;
  const activeLeaderboardLoading = leaderboardPeriod === "week" ? weeklyLeaderboardLoading : leaderboardLoading;
  const memberProfileIdeas = memberProfile
    ? ideas.filter((idea) => idea.status === "Одобрено" && idea.authorId && memberProfile.author_ids.includes(idea.authorId))
    : [];
  const memberRank = memberProfile ? getCardRank(memberProfile.card_points) : null;
  const activeNavIndex = Math.max(0, navigationItems.findIndex(([key]) => key === section));
  const submittedCurrentQuestion = selectedAnswers[questionIndex];
  const dailyCompleted = daily.answered >= DAILY_GOAL;
  const continueDeckIndex = decks.findIndex((deck) => !cardBankLoaded || deck.cards.length > 0);
  const continueDeckLabel = continueDeckIndex >= 0 ? `Продолжить: ${decks[continueDeckIndex].title}` : "Все наборы пройдены";
  const quizActive = section === "cards" && activeDeck !== null && !quizFinished && Boolean(currentQuestion);

  function changeIdeaSort(nextSort: IdeaSort) {
    if (nextSort === ideaSort) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const list = ideaListRef.current;
    if (reducedMotion || !list) {
      ideaFlipTopsRef.current = new Map();
      setIdeaSort(nextSort);
      return;
    }
    const tops = new Map<string, number>();
    list.querySelectorAll<HTMLElement>(".idea-row[data-idea-id]").forEach((card) => {
      const id = card.dataset.ideaId;
      if (id) tops.set(id, card.getBoundingClientRect().top);
    });
    ideaFlipTopsRef.current = tops;
    setIdeaSort(nextSort);
  }

  useLayoutEffect(() => {
    const previousTops = ideaFlipTopsRef.current;
    if (!previousTops.size) return;
    ideaFlipTopsRef.current = new Map();
    const list = ideaListRef.current;
    if (!list || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    list.querySelectorAll<HTMLElement>(".idea-row[data-idea-id]").forEach((card) => {
      const id = card.dataset.ideaId;
      const oldTop = id ? previousTops.get(id) : undefined;
      if (oldTop === undefined) return;
      const delta = oldTop - card.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) return;
      card.animate(
        [{ transform: `translateY(${delta}px)` }, { transform: "translateY(0)" }],
        { duration: 420, easing: "cubic-bezier(.2,.82,.2,1)" },
      );
    });
  }, [ideaSort]);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !cloudReady || !client || section !== "cards" || activeDeck === null || !currentQuestion || submittedCurrentQuestion) return;

    let cancelled = false;
    let requestInFlight = false;
    const syncCurrentDeck = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const selectedDeck = activeDeck;
        const visibleQuestion = currentQuestion;
        const visibleIndex = questionIndex;
        const { data, error } = await client.rpc("get_class_card_questions", { target_subject: deckCatalog[selectedDeck].subject });
        if (cancelled || error) return;
        const availableCards = (Array.isArray(data) ? data : []).map((row) => fromCardQuestion(row as CardQuestionRow));
        const availableIds = new Set(availableCards.map((card) => card.id));
        setDecks((current) => current.map((deck, index) => index === selectedDeck ? { ...deck, cards: availableCards } : deck));

        if (!availableIds.has(visibleQuestion.id) && shuffledCards[visibleIndex]?.id === visibleQuestion.id) {
          const nextSession = [...shuffledCards.slice(0, visibleIndex), ...shuffledCards.slice(visibleIndex + 1)];
          setSessionSkippedQuestions((count) => count + 1);
          setCardAnswerError("Этот вопрос уже решили на другом устройстве — пропускаю его.");
          setShuffledCards(nextSession);
          if (visibleIndex >= nextSession.length) setQuizFinished(true);
        }
      } catch {
        // Retry on the next focus or polling interval.
      } finally {
        requestInFlight = false;
      }
    };
    const syncWhenVisible = () => { if (document.visibilityState === "visible") void syncCurrentDeck(); };

    void syncCurrentDeck();
    const timer = window.setInterval(syncWhenVisible, 15_000);
    window.addEventListener("focus", syncWhenVisible);
    window.addEventListener("online", syncWhenVisible);
    document.addEventListener("visibilitychange", syncWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", syncWhenVisible);
      window.removeEventListener("online", syncWhenVisible);
      document.removeEventListener("visibilitychange", syncWhenVisible);
    };
  }, [authReady, isAuthenticated, cloudReady, section, activeDeck, questionIndex, currentQuestion?.id, submittedCurrentQuestion, shuffledCards]);

  useEffect(() => {
    if (!topModal) {
      if (modalIsOpenRef.current) {
        modalIsOpenRef.current = false;
        const trigger = modalTriggerRef.current;
        modalTriggerRef.current = null;
        modalLastFocusRef.current = {};
        if (trigger && document.contains(trigger)) trigger.focus();
      }
      return;
    }
    const dialog = document.querySelector<HTMLElement>(`[data-modal="${topModal}"]`);
    if (!dialog) return;
    if (!modalIsOpenRef.current) {
      modalIsOpenRef.current = true;
      modalTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
    const getFocusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter((element) => element.getClientRects().length > 0);
    const savedFocus = modalLastFocusRef.current[topModal];
    const target = savedFocus && dialog.contains(savedFocus)
      ? savedFocus
      : dialog.querySelector<HTMLElement>("[data-autofocus]") ?? getFocusable()[0];
    target?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeModalRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = getFocusable();
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && dialog.contains(active)) modalLastFocusRef.current[topModal] = active;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [topModal]);

  useEffect(() => {
    const portalWindow = window as PortalWindow;
    const handleBack = () => {
      if (closeModalRef.current()) return true;
      if (!isAuthenticated) {
        if (authMode !== "login") {
          setAuthMode("login");
          setAuthError("");
          setAuthNotice("");
          return true;
        }
        return false;
      }
      if (section !== "home") {
        setNavDirection("backward");
        setCardBankError("");
        setSessionError("");
        setSection("home");
        return true;
      }
      return false;
    };
    portalWindow.__classPortalHandleBack = handleBack;
    return () => {
      if (portalWindow.__classPortalHandleBack === handleBack) delete portalWindow.__classPortalHandleBack;
    };
  }, [isAuthenticated, authMode, section]);

  useEffect(() => {
    closeModalRef.current = closeTopModal;
    refreshCommentsRef.current = refreshComments;
  });

  useEffect(() => {
    let activeButton: HTMLButtonElement | null = null;
    let activeGlow: HTMLSpanElement | null = null;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let releaseTimer: number | null = null;

    function clearReleaseTimer() {
      if (releaseTimer !== null) {
        window.clearTimeout(releaseTimer);
        releaseTimer = null;
      }
    }

    function fadeGlow(glow: HTMLSpanElement | null, animate: boolean) {
      if (!glow) return;
      if (!animate) {
        glow.remove();
        return;
      }
      glow.classList.remove("is-growing");
      glow.classList.add("is-fading");
      window.setTimeout(() => glow.remove(), 340);
    }

    function releasePress(animate: boolean) {
      const button = activeButton;
      const glow = activeGlow;
      activeButton = null;
      activeGlow = null;
      activePointerId = null;
      if (!button) return;
      button.classList.remove("press-live");
      fadeGlow(glow, animate);
      if (!animate) {
        button.classList.remove("press-release");
        return;
      }
      button.classList.add("press-release");
      clearReleaseTimer();
      releaseTimer = window.setTimeout(() => {
        button.classList.remove("press-release");
        releaseTimer = null;
      }, 560);
    }

    function stretchTowardPoint(button: HTMLButtonElement, clientX: number, clientY: number) {
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const x = Math.min(Math.max(clientX - rect.left, 0), rect.width);
      const y = Math.min(Math.max(clientY - rect.top, 0), rect.height);
      const nx = (x / rect.width - 0.5) * 2;
      const ny = (y / rect.height - 0.5) * 2;
      const compact = Math.min(rect.width, rect.height) < 48;
      const base = compact ? 1.09 : 1.038;
      const stretchX = compact ? 0.11 : Math.min(0.1, 16 / rect.width);
      const stretchY = compact ? 0.11 : 0.1;
      const shiftX = compact ? 3.2 : 2.6;
      const shiftY = compact ? 3.2 : 2.6;
      button.style.setProperty("--press-sx", (base + Math.abs(nx) * stretchX).toFixed(4));
      button.style.setProperty("--press-sy", (base + Math.abs(ny) * stretchY).toFixed(4));
      button.style.setProperty("--press-x", `${(nx * shiftX).toFixed(2)}px`);
      button.style.setProperty("--press-y", `${(ny * shiftY).toFixed(2)}px`);
      button.style.setProperty("--press-rot", `${(nx * 0.55).toFixed(2)}deg`);
      button.style.setProperty("--press-lx", `${x.toFixed(2)}px`);
      button.style.setProperty("--press-ly", `${y.toFixed(2)}px`);
      button.style.setProperty("--press-d", `${Math.ceil(Math.hypot(rect.width, rect.height) * 1.45)}px`);
      return true;
    }

    function handlePointerDown(event: PointerEvent) {
      if (!pressEffectsRef.current) return;
      if (!event.isPrimary) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const target = event.target instanceof Element ? event.target.closest("button") : null;
      if (!(target instanceof HTMLButtonElement)) return;
      if (target.disabled || target.getAttribute("aria-disabled") === "true") return;
      if (activeButton) releasePress(false);
      clearReleaseTimer();
      target.classList.remove("press-release");
      if (!stretchTowardPoint(target, event.clientX, event.clientY)) return;
      const glow = document.createElement("span");
      glow.className = "press-glow";
      glow.setAttribute("aria-hidden", "true");
      target.appendChild(glow);
      void target.offsetWidth;
      target.classList.add("press-live");
      glow.classList.add("is-growing");
      activeButton = target;
      activeGlow = glow;
      activePointerId = event.pointerId;
      startX = event.clientX;
      startY = event.clientY;
      triggerPressHaptic();
    }

    function handlePointerMove(event: PointerEvent) {
      if (!activeButton || event.pointerId !== activePointerId) return;
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > 18) {
        releasePress(false);
        return;
      }
      stretchTowardPoint(activeButton, event.clientX, event.clientY);
    }

    function handlePointerEnd(event: PointerEvent) {
      if (!activeButton || event.pointerId !== activePointerId) return;
      releasePress(event.type === "pointerup");
    }

    function handlePageHide() {
      releasePress(false);
    }

    document.addEventListener("pointerdown", handlePointerDown, { passive: true });
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", handlePointerEnd, { passive: true });
    window.addEventListener("pointercancel", handlePointerEnd, { passive: true });
    window.addEventListener("blur", handlePageHide);
    document.addEventListener("visibilitychange", handlePageHide);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("blur", handlePageHide);
      document.removeEventListener("visibilitychange", handlePageHide);
      clearReleaseTimer();
      releasePress(false);
    };
  }, []);

  function navigateFromBottomBar(nextSection: Section) {
    if (nextSection === section) return;
    const nextIndex = navigationItems.findIndex(([key]) => key === nextSection);
    setNavDirection(nextIndex >= activeNavIndex ? "forward" : "backward");
    setCardBankError("");
    setSessionError("");
    setSection(nextSection);
  }

  function startDeck(index: number, navigateToCards = false, length = sessionLength, cards = decks[index]?.cards ?? []) {
    if (!cards.length) {
      setCardBankError("В этом наборе больше нет новых вопросов.");
      return;
    }
    scoredQuestionIndexes.current = new Set();
    setActiveDeck(index);
    setShuffledCards(shuffleCards(cards).slice(0, length));
    setQuestionIndex(0);
    setSelectedAnswers({});
    setQuizFinished(false);
    setSessionCorrect(0);
    setSessionIncorrect(0);
    setSessionSkippedQuestions(0);
    setSessionPointsDelta(0);
    setSessionWrongQuestions([]);
    setShowSessionReview(false);
    setCardAnswerError("");
    if (navigateToCards) setSection("cards");
  }

  async function submitCardAnswer(question: Flashcard, optionIndex: number, absoluteIndex: number) {
    if (scoredQuestionIndexes.current.has(absoluteIndex)) return;
    const client = getSupabaseClient();
    if (!client || !cloudReady) {
      setCardAnswerError("Нет соединения с хранилищем. Подключись к интернету и попробуй ещё раз.");
      return;
    }
    scoredQuestionIndexes.current.add(absoluteIndex);
    setAnswerSubmitting(true);
    setCardAnswerError("");
    try {
      const { data, error } = await client.rpc("submit_class_card_answer", {
        target_question_id: question.id,
        target_choice_index: optionIndex,
        target_nickname: nickname.trim() || "Ученик",
      });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as {
        correct_option_index: number;
        selected_option_index: number;
        points_delta: number;
        total_points: number;
        already_answered: boolean;
      } | null;
      if (!row) throw new Error("Empty answer result");

      const delta = Number(row.points_delta);
      const totalAfter = normalizeCardPoints(Number(row.total_points));
      const correctOptionIndex = Number(row.correct_option_index);
      const selectedOptionIndex = Number(row.selected_option_index);
      if (![delta, totalAfter, correctOptionIndex, selectedOptionIndex].every(Number.isFinite)) throw new Error("Invalid answer result");
      const isCorrect = selectedOptionIndex === correctOptionIndex;
      setSessionPointsDelta((current) => current + delta);
      if (isCorrect) setSessionCorrect((current) => current + 1);
      else {
        setSessionIncorrect((current) => current + 1);
        setSessionWrongQuestions((current) => [...current, { question, selectedOptionIndex, correctOptionIndex }]);
      }
      if (!row.already_answered) recordDailyAnswer();
      cardPointsRef.current = totalAfter;
      setCardPoints(cardPointsRef.current);
      setDecks((current) => current.map((deck) => ({
        ...deck,
        cards: deck.cards.filter((card) => card.id !== question.id),
      })));
      setSelectedAnswers((current) => ({
        ...current,
        [absoluteIndex]: {
          optionIndex: selectedOptionIndex,
          correctOptionIndex,
          delta,
          totalAfter: cardPointsRef.current,
          alreadyAnswered: Boolean(row.already_answered),
        },
      }));
      setCardAnswerError("");
    } catch {
      scoredQuestionIndexes.current.delete(absoluteIndex);
      setCardAnswerError("Не получилось проверить ответ. Проверь интернет и попробуй ещё раз.");
    } finally {
      setAnswerSubmitting(false);
    }
  }

  function openDeckOptions(index: number, navigateToCards = false) {
    if (cardBankLoaded && !decks[index]?.cards.length) {
      setCardBankError("В этом наборе больше нет новых вопросов.");
      if (navigateToCards) setSection("cards");
      return;
    }
    const remaining = decks[index]?.cards.length ?? 0;
    setSessionLength(Math.min(15, remaining || 15));
    setSessionError("");
    setCardBankError("");
    setPendingDeckIndex(index);
    setPendingDeckNavigatesToCards(navigateToCards);
  }

  async function beginSelectedDeck() {
    if (pendingDeckIndex === null || startingDeck || !lockAction("start-deck")) return;
    const client = getSupabaseClient();
    if (!client || !cloudReady) {
      setSessionError(hasSupabaseConfig()
        ? "Нет подключения к общему хранилищу. Проверь интернет и попробуй ещё раз."
        : "Карточки пока недоступны. Попроси администратора обновить приложение.");
      unlockAction("start-deck");
      return;
    }
    setStartingDeck(true);
    setSessionError("");
    try {
      const selectedDeckIndex = pendingDeckIndex;
      const { data, error } = await client.rpc("get_class_card_questions", { target_subject: deckCatalog[selectedDeckIndex].subject });
      if (error) throw error;
      const freshCards = (Array.isArray(data) ? data : []).map((row) => fromCardQuestion(row as CardQuestionRow));
      setDecks((current) => current.map((deck, index) => index === selectedDeckIndex ? { ...deck, cards: freshCards } : deck));
      setCardBankLoaded(true);
      if (!freshCards.length) {
        setCardBankError("В этом наборе больше нет новых вопросов.");
        setPendingDeckIndex(null);
        setSessionError("");
        if (pendingDeckNavigatesToCards) setSection("cards");
        return;
      }
      setCardBankError("");
      setSessionError("");
      startDeck(selectedDeckIndex, pendingDeckNavigatesToCards, Math.min(sessionLength, freshCards.length), freshCards);
      setPendingDeckIndex(null);
    } catch {
      setSessionError("Не удалось обновить список вопросов. Проверь интернет и попробуй ещё раз.");
    } finally {
      setStartingDeck(false);
      unlockAction("start-deck");
    }
  }

  function requestReturnToDecks() {
    if (activeDeck !== null && !quizFinished) {
      requestConfirm({ kind: "quiz" });
      return;
    }
    returnToDecks();
  }

  function returnToDecks() {
    scoredQuestionIndexes.current = new Set();
    setActiveDeck(null);
    setShuffledCards([]);
    setQuestionIndex(0);
    setSelectedAnswers({});
    setQuizFinished(false);
    setShowSessionReview(false);
    setCardAnswerError("");
  }

  const recoveryModal = recoveryCodeToShow ? <div className="modal-backdrop"><section className="modal recovery-modal" role="dialog" aria-modal="true" aria-labelledby="recovery-title" data-modal="recovery"><h2 id="recovery-title">Код восстановления</h2><p>Сохрани его: после закрытия посмотреть код будет нельзя. Он понадобится, если забудешь пароль.</p><code>{recoveryCodeToShow}</code><div className="recovery-actions"><button type="button" className={recoveryCopied ? "copy-code-button copied" : "copy-code-button"} onClick={() => { void copyRecoveryCode(); }} aria-live="polite">{recoveryCopied ? "Скопировано" : "Скопировать код"}</button><button className="primary-button" type="button" onClick={() => { setRecoveryCodeToShow(""); setRecoveryCopied(false); }}>Сохранил, продолжить</button></div></section></div> : null;

  const updateOverlay = updateInfo ? (
    <div className="modal-backdrop update-gate" data-update-gate>
      <section className="modal update-modal" role="alertdialog" aria-modal="true" aria-labelledby="update-gate-title" aria-describedby="update-gate-copy">
        <span className="update-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg></span>
        <h2 id="update-gate-title">Вышла новая версия</h2>
        <p id="update-gate-copy">Эта версия приложения устарела. Пока обновление не установлено, пользоваться «Класс 6Б» нельзя.</p>
        <p className="modal-note">На сайте страница обновится сама. Для Android скачай и установи новый APK у администратора или открой сайт.</p>
        <button type="button" className="primary-button" autoFocus onClick={applyUpdate}>Обновить</button>
      </section>
    </div>
  ) : null;

  if (!authReady) return (
    <>
      <main className="mobile-app auth-loading" role="status" aria-live="polite" aria-label="Загрузка портала «Класс 6Б»">
        <div className="loading-card">
          <Image className="loading-logo" src={publicAsset("/icon-192.png")} width={76} height={76} alt="" priority unoptimized />
          <b>Класс 6Б</b>
          <span>Загружаем портал…</span>
          <div className="loading-dots" aria-hidden="true"><i/><i/><i/></div>
        </div>
      </main>
      {updateOverlay}
    </>
  );

  if (!isAuthenticated) return (
    <>
      <main className="mobile-app auth-page">
      <section className={authMode === "register" ? "auth-main auth-main-register" : "auth-main"}>
        <div className="auth-heading">
          <div className="auth-brand">
            <Image className="auth-brand-logo" src={publicAsset("/icon-192.png")} width={40} height={40} alt="" priority unoptimized />
            <span className="auth-brand-name">Класс 6Б</span>
          </div>
          <h1>{authMode === "register" ? "Регистрация" : authMode === "recover" ? "Новый пароль" : "Вход"}</h1>
        </div>
        <form className="auth-form" onSubmit={submitAuth}>
          {authMode !== "recover" ? <div className="auth-tabs" role="tablist" aria-label="Вход или регистрация">
            <button type="button" role="tab" aria-selected={authMode === "login"} className={authMode === "login" ? "auth-tab active" : "auth-tab"} onClick={() => { setAuthMode("login"); setAuthLogin(account?.login ?? ""); setAuthPassword(""); setAuthError(""); setAuthNotice(""); }}>Вход</button>
            <button type="button" role="tab" aria-selected={authMode === "register"} className={authMode === "register" ? "auth-tab active" : "auth-tab"} onClick={() => { setAuthMode("register"); setAuthLogin(""); setAuthPassword(""); setAuthError(""); setAuthNotice(""); }}>Регистрация</button>
          </div> : null}
          {authMode === "recover" ? <>
            <label>Логин<input required autoComplete="username" value={authLogin} onChange={(event) => setAuthLogin(event.target.value)} placeholder="Твой логин"/></label>
            <label>Код восстановления<input required inputMode="numeric" minLength={6} maxLength={8} pattern="[0-9]{6,8}" value={recoveryInput} onChange={(event) => setRecoveryInput(event.target.value.replace(/\D/g, ""))} placeholder="6–8 цифр"/></label>
            <label>Новый пароль<input required type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="От 6 символов"/></label>
          </> : <>
            <label>Логин<input required autoComplete="username" minLength={3} maxLength={32} value={authLogin} onChange={(event) => setAuthLogin(event.target.value)} placeholder="Например, Арман"/></label>
            <label>Пароль<input required type="password" autoComplete={authMode === "register" ? "new-password" : "current-password"} minLength={authMode === "register" ? 6 : undefined} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={authMode === "register" ? "Минимум 6 символов" : "Твой пароль"}/></label>
          </>}
          {authMode === "login" && <button type="button" className="auth-link" onClick={() => { setAuthMode("recover"); setAuthError(""); setAuthNotice(""); }}>Забыли пароль?</button>}
          {authMode === "recover" && <button type="button" className="auth-link" onClick={() => { setAuthMode("login"); setAuthError(""); setAuthNotice(""); }}>Назад ко входу</button>}
          {authError && <p className="auth-error" role="alert">{authError}</p>}
          {authNotice && <p className="auth-notice" role="status">{authNotice}</p>}
          <button className="auth-submit" type="submit" disabled={authSubmitting}>{authSubmitting ? "Подожди…" : authMode === "register" ? "Создать аккаунт" : authMode === "recover" ? "Сохранить пароль" : "Войти"}</button>
        </form>
      </section>
      {recoveryModal}
      {updateOverlay}
    </main>
    </>
  );

  return (
    <>
    <main className={quizActive ? "mobile-app quiz-active" : "mobile-app"}>
      <header className="profile-bar">
        <div className="identity-button">
          <span className="identity-mark">{nickname ? nickname[0].toUpperCase() : "У"}</span>
          <span className="identity-copy"><b>{nickname || "Пользователь"}</b></span>
        </div>
        <button className="top-settings" onClick={() => setShowSettings(true)} aria-label="Настройки" title="Настройки"><Icon name="settings"/></button>
      </header>

      <div className={`screen-content ${navDirection === "forward" ? "slide-from-right" : "slide-from-left"}${section === "home" ? " no-scroll" : ""}${quizActive ? " quiz-focus" : ""}`} key={section}>
        <div className="screen-heading">
          <h1>{section === "home" ? "Что сегодня?" : pageTitle[section]}</h1>
          <p>{section === "home" ? "Карточки, идеи на 15 минут и твой профиль" : section === "cards" ? "Выбери тему и проверь себя" : section === "activities" ? "Короткие игры и занятия без подготовки" : "Твои идеи и поддержка других"}</p>
        </div>
        {cloudError && <p className="error-message" role="alert">{cloudError}</p>}
        {hasSupabaseConfig() && !cloudReady && !cloudError && <p className="modal-note" role="status">Подключаем общее хранилище…</p>}
        {section === "home" && <>
          <section className="home-summary" aria-label="Цель на сегодня и следующий набор">
            <div className="home-stats">
              <div className="home-stat"><span>Цель на сегодня</span><b>{dailyCompleted ? "Выполнено" : `${Math.min(daily.answered, DAILY_GOAL)} из ${DAILY_GOAL}`}</b></div>
              <div className="home-stat"><span>Серия дней</span><b>{dayCountLabel(daily.streak)}</b></div>
            </div>
            <button type="button" className="home-continue" onClick={() => { if (continueDeckIndex >= 0) openDeckOptions(continueDeckIndex, true); else navigateFromBottomBar("cards"); }}>
              <span>{continueDeckLabel}</span>
              <span aria-hidden="true">→</span>
            </button>
          </section>
          <div className="home-quick">
            <button type="button" className="home-quick-tile" onClick={() => navigateFromBottomBar("activities")}>
              <span className="home-quick-copy"><small>Идеи для 15 минут</small><b>{visibleIdeas.length ? ideaCountLabel(visibleIdeas.length) : "Пока пусто"}</b></span>
              <span className="home-quick-arrow" aria-hidden="true">→</span>
            </button>
            <button type="button" className="home-quick-tile" onClick={() => setShowForm(true)}>
              <span className="home-quick-copy"><small>Своя идея</small><b>Предложить</b></span>
              <span className="home-quick-arrow" aria-hidden="true">+</span>
            </button>
            <button type="button" className="home-quick-tile home-quick-wide" onClick={() => navigateFromBottomBar("profile")}>
              <span className="home-quick-copy"><small>Звание за карточки</small><b>{cardRank.name} · {formatPoints(cardPoints)}</b></span>
              <span className="home-quick-arrow" aria-hidden="true">→</span>
            </button>
          </div>
        </>}

        {section === "cards" && <section className="content-section">
          {cardBankError && !activeDeck && <p className="error-message" role="alert">{cardBankError}</p>}
          {quizFinished ? (
            <div className="quiz-panel quiz-finish-panel">
              <div className="quiz-finish-heading"><span>Тренировка завершена</span><h2>{subjectLabel(decks[activeDeck!].subject)}</h2></div>
              <div className="quiz-finish-score"><small>Изменение счёта</small><b className={sessionPointsDelta < 0 ? "negative" : "positive"}>{sessionPointsDelta > 0 ? "+" : sessionPointsDelta < 0 ? "−" : ""}{formatPoints(Math.abs(sessionPointsDelta))}</b></div>
              <div className="quiz-finish-stats"><div><b>{sessionCorrect}</b><small>верных</small></div><div><b>{sessionIncorrect}</b><small>ошибок</small></div><div><b>{sessionCorrect + sessionIncorrect ? `${Math.round((sessionCorrect / shuffledCards.length) * 100)}%` : "—"}</b><small>точность</small></div></div>
              {sessionCorrect + sessionIncorrect === 0 && sessionSkippedQuestions > 0 ? <p className="quiz-finish-note">Все вопросы уже решили на другом устройстве; повторно не показывал.</p> : sessionWrongQuestions.length ? <p className="quiz-finish-note">Ошибки учтены в результате. Каждый вопрос показывается только один раз.</p> : <p className="quiz-finish-note">Без ошибок. Отличная работа.</p>}
              {sessionWrongQuestions.length > 0 && <>
                <button type="button" className="quiz-review-toggle" aria-expanded={showSessionReview} aria-controls="quiz-review-panel" onClick={() => setShowSessionReview((visible) => !visible)}>
                  {showSessionReview ? "Скрыть разбор ошибок" : `Разбор ошибок · ${questionCountLabel(sessionWrongQuestions.length)}`}
                </button>
                {showSessionReview && <div className="quiz-review" id="quiz-review-panel">
                  <div className="quiz-review-list">
                    {sessionWrongQuestions.map((item, index) => <article className="quiz-review-card" key={`${item.question.id}-${index}`}>
                      <div className="quiz-review-number">Вопрос {index + 1}</div>
                      <b>{item.question.prompt}</b>
                      <p className="quiz-review-wrong">Твой ответ: {item.question.options[item.selectedOptionIndex] ?? "—"}</p>
                      <p className="quiz-review-correct">Правильный ответ: {item.question.options[item.correctOptionIndex] ?? "—"}</p>
                      {item.question.explanation && <p className="quiz-review-explanation">{item.question.explanation}</p>}
                    </article>)}
                  </div>
                  <p className="quiz-finish-note">Баллы за эти вопросы уже учтены и повторно не начисляются.</p>
                </div>}
              </>}
              {sessionSkippedQuestions > 0 && sessionCorrect + sessionIncorrect > 0 && <p className="quiz-finish-note">Пропущено {sessionSkippedQuestions}: их уже решили на другом устройстве.</p>}
              <button className="back-link" type="button" onClick={returnToDecks}>К наборам</button>
            </div>
          ) : !currentQuestion ? (
            <>
              <div className="card-rank-card">
                <div className="card-rank-heading"><div><small>Звание за карточки</small><b>{cardRank.name}</b></div><div className="rank-heading-actions"><span>Счёт: {cardPoints}</span><button type="button" className="rank-leaderboard-button" aria-label="Открыть таблицу лидеров" title="Таблица лидеров" onClick={() => setShowLeaderboard(true)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a4 4 0 0 0 4 4m7-6h3v2a4 4 0 0 1-4 4M12 13v5m-4 2h8m-6-2h4"/></svg></button></div></div>
                {cardRank.nextRank && <><div className="rank-progress-track"><span style={{ width: `${cardRankProgress}%` }}/></div><small className="rank-next-label">До звания «{cardRank.nextRank.name}» — {formatPoints(Math.max(0, cardRank.nextRank.minPoints - cardPoints))}</small></>}
                <small className="rank-rule">Верный ответ: +1 · ошибка: −2 · счёт не ниже 0</small>
              </div>
              <div className="home-decks">
                {decks.map((deck, index) => <button className="glass-row" key={deck.subject} disabled={cardBankLoaded && !deck.cards.length} onClick={() => openDeckOptions(index)}>
                  <span className="row-copy"><b>{deck.title}</b><small>{deckCountLabel(deck.cards.length, deck.count, cardBankLoaded)}</small></span>
                  <span className="row-action">{cardBankLoaded && !deck.cards.length ? "Завершено" : "Начать"}</span>
                </button>)}
              </div>
            </>
          ) : (
            <div className="quiz-panel quiz-focus-panel">
              <div className="quiz-focus-top">
                <button type="button" className="quiz-exit" onClick={requestReturnToDecks}><span aria-hidden="true">←</span> К наборам</button>
                <b className="quiz-score">Счёт: {cardPoints}</b>
              </div>
              <div className="quiz-status">
                <span>Вопрос {questionIndex + 1} из {shuffledCards.length}</span>
                <span>{subjectLabel(decks[activeDeck!].subject)}</span>
              </div>
              <div className="quiz-progress-block">
                <div className="quiz-progress-label"><span>Вопросов завершено</span><b>{completedQuestions} из {shuffledCards.length}</b></div>
                <div className="quiz-progress-track"><span style={{ width: `${shuffledCards.length ? (completedQuestions / shuffledCards.length) * 100 : 0}%` }}/></div>
                <small>За верный ответ +1 балл, за ошибку −2. Счёт не опускается ниже 0.</small>
              </div>
              {cardAnswerError && <p className="error-message" role="alert">{cardAnswerError}</p>}
              <div className="quiz-question-list">
                <article className="quiz-question-card" key={questionIndex}>
                  <div className="quiz-question-number">Задание {questionIndex + 1}</div>
                  <h2>{currentQuestion.prompt}</h2>
                  <div className="answer-list">
                    {currentQuestion.options.map((option, optionIndex) => <button
                      key={String(questionIndex) + "-" + String(optionIndex)}
                      disabled={submittedCurrentQuestion !== undefined || answerSubmitting}
                      className={submittedCurrentQuestion === undefined ? "answer-option" : optionIndex === submittedCurrentQuestion.correctOptionIndex ? "answer-option correct" : submittedCurrentQuestion.optionIndex === optionIndex ? "answer-option incorrect" : "answer-option"}
                      onClick={() => { void submitCardAnswer(currentQuestion, optionIndex, questionIndex); }}
                    >
                      <span className="answer-letter">{String.fromCharCode(65 + optionIndex)}</span>
                      <span>{option}</span>
                      {submittedCurrentQuestion !== undefined && optionIndex === submittedCurrentQuestion.correctOptionIndex && <small>Верный ответ</small>}
                    </button>)}
                  </div>
                  {submittedCurrentQuestion !== undefined && <div className={submittedCurrentQuestion.optionIndex === submittedCurrentQuestion.correctOptionIndex ? "answer-feedback correct-feedback" : "answer-feedback wrong-feedback"}>
                    <b>{submittedCurrentQuestion.alreadyAnswered ? "Этот вопрос уже решали · повтор без очков" : submittedCurrentQuestion.optionIndex === submittedCurrentQuestion.correctOptionIndex ? submittedCurrentQuestion.delta > 0 ? `Верно · +${formatPoints(submittedCurrentQuestion.delta)}` : "Верно · счёт не изменился" : wrongAnswerLabel(submittedCurrentQuestion.delta)}</b>
                    <p>{currentQuestion.explanation}</p>
                    <small className="score-after-answer">После ответа: {formatPoints(submittedCurrentQuestion.totalAfter)}</small>
                  </div>}
                </article>
              </div>
              {answeredCurrentQuestion ? (
                <button className="next-question-button" onClick={() => {
                  if (questionIndex + 1 >= shuffledCards.length) {
                    setQuizFinished(true);
                  } else {
                    setQuestionIndex((index) => index + 1);
                    setSelectedAnswers({});
                  }
                }}>
                  {questionIndex + 1 >= shuffledCards.length ? "Посмотреть результат" : "Далее"}
                  <span aria-hidden="true">→</span>
                </button>
              ) : <p className="quiz-batch-hint">Выбери вариант ответа. После этого появится кнопка «Далее».</p>}
              <button className="back-link" type="button" onClick={requestReturnToDecks}>К наборам</button>
            </div>
          )}
        </section>}

        {section === "activities" && <section className="content-section"><div className="section-title"><div><b>Идеи для 15 минут</b><small>{visibleIdeas.length ? "Выбирай и поддерживай идеи" : "Предложи короткую игру или занятие"}</small></div><button type="button" className="suggest-plus" aria-label="Предложить идею" title="Предложить идею" onClick={() => setShowForm(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></div>{visibleIdeas.length > 1 && <div className="idea-sort" role="group" aria-label="Сортировка идей"><span className="idea-sort-label">Сортировка</span><div className="idea-sort-tabs"><span className="idea-sort-indicator" aria-hidden="true" data-position={ideaSort}/><button type="button" aria-pressed={ideaSort === "popular"} className={ideaSort === "popular" ? "idea-sort-tab active" : "idea-sort-tab"} onClick={() => changeIdeaSort("popular")}>Популярные</button><button type="button" aria-pressed={ideaSort === "new"} className={ideaSort === "new" ? "idea-sort-tab active" : "idea-sort-tab"} onClick={() => changeIdeaSort("new")}>Новые</button></div></div>}{visibleIdeas.length ? <div className="idea-list" ref={ideaListRef}>{sortedVisibleIdeas.map(renderIdeaCard)}</div> : <EmptyState description="Добавь короткую игру или занятие."/>}</section>}

        {section === "profile" && <section className="content-section profile-section">
          <div className="profile-summary">
            <div className="profile-person"><span className="profile-avatar">{nickname ? nickname.trim()[0]?.toUpperCase() : "У"}</span><div><b>{nickname || "Пользователь"}</b><small>Личный профиль</small></div></div>
            <div className="profile-stats"><div><b>{myIdeas.length}</b><small>{pluralRu(myIdeas.length, "идея", "идеи", "идей")}</small></div><div><b>{reputation}</b><small>репутация</small></div></div>
            <p>Репутация — сумма голосов на твоих идеях.</p>
          </div>
          <div className="card-rank-card">
            <div className="card-rank-heading"><div><small>Звание за карточки</small><b>{cardRank.name}</b></div><div className="rank-heading-actions"><span>Счёт: {cardPoints}</span><button type="button" className="rank-leaderboard-button" aria-label="Открыть таблицу лидеров" title="Таблица лидеров" onClick={() => setShowLeaderboard(true)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a4 4 0 0 0 4 4m7-6h3v2a4 4 0 0 1-4 4M12 13v5m-4 2h8m-6-2h4"/></svg></button></div></div>
          </div>
          <div className="card-rank-card profile-rank-card">
            <div className="card-rank-heading"><div><small>Цель на сегодня</small><b>{Math.min(daily.answered, DAILY_GOAL)} из {DAILY_GOAL} вопросов</b></div><span>{daily.streak > 0 ? `Серия: ${dayCountLabel(daily.streak)}` : "Серия: 0 дней"}</span></div>
            <div className="rank-progress-track"><span style={{ width: `${Math.min(100, (daily.answered / DAILY_GOAL) * 100)}%` }}/></div>
            <small className="rank-next-label">{daily.answered >= DAILY_GOAL ? "Цель выполнена — отличная работа!" : `Осталось ${questionCountLabel(DAILY_GOAL - daily.answered)}`}</small>
          </div>
          <div className="section-title"><div><b>Мои идеи</b><small>Все идеи, которые ты отправил</small></div><button type="button" className="suggest-plus" aria-label="Предложить идею" title="Предложить идею" onClick={() => setShowForm(true)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></div>
          {myIdeas.length ? <div className="idea-list">{myIdeas.map((idea) => <article className="idea-row profile-idea-row" key={idea.id}><div className="row-copy"><small>{ideaCategoryLabel(idea.category)}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}<small className={idea.status === "На проверке" ? "idea-status pending" : "idea-status"}>{idea.status}</small></div><div className="profile-idea-actions"><span className="profile-votes">{idea.votes}<small>{pluralRu(idea.votes, "голос", "голоса", "голосов")}</small></span>{idea.status === "На проверке" && <button type="button" className="danger-button" onClick={() => requestConfirm({ kind: "delete-idea", ideaId: idea.id, label: idea.title })}>Удалить</button>}</div></article>)}</div> : <EmptyState description="Когда предложишь идею, она появится здесь вместе с поддержкой других." illustrate={false}/>}
        </section>}
      </div>

      <nav className="bottom-nav" aria-label="Разделы сайта" style={{ gridTemplateColumns: `repeat(${navigationItems.length}, minmax(0, 1fr))` }}>
        <span className="nav-active-indicator" aria-hidden="true" style={{ width: `calc(${100 / navigationItems.length}% - ${4 + 10 / navigationItems.length}px)`, transform: `translateX(${activeNavIndex * 100}%)`, marginLeft: `${activeNavIndex * 4}px` }}/>
        {navigationItems.map(([key, label]) => <button type="button" key={key} aria-current={section === key ? "page" : undefined} className={section === key ? "bottom-tab active" : "bottom-tab"} onClick={() => navigateFromBottomBar(key)}><Icon name={key}/><span>{label}</span></button>)}
      </nav>

      {showLeaderboard && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowLeaderboard(false); }}><section className="modal leaderboard-modal" aria-labelledby="leaderboard-title" aria-modal="true" role="dialog" data-modal="leaderboard">
        <button type="button" className="modal-close" onClick={() => setShowLeaderboard(false)}>Закрыть</button>
        <div className="leaderboard-modal-heading"><div><h2 id="leaderboard-title">Лидеры</h2><p>{leaderboardPeriod === "week" ? "Очки за последние 7 дней" : "Таблица очков за карточки"}</p></div><span className="leaderboard-trophy" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a4 4 0 0 0 4 4m7-6h3v2a4 4 0 0 1-4 4M12 13v5m-4 2h8m-6-2h4"/></svg></span></div>
        <div className="leaderboard-period-tabs" role="tablist" aria-label="Период рейтинга">
          <button type="button" role="tab" aria-selected={leaderboardPeriod === "all"} className={leaderboardPeriod === "all" ? "leaderboard-period-tab active" : "leaderboard-period-tab"} onClick={() => setLeaderboardPeriod("all")}>За всё время</button>
          <button type="button" role="tab" aria-selected={leaderboardPeriod === "week"} className={leaderboardPeriod === "week" ? "leaderboard-period-tab active" : "leaderboard-period-tab"} onClick={() => setLeaderboardPeriod("week")}>За 7 дней</button>
        </div>
        {activeLeaderboardLoading && !activeLeaderboard.length && <p className="leaderboard-empty" role="status">Загружаю результаты…</p>}
        {activeLeaderboardError && <p className="leaderboard-empty" role="alert">{activeLeaderboardError}</p>}
        {!activeLeaderboardError && !activeLeaderboardLoading && !activeLeaderboard.length && <p className="leaderboard-empty">{hasSupabaseConfig() ? cloudReady ? leaderboardPeriod === "week" ? "За последние 7 дней результатов пока нет. Реши вопрос, чтобы попасть в список." : "Пока нет результатов. Реши первый вопрос, чтобы попасть в список." : "Подключаем общее хранилище…" : "Общий рейтинг появится после подключения хранилища."}</p>}
        {activeLeaderboard.length > 0 && <ol className="leaderboard-list">{activeLeaderboard.map((entry) => {
          const rowClass = entry.is_current_user ? "leaderboard-row current" : "leaderboard-row";
          const rowKey = `${entry.rank_position}-${entry.display_name}-${entry.user_id ?? "none"}`;
          const rowContent = <><span className="leaderboard-position">{entry.rank_position}</span><b>{entry.display_name}</b><span className="leaderboard-points">{formatPoints(Math.max(0, entry.points))}</span></>;
          return <li className={rowClass} key={rowKey}>{entry.user_id ? <button type="button" className="leaderboard-entry" aria-label={`Открыть профиль: ${entry.display_name}`} onClick={() => { if (entry.user_id) void openMemberProfile(entry.user_id); }}>{rowContent}</button> : <div className="leaderboard-entry">{rowContent}</div>}</li>;
        })}</ol>}
        {activeLeaderboard.length > 0 && <p className="leaderboard-hint">Нажми на ученика, чтобы открыть его профиль.</p>}
      </section></div>}

      {profileMemberId && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setProfileMemberId(null); }}><section className="modal member-profile-modal" aria-labelledby="member-profile-title" aria-modal="true" role="dialog" data-modal="member-profile">
        <button type="button" className="modal-close" onClick={() => setProfileMemberId(null)}>Закрыть</button>
        {memberProfileLoading && <><h2 id="member-profile-title">Профиль ученика</h2><p className="leaderboard-empty" role="status">Загружаю профиль…</p></>}
        {!memberProfileLoading && memberProfileError && <><h2 id="member-profile-title">Профиль ученика</h2><p className="leaderboard-empty" role="alert">{memberProfileError}</p></>}
        {!memberProfileLoading && !memberProfileError && memberProfile && memberRank && <>
          <div className="member-profile-head">
            <span className="profile-avatar">{memberProfile.display_name.trim()[0]?.toUpperCase() || "У"}</span>
            <div><h2 id="member-profile-title">{memberProfile.display_name}</h2><small>{memberProfile.is_current_user ? "Это ты · твой профиль" : "Профиль ученика"}</small></div>
          </div>
          <div className="profile-stats member-profile-stats">
            <div><b>{memberProfile.card_points}</b><small>баллы за карточки</small></div>
            <div><b>{memberProfile.weekly_points}</b><small>за 7 дней</small></div>
            <div><b>{memberProfile.ideas_count}</b><small>{pluralRu(memberProfile.ideas_count, "идея", "идеи", "идей")}</small></div>
            <div><b>{memberProfile.reputation}</b><small>репутация</small></div>
          </div>
          <p className="member-profile-rank">Звание: <b>{memberRank.name}</b>{memberRank.nextRank ? ` · до «${memberRank.nextRank.name}» ${formatPoints(Math.max(0, memberRank.nextRank.minPoints - memberProfile.card_points))}` : " · максимальное звание"}</p>
          <div className="member-profile-ideas">
            <h3>Одобренные идеи</h3>
            {memberProfileIdeas.length ? <ul className="member-idea-list">{memberProfileIdeas.map((idea) => <li key={idea.id}><b>{idea.title}</b><small>{idea.votes} {pluralRu(idea.votes, "голос", "голоса", "голосов")}</small></li>)}</ul> : <p className="leaderboard-empty">Одобренных идей пока нет.</p>}
          </div>
        </>}
      </section></div>}

      {showForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !ideaSubmitting) setShowForm(false); }}><form className="modal" onSubmit={saveIdea} role="dialog" aria-modal="true" aria-labelledby="idea-form-title" data-modal="idea"><button type="button" className="modal-close" disabled={ideaSubmitting} onClick={() => setShowForm(false)}>Закрыть</button><h2 id="idea-form-title">Новая идея для 15 минут</h2><label>Название<input required maxLength={70} disabled={ideaSubmitting} data-autofocus value={ideaTitle} onChange={(event) => setIdeaTitle(event.target.value)} placeholder="Например, викторина по математике"/></label><label>Описание<textarea maxLength={500} disabled={ideaSubmitting} value={ideaDetails} onChange={(event) => setIdeaDetails(event.target.value)} placeholder="Коротко опиши идею"/></label><p className="modal-note">Идея появится после проверки администратором.</p><button className="primary-button" type="submit" disabled={ideaSubmitting}>{ideaSubmitting ? "Отправляю…" : "Отправить"}</button></form></div>}

      {pendingDeckIndex !== null && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeSessionModal(); }}><section className="modal session-modal" aria-labelledby="session-title" aria-modal="true" role="dialog" data-modal="session"><button type="button" className="modal-close" disabled={startingDeck} onClick={closeSessionModal}>Закрыть</button><h2 id="session-title">Сколько вопросов?</h2><p className="modal-note">Осталось {questionCountLabel(pendingDeckRemaining)}. Выбери короткую тренировку или все оставшиеся.</p><div className="session-length-options" role="group" aria-label="Количество вопросов">{pendingSessionOptions.map((option) => <button type="button" key={option.value} disabled={startingDeck} aria-pressed={sessionLength === option.value} className={sessionLength === option.value ? "session-length-option selected" : "session-length-option"} onClick={() => setSessionLength(option.value)}><b>{option.value}</b><small>{option.label}</small></button>)}</div>{sessionError && <p className="error-message session-error" role="alert">{sessionError}</p>}<button type="button" className="primary-button" disabled={startingDeck} onClick={() => { void beginSelectedDeck(); }}>{startingDeck ? "Обновляю вопросы…" : `Начать · ${questionCountLabel(Math.min(sessionLength, pendingDeckRemaining))}`}</button></section></div>}

      {showSettings && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSettings(false); }}><section className="modal settings-modal" aria-labelledby="settings-title" aria-modal="true" role="dialog" data-modal="settings">
        <div className="settings-head">
          <span className="settings-mark"><Icon name="settings"/></span>
          <div className="settings-head-copy"><h2 id="settings-title">Настройки</h2><p>Тема, эффекты и аккаунт</p></div>
          <button type="button" className="settings-close" aria-label="Закрыть настройки" title="Закрыть" onClick={() => setShowSettings(false)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        </div>
        <div className="settings-groups">
          <section className="sett-group" aria-labelledby="settings-theme-label">
            <h3 className="sett-label" id="settings-theme-label">Оформление</h3>
            <div className="sett-card">
              <div className="sett-copy"><b>Тема приложения</b><small>Светлая, тёмная или как в системе</small></div>
              <div className="theme-switch" role="group" aria-label="Тема приложения">
                <button type="button" aria-pressed={themePreference === "light"} className={themePreference === "light" ? "selected" : ""} onClick={() => setThemePreference("light")}>Светлая</button>
                <button type="button" aria-pressed={themePreference === "dark"} className={themePreference === "dark" ? "selected" : ""} onClick={() => setThemePreference("dark")}>Тёмная</button>
                <button type="button" aria-pressed={themePreference === "system"} className={themePreference === "system" ? "selected" : ""} onClick={() => setThemePreference("system")}>Система</button>
              </div>
            </div>
          </section>
          <section className="sett-group" aria-labelledby="settings-effects-label">
            <h3 className="sett-label" id="settings-effects-label">Эффекты</h3>
            <div className="sett-card sett-row">
              <span className="sett-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5c3.2 3.7 5.5 6.5 5.5 9.7a5.5 5.5 0 0 1-11 0c0-3.2 2.3-6 5.5-9.7Z"/><path d="M9.7 13.8a2.3 2.3 0 0 0 2.3 2.3"/></svg></span>
              <div className="sett-copy"><b>Жидкое стекло</b><small>Размытие фона, блики и отклик кнопок</small></div>
              <button type="button" role="switch" aria-checked={pressEffects} aria-label="Жидкое стекло" title={pressEffects ? "Выключить жидкое стекло" : "Включить жидкое стекло"} className={pressEffects ? "sett-switch on" : "sett-switch"} onClick={() => setPressEffects((value) => { const next = !value; pressEffectsRef.current = next; return next; })}><span aria-hidden="true"/></button>
            </div>
          </section>
          <section className="sett-group" aria-labelledby="settings-account-label">
            <h3 className="sett-label" id="settings-account-label">Аккаунт</h3>
            <div className="sett-card sett-card-list">
              {canModerate && <button type="button" className="sett-link" onClick={openAdminPanel}><span className="sett-icon" aria-hidden="true"><b>A</b></span><span className="sett-copy"><b>Админка</b><small>{isCloudSuperAdmin ? "Идеи, ученики и администраторы" : "Идеи и ученики"}</small></span><span className="sett-chevron" aria-hidden="true">›</span></button>}
              <button type="button" className="sett-link danger" onClick={requestLogout}><span className="sett-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"/><path d="M15 8l4 4-4 4M19 12H9"/></svg></span><span className="sett-copy"><b>Выйти из аккаунта</b><small>Понадобится логин и пароль</small></span><span className="sett-chevron" aria-hidden="true">›</span></button>
            </div>
          </section>
        </div>
      </section></div>}

      {showAdminPanel && canModerate && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAdminPanel(false); }}><section className="modal admin-panel" aria-labelledby="admin-panel-title" aria-modal="true" role="dialog" data-modal="admin">
        <button type="button" className="modal-close" onClick={() => setShowAdminPanel(false)}>Закрыть</button>
        <div className="admin-panel-heading"><div><span className="admin-eyebrow">МОДЕРАЦИЯ ПОРТАЛА</span><h2 id="admin-panel-title">Админка</h2></div><span className="admin-shield">A</span></div>
        <div className="admin-tabs" role="tablist" aria-label="Разделы админки" style={{ gridTemplateColumns: `repeat(${isCloudSuperAdmin ? 3 : 2}, minmax(0, 1fr))` }}>
          <button type="button" role="tab" aria-selected={adminTab === "ideas"} className={adminTab === "ideas" ? "admin-tab active" : "admin-tab"} onClick={() => openAdminTab("ideas")}>Идеи <span>{visibleIdeas.length}</span></button>
          <button type="button" role="tab" aria-selected={adminTab === "accounts"} className={adminTab === "accounts" ? "admin-tab active" : "admin-tab"} onClick={() => openAdminTab("accounts")}>Ученики <span>{members.length}</span></button>
          {isCloudSuperAdmin && <button type="button" role="tab" aria-selected={adminTab === "admins"} className={adminTab === "admins" ? "admin-tab active" : "admin-tab"} onClick={() => openAdminTab("admins")}>Админы <span>{admins.length}</span></button>}
        </div>
        {adminError && <p className="admin-error" role="alert">{adminError}</p>}
        {adminTab === "ideas" ? <div className="admin-list">
          {visibleIdeas.length ? visibleIdeas.map((idea) => <article className="admin-list-row" key={idea.id}>
            <div className="admin-row-copy"><small>{ideaCategoryLabel(idea.category)} · {idea.author} · {idea.status}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}</div>
            <button className="danger-button" type="button" onClick={() => requestIdeaDeletion(idea)}>Удалить</button>
          </article>) : <p className="admin-empty">Идей пока нет.</p>}
        </div> : adminTab === "accounts" ? <div className="admin-list">
          <p className="admin-explanation">Это аккаунты устройств в общем хранилище. Удаление уберёт их идеи и голоса; локальный вход с чужого устройства не удаляется. Выдать права администратора можно на вкладке «Админы».</p>
          {membersLoading ? <p className="admin-empty">Загружаю аккаунты…</p> : members.length ? members.map((member) => <article className="admin-list-row" key={member.user_id}>
            <div className="admin-member-mark">{member.display_name.slice(0, 1).toUpperCase()}</div>
            <div className="admin-row-copy"><b>{member.display_name}</b><small>{ideaCountLabel(member.post_count)} · {new Date(member.created_at).toLocaleDateString("ru-RU")}</small></div>
            <button className="danger-button" type="button" onClick={() => requestAccountDeletion(member)}>Удалить</button>
          </article>) : <p className="admin-empty">Пока нет аккаунтов.</p>}
        </div> : <div className="admin-list">
          <p className="admin-explanation">Ты — супер-администратор. Только супер-администратор может выдавать и снимать права администратора. Остальные администраторы модерируют идеи и учеников, но не управляют администраторами.</p>
          <h3 className="admin-subtitle">Сейчас администраторы</h3>
          {adminsLoading ? <p className="admin-empty">Загружаю администраторов…</p> : admins.length ? admins.map((admin) => <article className="admin-list-row" key={admin.user_id}>
            <div className="admin-member-mark">{admin.display_name.slice(0, 1).toUpperCase()}</div>
            <div className="admin-row-copy"><b>{admin.display_name}{admin.is_current_user ? " · это ты" : ""}</b><small>{admin.is_super_admin ? "Супер-администратор" : "Администратор"} · {new Date(admin.created_at).toLocaleDateString("ru-RU")}</small></div>
            {!admin.is_super_admin && <button className="danger-button" type="button" disabled={adminActionId !== null} onClick={() => { void changeClassAdmin(admin.user_id, false); }}>{adminActionId === admin.user_id ? "Снимаю…" : "Снять права"}</button>}
          </article>) : <p className="admin-empty">Администраторов пока нет.</p>}
          <h3 className="admin-subtitle">Ученики</h3>
          {membersLoading ? <p className="admin-empty">Загружаю учеников…</p> : members.length ? members.map((member) => <article className="admin-list-row" key={member.user_id}>
            <div className="admin-member-mark">{member.display_name.slice(0, 1).toUpperCase()}</div>
            <div className="admin-row-copy"><b>{member.display_name}</b><small>{ideaCountLabel(member.post_count)} · {new Date(member.created_at).toLocaleDateString("ru-RU")}</small></div>
            <button className="admin-grant-button" type="button" disabled={adminActionId !== null} onClick={() => { void changeClassAdmin(member.user_id, true); }}>{adminActionId === member.user_id ? "Назначаю…" : "Сделать админом"}</button>
          </article>) : <p className="admin-empty">Других учеников пока нет.</p>}
        </div>}
      </section></div>}

      {pendingAdminDelete && <div className="modal-backdrop confirm-layer" onMouseDown={(event) => { if (event.target === event.currentTarget && !adminActionLoading) setPendingAdminDelete(null); }}><section className="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="delete-confirm-title" data-modal="confirm">
        <span className="delete-mark">!</span>
        <h2 id="delete-confirm-title">{pendingAdminDelete.kind === "account" ? "Удалить аккаунт?" : "Удалить идею?"}</h2>
        <p><b>{pendingAdminDelete.label}</b></p>
        <p>{pendingAdminDelete.kind === "account" ? "Вместе с аккаунтом удалятся его идеи и голоса. Это действие нельзя отменить." : "Идея и голоса под ней будут удалены без возможности восстановления."}</p>
        {adminError && <p className="admin-error" role="alert">{adminError}</p>}
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel-button" disabled={adminActionLoading} onClick={() => setPendingAdminDelete(null)}>Отмена</button>
          <button className="danger-confirm-button" type="button" disabled={adminActionLoading} onClick={() => { void confirmAdminDeletion(); }}>{adminActionLoading ? "Удаляю…" : "Удалить"}</button>
        </div>
      </section></div>}

      {confirmAction && <div className="modal-backdrop confirm-layer" onMouseDown={(event) => { if (event.target === event.currentTarget && !confirmLoading) { setConfirmAction(null); setConfirmError(""); } }}><section className="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="user-confirm-title" data-modal="user-confirm">
        {confirmAction.kind === "delete-idea" || confirmAction.kind === "delete-comment" ? <span className="delete-mark">!</span> : null}
        <h2 id="user-confirm-title">{confirmAction.kind === "quiz" ? "Выйти из тренировки?" : confirmAction.kind === "logout" ? "Выйти из аккаунта?" : confirmAction.kind === "delete-comment" ? "Удалить комментарий?" : "Удалить идею?"}</h2>
        {confirmAction.kind === "delete-idea" || confirmAction.kind === "delete-comment" ? <p><b>{confirmAction.label}</b></p> : null}
        <p>{confirmAction.kind === "quiz" ? "Текущая тренировка закроется, а её результаты не будут показаны. Уже начисленные баллы останутся." : confirmAction.kind === "logout" ? "На этом устройстве придётся снова войти по логину и паролю." : confirmAction.kind === "delete-comment" ? "Комментарий удалится без возможности восстановления." : "Идея удалится без возможности восстановления."}</p>
        {confirmError && <p className="admin-error" role="alert">{confirmError}</p>}
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel-button" disabled={confirmLoading} onClick={() => { setConfirmAction(null); setConfirmError(""); }}>{confirmAction.kind === "quiz" ? "Остаться" : "Отмена"}</button>
          <button className={confirmAction.kind === "delete-idea" || confirmAction.kind === "delete-comment" ? "danger-confirm-button" : "primary-button"} type="button" disabled={confirmLoading} onClick={() => { void confirmUserAction(); }}>{confirmLoading ? (confirmAction.kind === "quiz" ? "Закрываю…" : confirmAction.kind === "logout" ? "Выхожу…" : "Удаляю…") : confirmAction.kind === "quiz" ? "К наборам" : confirmAction.kind === "logout" ? "Выйти" : "Удалить"}</button>
        </div>
      </section></div>}

      {recoveryModal}
    </main>
    {updateOverlay}
    </>
  );
}
