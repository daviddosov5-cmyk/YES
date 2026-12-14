"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { getSupabaseClient, hasSupabaseConfig } from "@/lib/supabase";

type Section = "home" | "cards" | "activities" | "ideas";
type Idea = { id: string; title: string; details: string; category: string; votes: number; status: string; author: string };
type StoredIdea = Omit<Idea, "id"> & { id?: string };
type CloudIdea = { id: string; title: string; details: string; category: string; votes: number; status: "pending" | "approved"; author_name: string };
type Flashcard = { prompt: string; options: string[]; answer: number; explanation: string };
type IconName = "home" | "cards" | "activities" | "ideas" | "settings";
type AuthMode = "login" | "register" | "recover";
type LocalAccount = { login: string; passwordSalt: string; passwordHash: string; recoverySalt: string; recoveryHash: string };

const publicBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const publicAsset = (path: string) => `${publicBasePath}${path}`;

function randomHex(byteCount: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(byteCount)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function randomRecoveryCode() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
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

function fromCloudIdea(idea: CloudIdea): Idea {
  return { id: idea.id, title: idea.title, details: idea.details, category: idea.category, votes: idea.votes, status: idea.status === "approved" ? "Одобрено" : "На проверке", author: idea.author_name };
}

const decks: { subject: string; title: string; cards: Flashcard[] }[] = [
  { subject: "Математика", title: "Часть 1 · дроби и отношения", cards: [
    { prompt: "Какое число делится на 9?", options: ["124", "153", "172"], answer: 1, explanation: "Сумма цифр 153 равна 9, поэтому число делится на 9." },
    { prompt: "Сократи отношение 18 : 24.", options: ["2 : 3", "3 : 4", "4 : 5"], answer: 1, explanation: "Оба числа делим на 6: 18 : 24 = 3 : 4." },
    { prompt: "Сколько будет 25% от 80?", options: ["20", "25", "40"], answer: 0, explanation: "25% — это четверть числа. 80 ÷ 4 = 20." },
    { prompt: "Сколько составляет 15% от 200?", options: ["15", "30", "45"], answer: 1, explanation: "200 × 0,15 = 30." },
    { prompt: "Раздели 40 в отношении 3 : 5.", options: ["15 и 25", "12 и 28", "20 и 20"], answer: 0, explanation: "Всего 3 + 5 = 8 частей. Одна часть — 40 ÷ 8 = 5, значит части равны 15 и 25." },
    { prompt: "Найди x: 4 : 6 = x : 18.", options: ["10", "12", "14"], answer: 1, explanation: "6 увеличили в 3 раза, значит 4 тоже умножаем на 3: x = 12." },
    { prompt: "3 кг конфет стоят 2400 тг. Сколько стоят 5 кг по той же цене?", options: ["3600 тг", "4000 тг", "4800 тг"], answer: 1, explanation: "Цена за килограмм — 2400 ÷ 3 = 800 тг. Тогда 5 кг стоят 4000 тг." },
    { prompt: "6 рабочих выполняют работу за 8 дней. За сколько дней справятся 12 рабочих с той же скоростью?", options: ["4 дня", "8 дней", "16 дней"], answer: 0, explanation: "Рабочих стало вдвое больше, поэтому времени понадобится вдвое меньше: 8 ÷ 2 = 4 дня." },
    { prompt: "На карте масштаб 1 : 100 000. Чему соответствуют 3 см на карте?", options: ["300 м", "3 км", "30 км"], answer: 1, explanation: "1 см соответствует 100 000 см, то есть 1 км. Поэтому 3 см — это 3 км." },
    { prompt: "Как найти длину окружности через радиус r?", options: ["C = 2πr", "C = πr²", "C = r + 2"], answer: 0, explanation: "Длина окружности равна удвоенному радиусу, умноженному на π: C = 2πr." },
    { prompt: "Какое число противоположно числу −12?", options: ["−12", "0", "12"], answer: 2, explanation: "Противоположные числа отличаются только знаком: числу −12 противоположно 12." },
    { prompt: "Чему равен модуль числа −9?", options: ["−9", "0", "9"], answer: 2, explanation: "Модуль — расстояние до нуля на координатной прямой, поэтому |−9| = 9." },
    { prompt: "Какое число больше?", options: ["−7", "−3", "Они равны"], answer: 1, explanation: "На координатной прямой −3 находится правее −7, значит −3 больше." },
    { prompt: "Вычисли: −5 + (−2).", options: ["−7", "−3", "7"], answer: 0, explanation: "При сложении двух отрицательных чисел складываем модули и ставим минус: 5 + 2 = 7." },
    { prompt: "Вычисли: −8 + 3.", options: ["−11", "−5", "5"], answer: 1, explanation: "Вычитаем меньший модуль из большего: 8 − 3 = 5. Ставим знак числа с большим модулем: −5." },
    { prompt: "Упрости выражение: 7a − 3a + 2.", options: ["4a + 2", "10a + 2", "4a − 2"], answer: 0, explanation: "Собираем подобные слагаемые: 7a − 3a = 4a. Получаем 4a + 2." },
  ] },
  { subject: "Русский язык", title: "Часть 1 · слова и пунктуация", cards: [
    { prompt: "Что называют сложным существительным?", options: ["Существительное с двумя или более корнями", "Существительное только с приставкой", "Любое длинное существительное"], answer: 0, explanation: "В учебнике сложные существительные определяются как слова с двумя или более корнями." },
    { prompt: "Какая соединительная гласная обычно пишется после твёрдого согласного в сложном слове?", options: ["О", "Е", "И"], answer: 0, explanation: "Например: пароход, самолёт. После твёрдого согласного пишется соединительная о." },
    { prompt: "Как правильно написать слово от «пеший» и «ходить»?", options: ["Пешоход", "Пешеход", "Пешиход"], answer: 1, explanation: "В слове «пешеход» после мягкого согласного используется соединительная е." },
    { prompt: "Как образовано слово «кафе-мороженое»?", options: ["Соединены два самостоятельных слова", "К слову добавили приставку", "Сложили два глагола"], answer: 0, explanation: "В учебнике это пример сложного существительного, образованного соединением слов «кафе» и «мороженое»." },
    { prompt: "Как образовано слово «медсестра»?", options: ["Начальная часть слова + целое слово", "Два слова соединили гласной о", "Сложили два прилагательных"], answer: 0, explanation: "«Медсестра» образовано из начальной части слова «медицинская» и целого слова «сестра»." },
    { prompt: "Какое предложение оформлено правильно?", options: ["Кстати, музей открыт сегодня.", "Кстати музей, открыт сегодня.", "Кстати музей открыт, сегодня."], answer: 0, explanation: "Вводное слово «кстати» отделяется запятой." },
    { prompt: "Что обычно выражают вводные слова?", options: ["Отношение говорящего к сообщению", "Только место действия", "Только признак предмета"], answer: 0, explanation: "Вводные слова помогают показать отношение говорящего или источник сообщения." },
    { prompt: "Какое вводное слово показывает неуверенность?", options: ["Конечно", "Кажется", "Во-первых"], answer: 1, explanation: "«Кажется» показывает, что говорящий не полностью уверен в сообщении." },
    { prompt: "Как правильно расставить запятые?", options: ["По-моему, поезд уже приехал.", "По-моему поезд, уже приехал.", "По-моему поезд уже, приехал."], answer: 0, explanation: "Вводное сочетание «по-моему» отделяется запятой." },
    { prompt: "Какое сочетание указывает, откуда получена информация?", options: ["По слухам", "Очень быстро", "Высокое здание"], answer: 0, explanation: "Сочетание «по слухам» указывает на источник сообщения и может быть вводным." },
    { prompt: "Символом какого города назван Байтерек в учебнике?", options: ["Астаны", "Алматы", "Тараза"], answer: 0, explanation: "В тексте учебника сказано: «Байтерек — символ Астаны»." },
    { prompt: "В каком городе находится Хан Шатыр по тексту учебника?", options: ["В Астане", "В Семее", "В Костанае"], answer: 0, explanation: "В учебнике Хан Шатыр описан как сооружение в Астане." },
  ] },
  { subject: "Английский язык", title: "Laser A1+ · Grade 6", cards: [
    { prompt: "Выбери правильный вариант: Mira and Dana ___ friends.", options: ["am", "is", "are"], answer: 2, explanation: "С двумя людьми используем форму глагола be — are." },
    { prompt: "Выбери правильный вариант: He ___ a sister.", options: ["have got", "has got", "is got"], answer: 1, explanation: "С he используется форма has got." },
    { prompt: "Заполни пропуск: This is ___ brother.", options: ["my", "me", "mine"], answer: 0, explanation: "Перед существительным нужен притяжательный определитель my: my brother." },
    { prompt: "Look! They ___ football now.", options: ["play", "are playing", "played"], answer: 1, explanation: "Действие происходит сейчас, поэтому используем Present Continuous: are playing." },
    { prompt: "My brother ___ breakfast at seven every day.", options: ["have", "has", "having"], answer: 1, explanation: "Для привычек используется Present Simple. С he/she/it к глаголу обычно добавляется -s." },
    { prompt: "Have you ever ___ to a museum?", options: ["been", "be", "went"], answer: 0, explanation: "В Present Perfect после have используем третью форму глагола: been." },
    { prompt: "She speaks very ___.", options: ["slow", "slowly", "slower"], answer: 1, explanation: "Наречие slowly описывает, как она говорит." },
    { prompt: "We ___ visit the museum tomorrow. Мы уже составили план.", options: ["are going to", "went to", "are"], answer: 0, explanation: "Для заранее составленного плана используем be going to." },
    { prompt: "I think it ___ rain tomorrow.", options: ["will", "was", "has"], answer: 0, explanation: "Will используется для предположения о будущем." },
    { prompt: "They ___ to Almaty last summer.", options: ["go", "went", "going"], answer: 1, explanation: "Last summer указывает на Past Simple. Неправильная форма go — went." },
    { prompt: "A train is ___ than a bicycle.", options: ["fast", "faster", "fastest"], answer: 1, explanation: "Для сравнения двух предметов используем сравнительную степень faster." },
    { prompt: "This is the ___ building in the city.", options: ["tall", "taller", "tallest"], answer: 2, explanation: "Перед превосходной степенью обычно стоит the: the tallest." },
    { prompt: "You ___ drink some water when you are thirsty.", options: ["should", "shouldn't", "couldn't"], answer: 0, explanation: "Should используют, когда дают совет." },
    { prompt: "How ___ water do you need?", options: ["many", "much", "a few"], answer: 1, explanation: "Water — неисчисляемое существительное. С ним задаём вопрос how much." },
    { prompt: "There aren't ___ apples in the bag.", options: ["some", "any", "much"], answer: 1, explanation: "В отрицательном предложении с исчисляемым существительным во множественном числе используем any." },
    { prompt: "The old bridge ___ in 1990.", options: ["built", "was built", "is building"], answer: 1, explanation: "В пассивном залоге Past Simple используем was/were + третью форму: was built." },
  ] },
];

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
    cards: <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
    activities: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    ideas: <><path d="M12 3v18M3 12h18"/><path d="m5.6 5.6 12.8 12.8M18.4 5.6 5.6 18.4"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/><path d="M12 1.5v2M12 20.5v2M1.5 12h2M20.5 12h2M4.57 4.57l1.42 1.42M18.01 18.01l1.42 1.42M4.57 19.43l1.42-1.42M18.01 5.99l1.42-1.42"/></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="tab-icon" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function EmptyState({ description, onSuggest, illustrate = true }: { description: string; onSuggest: () => void; illustrate?: boolean }) {
  return <div className="empty-state"><p>Пока ничего нет</p><small>{description}</small><button onClick={onSuggest}>Предложить идею</button>{illustrate && <Image className="empty-illustration" src={publicAsset("/empty-state.svg")} width={224} height={168} alt="" unoptimized/>}</div>;
}

export default function Home() {
  const [section, setSection] = useState<Section>("home");
  const [nickname, setNickname] = useState("");
  const [showProfile, setShowProfile] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaDetails, setIdeaDetails] = useState("");
  const [ideaCategory, setIdeaCategory] = useState("15 минутка");
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [voted, setVoted] = useState<string[]>([]);
  const [activeDeck, setActiveDeck] = useState<number | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);
  const [profileError, setProfileError] = useState("");
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const localIdeasRef = useRef<Idea[]>([]);
  const [theme, setTheme] = useState<"light" | "dark">("light");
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

  useEffect(() => {
    const storedNick = localStorage.getItem("class6b-nickname");
    const storedIdeas = localStorage.getItem("class6b-ideas-v2");
    const storedVotes = localStorage.getItem("class6b-votes-v2");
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
    if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
  }, []);

  useEffect(() => { if (authReady) localStorage.setItem("class6b-nickname", nickname); }, [authReady, nickname]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-ideas-v2", JSON.stringify(ideas)); }, [authReady, ideas]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-votes-v2", JSON.stringify(voted)); }, [authReady, voted]);
  useEffect(() => {
    if (!authReady) return;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("class6b-theme", theme);
  }, [authReady, theme]);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !client) return;

    let cancelled = false;
    let channel: ReturnType<typeof client.channel> | null = null;
    const showCloudError = () => {
      if (!cancelled) {
        setCloudReady(false);
        setCloudError("Не удалось подключить общее хранилище. Проверь настройки Supabase и интернет.");
      }
    };
    const refreshIdeas = async () => {
      const { data, error } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes")
        .order("created_at", { ascending: false });
      if (error) { showCloudError(); return; }
      if (!cancelled) setIdeas(((data ?? []) as CloudIdea[]).map(fromCloudIdea));
    };
    const connectCloud = async () => {
      setCloudError("");
      setCloudReady(false);
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) { showCloudError(); return; }

      let user = sessionData.session?.user ?? null;
      if (!user) {
        const { data, error } = await client.auth.signInAnonymously();
        if (error) { showCloudError(); return; }
        user = data.user;
      }
      if (!user || cancelled) { if (!cancelled) showCloudError(); return; }

      let { data: remoteRows, error: ideasError } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes")
        .order("created_at", { ascending: false });
      if (ideasError) { showCloudError(); return; }

      const remoteIds = new Set(((remoteRows ?? []) as CloudIdea[]).map((idea) => idea.id));
      const oldLocalIdeas = localIdeasRef.current.filter((idea) => !remoteIds.has(idea.id));
      if (oldLocalIdeas.length) {
        const { error } = await client.from("class_ideas").upsert(
          oldLocalIdeas.map((idea) => ({
            id: idea.id,
            title: idea.title,
            details: idea.details,
            category: idea.category,
            author_name: idea.author || nickname || "Ученик",
            author_id: user.id,
            status: "pending",
            votes: 0,
          })),
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) { showCloudError(); return; }
        const refreshed = await client.from("class_ideas")
          .select("id,title,details,category,author_name,status,votes")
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
      if (cancelled) return;

      setIdeas(((remoteRows ?? []) as CloudIdea[]).map(fromCloudIdea));
      setVoted((voteRows ?? []).map((vote) => vote.idea_id as string));
      setIsCloudAdmin(Boolean(adminResult));
      setCloudReady(true);
      channel = client.channel("class-ideas-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "class_ideas" }, () => { void refreshIdeas(); })
        .subscribe();
    };

    void connectCloud();
    return () => {
      cancelled = true;
      if (channel) void client.removeChannel(channel);
    };
  }, [authReady, isAuthenticated]);

  const pageTitle: Record<Section, string> = {
    home: "Класс 6 «Б»",
    cards: "Карточки",
    activities: "15 минут",
    ideas: "Идеи класса",
  };

  async function saveIdea(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ideaTitle.trim()) return;
    const idea: Idea = { id: randomUuid(), title: ideaTitle.trim(), details: ideaDetails.trim(), category: ideaCategory, votes: 0, status: "На проверке", author: nickname || "Ученик" };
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
      }).select("id,title,details,category,author_name,status,votes").single();
      if (error || !data) { setCloudError("Не удалось сохранить идею в общее хранилище. Попробуй ещё раз."); return; }
      setIdeas((current) => [fromCloudIdea(data as CloudIdea), ...current.filter((item) => item.id !== idea.id)]);
    } else {
      setIdeas((current) => [idea, ...current]);
    }
    setCloudError("");
    setIdeaTitle("");
    setIdeaDetails("");
    setIdeaCategory("15 минутка");
    setShowForm(false);
    setSection("ideas");
  }

  async function toggleVote(ideaId: string) {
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
  }

  async function moderateIdea(ideaId: string) {
    const client = getSupabaseClient();
    if (client) {
      if (!isCloudAdmin) { setCloudError("Для модерации этому устройству нужно назначить права администратора в Supabase."); return; }
      const { error } = await client.from("class_ideas").update({ status: "approved" }).eq("id", ideaId);
      if (error) { setCloudError("Не удалось одобрить идею. Проверь права администратора."); return; }
    }
    setIdeas((current) => current.map((idea) => idea.id === ideaId ? { ...idea, status: "Одобрено" } : idea));
    setCloudError("");
  }

  async function removeIdea(ideaId: string) {
    const client = getSupabaseClient();
    if (client) {
      if (!isCloudAdmin) { setCloudError("Для модерации этому устройству нужно назначить права администратора в Supabase."); return; }
      const { error } = await client.from("class_ideas").delete().eq("id", ideaId);
      if (error) { setCloudError("Не удалось убрать идею. Проверь права администратора."); return; }
    }
    setIdeas((current) => current.filter((idea) => idea.id !== ideaId));
    setCloudError("");
  }

  async function submitAuth(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthError("");
    setAuthNotice("");
    const cleanLogin = authLogin.trim();
    const normalizedLogin = cleanLogin.toLowerCase();

    try {
      if (authMode === "register") {
        if (account) { setAuthError("Профиль уже существует. Войди в него."); return; }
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
        localStorage.setItem("class6b-account-v1", JSON.stringify(newAccount));
        localStorage.setItem("class6b-session-v1", newAccount.login);
        localStorage.setItem("class6b-nickname", cleanLogin);
        setAccount(newAccount);
        setNickname(cleanLogin);
        setIsAuthenticated(true);
        setAuthPassword("");
        setRecoveryCodeToShow(recoveryCode);
        return;
      }

      if (authMode === "recover") {
        if (!account || normalizedLogin !== account.login) { setAuthError("Профиль с таким логином не найден."); return; }
        if (newPassword.length < 6) { setAuthError("Новый пароль должен содержать минимум 6 символов."); return; }
        const candidate = await hashSecret(recoveryInput.trim(), account.recoverySalt);
        if (candidate !== account.recoveryHash) { setAuthError("Код восстановления не подошёл."); return; }
        const passwordSalt = randomHex(16);
        const updatedAccount = { ...account, passwordSalt, passwordHash: await hashSecret(newPassword, passwordSalt) };
        localStorage.setItem("class6b-account-v1", JSON.stringify(updatedAccount));
        localStorage.removeItem("class6b-session-v1");
        setAccount(updatedAccount);
        setAuthMode("login");
        setAuthPassword("");
        setRecoveryInput("");
        setNewPassword("");
        setAuthNotice("Пароль обновлён. Теперь войди в профиль.");
        return;
      }

      if (!account || normalizedLogin !== account.login) { setAuthError("Неверный логин или пароль."); return; }
      const candidate = await hashSecret(authPassword, account.passwordSalt);
      if (candidate !== account.passwordHash) { setAuthError("Неверный логин или пароль."); return; }
      localStorage.setItem("class6b-session-v1", account.login);
      if (nickname === "Admin" || !nickname) { setNickname(account.login); localStorage.setItem("class6b-nickname", account.login); }
      setIsAuthenticated(true);
      setAuthPassword("");
    } catch {
      setAuthError("Не получилось проверить пароль. Попробуй ещё раз.");
    }
  }

  function logout() {
    localStorage.removeItem("class6b-session-v1");
    setAuthMode("login");
    setAuthLogin(account?.login ?? "");
    setAuthPassword("");
    setShowProfile(false);
    setIsAuthenticated(false);
  }

  function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanNick = nickname.trim();
    if (cleanNick.length < 2) { setProfileError("Ник должен быть не короче двух символов."); return; }
    setNickname(cleanNick);
    setProfileError("");
    setShowProfile(false);
  }

  const currentQuestion = activeDeck === null ? null : decks[activeDeck].cards[questionIndex];
  const canModerate = isCloudAdmin;

  if (!authReady) return <main className="mobile-app auth-loading" aria-label="Загрузка"/>;

  if (!isAuthenticated) return (
    <main className="mobile-app auth-page">
      <header className="auth-brand">
        <span className="auth-brand-mark">6Б</span>
        <span className="auth-brand-copy"><b>Класс 6 «Б»</b><small>Астана</small></span>
      </header>
      <section className="auth-main">
        <div className="auth-art">
          <div className="auth-art-glow auth-art-glow-one"/>
          <div className="auth-art-glow auth-art-glow-two"/>
          <Image className="auth-student" src={publicAsset("/student-reading.svg")} width={300} height={225} alt="Ученик читает книгу" unoptimized/>
        </div>
        <div className="auth-heading">
          <span>ПРОСТРАНСТВО КЛАССА</span>
          <h1>{authMode === "register" ? "Регистрация" : authMode === "recover" ? "Новый пароль" : "Вход"}</h1>
          <p>{authMode === "recover" ? "Введи логин и код восстановления." : "Карточки, идеи и дела 6 «Б»."}</p>
        </div>
        <form className="auth-form" onSubmit={submitAuth}>
          {authMode !== "recover" ? <div className="auth-tabs" role="tablist" aria-label="Вход или регистрация">
            <button type="button" role="tab" aria-selected={authMode === "login"} className={authMode === "login" ? "auth-tab active" : "auth-tab"} onClick={() => { setAuthMode("login"); setAuthLogin(account?.login ?? ""); setAuthPassword(""); setAuthError(""); setAuthNotice(""); }}>Вход</button>
            {!account && <button type="button" role="tab" aria-selected={authMode === "register"} className={authMode === "register" ? "auth-tab active" : "auth-tab"} onClick={() => { setAuthMode("register"); setAuthLogin(""); setAuthPassword(""); setAuthError(""); setAuthNotice(""); }}>Регистрация</button>}
          </div> : null}
          {authMode === "recover" ? <>
            <label>Логин<input required autoComplete="username" value={authLogin} onChange={(event) => setAuthLogin(event.target.value)} placeholder="Твой логин"/></label>
            <label>Код восстановления<input required inputMode="numeric" maxLength={6} value={recoveryInput} onChange={(event) => setRecoveryInput(event.target.value.replace(/\D/g, ""))} placeholder="6 цифр"/></label>
            <label>Новый пароль<input required type="password" autoComplete="new-password" minLength={6} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="От 6 символов"/></label>
          </> : <>
            <label>Логин<input required autoComplete="username" minLength={3} maxLength={32} value={authLogin} onChange={(event) => setAuthLogin(event.target.value)} placeholder="Например, Арман"/></label>
            <label>Пароль<input required type="password" autoComplete={authMode === "register" ? "new-password" : "current-password"} minLength={authMode === "register" ? 6 : undefined} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={authMode === "register" ? "Минимум 6 символов" : "Твой пароль"}/></label>
          </>}
          {authMode === "login" && <button type="button" className="auth-link" onClick={() => { setAuthMode("recover"); setAuthError(""); setAuthNotice(""); }}>Забыли пароль?</button>}
          {authMode === "recover" && <button type="button" className="auth-link" onClick={() => { setAuthMode("login"); setAuthError(""); setAuthNotice(""); }}>Назад ко входу</button>}
          {authError && <p className="auth-error" role="alert">{authError}</p>}
          {authNotice && <p className="auth-notice" role="status">{authNotice}</p>}
          <button className="auth-submit" type="submit">{authMode === "register" ? "Создать аккаунт" : authMode === "recover" ? "Сохранить пароль" : "Войти"}</button>
        </form>
      </section>
    </main>
  );

  return (
    <main className="mobile-app">
      <header className="profile-bar">
        <button className="identity-button" onClick={() => setShowProfile(true)}>
          <span className="identity-mark">{nickname ? nickname[0].toUpperCase() : "6Б"}</span>
          <span className="identity-copy"><b>{nickname || "Ученик"}</b><small>6 «Б» · Астана</small></span>
        </button>
        <button className="top-settings" onClick={() => setShowSettings(true)} aria-label="Настройки" title="Настройки"><Icon name="settings"/></button>
      </header>

      <section className="accent-heading">
        <div className="heading-overline">КЛАССНЫЙ ПОРТАЛ</div>
        <h1>{pageTitle[section]}</h1>
        <p>{section === "home" ? "Карточки и идеи для нашего класса" : section === "cards" ? "Выбери тему и проверь себя" : section === "activities" ? "Игры без телефона и подготовки" : "Предложения от ребят"}</p>
      </section>

      <div className="screen-content" key={section}>
        {cloudError && <p className="error-message" role="alert">{cloudError}</p>}
        {hasSupabaseConfig() && !cloudReady && !cloudError && <p className="modal-note" role="status">Подключаем общее хранилище…</p>}
        {section === "home" && <>
          <section className="content-section">
            <div className="section-title"><div><b>Повторение</b><small>Выбери набор вопросов</small></div><button onClick={() => setSection("cards")}>Все</button></div>
            <div className="home-decks">{decks.map((deck, index) => <button className="glass-row" key={deck.title} onClick={() => { setSection("cards"); setActiveDeck(index); setQuestionIndex(0); setSelectedAnswer(null); }}><span className="row-copy"><b>{deck.title}</b><small>{deck.subject} · {deck.cards.length} вопроса</small></span><span className="row-action">Открыть</span></button>)}</div>
          </section>
          <section className="content-section">
            <div className="section-title"><div><b>Предложения класса</b><small>{ideas.length ? `${ideas.length} предложений` : "Пока пусто"}</small></div><button onClick={() => setSection("ideas")}>Открыть</button></div>
            {ideas.length ? <div className="glass-row"><span className="row-copy"><b>{ideas[0].title}</b><small>{ideas[0].category} · {ideas[0].status}</small></span></div> : <EmptyState description="Добавь первую идею для класса." onSuggest={() => setShowForm(true)} illustrate={false}/>}
          </section>
        </>}

        {section === "cards" && <section className="content-section">
          {!currentQuestion ? <div className="home-decks">{decks.map((deck, index) => <button className="glass-row" key={deck.title} onClick={() => { setActiveDeck(index); setQuestionIndex(0); setSelectedAnswer(null); }}><span className="row-copy"><b>{deck.title}</b><small>{deck.subject} · {deck.cards.length} вопроса</small></span><span className="row-action">Начать</span></button>)}</div> : <div className="quiz-panel"><div className="quiz-status">Вопрос {questionIndex + 1} из {decks[activeDeck!].cards.length}<span>{decks[activeDeck!].subject}</span></div><h2>{currentQuestion.prompt}</h2><div className="answer-list">{currentQuestion.options.map((option, index) => <button key={option} disabled={selectedAnswer !== null} className={selectedAnswer === null ? "answer-option" : index === currentQuestion.answer ? "answer-option correct" : selectedAnswer === index ? "answer-option incorrect" : "answer-option"} onClick={() => setSelectedAnswer(index)}><span className="answer-letter">{String.fromCharCode(65 + index)}</span><span>{option}</span>{selectedAnswer !== null && index === currentQuestion.answer && <small>Верный ответ</small>}</button>)}</div>{selectedAnswer !== null && <div className={selectedAnswer === currentQuestion.answer ? "answer-feedback correct-feedback" : "answer-feedback wrong-feedback"}><b>{selectedAnswer === currentQuestion.answer ? "Верно" : "Попробуй запомнить"}</b><p>{currentQuestion.explanation}</p><button onClick={() => { setQuestionIndex((questionIndex + 1) % decks[activeDeck!].cards.length); setSelectedAnswer(null); }}>Следующий вопрос</button></div>}<button className="back-link" onClick={() => { setActiveDeck(null); setSelectedAnswer(null); }}>К наборам</button></div>}
        </section>}

        {section === "activities" && <section className="content-section"><EmptyState description="Здесь пока нет идей на 15 минут." onSuggest={() => { setIdeaCategory("15 минутка"); setShowForm(true); }}/></section>}

        {section === "ideas" && <section className="content-section"><div className="section-title"><div><b>Идеи 6 «Б»</b><small>Голосуйте за то, что добавить</small></div><button onClick={() => setShowForm(true)}>Предложить идею</button></div>{ideas.length ? <div className="idea-list">{ideas.map((idea) => <article className="idea-row" key={idea.id}><div className="row-copy"><small>{idea.category} · {idea.author}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}<small className="idea-status">{idea.status}</small></div>{canModerate && idea.status === "На проверке" ? <div className="moderation-actions"><button onClick={() => { void moderateIdea(idea.id); }}>Одобрить</button><button onClick={() => { void removeIdea(idea.id); }}>Убрать</button></div> : <button className={voted.includes(idea.id) ? "vote-button voted" : "vote-button"} onClick={() => { void toggleVote(idea.id); }}>{voted.includes(idea.id) ? "Поддержано" : "Поддержать"} · {idea.votes}</button>}</article>)}</div> : <EmptyState description="Предложи игру или тему для карточек." onSuggest={() => setShowForm(true)}/>}</section>}
      </div>

      <nav className="bottom-nav" aria-label="Разделы сайта">
        {([ ["home", "Главная"], ["cards", "Карточки"], ["activities", "15 минут"], ["ideas", "Идеи"] ] as [Section, string][]).map(([key, label]) => <button key={key} className={section === key ? "bottom-tab active" : "bottom-tab"} onClick={() => setSection(key)}><Icon name={key === "home" ? "home" : key === "cards" ? "cards" : key === "activities" ? "activities" : "ideas"}/><span>{label}</span></button>)}
      </nav>

      {showForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowForm(false); }}><form className="modal" onSubmit={saveIdea}><button type="button" className="modal-close" onClick={() => setShowForm(false)}>Закрыть</button><h2>Предложение</h2><label>Тип<select value={ideaCategory} onChange={(event) => setIdeaCategory(event.target.value)}><option>15 минутка</option><option>Набор карточек</option></select></label><label>Название<input required maxLength={70} value={ideaTitle} onChange={(event) => setIdeaTitle(event.target.value)} placeholder="Например, викторина про Астану"/></label><label>Описание<textarea maxLength={500} value={ideaDetails} onChange={(event) => setIdeaDetails(event.target.value)} placeholder="Коротко опиши идею"/></label><p className="modal-note">Предложение появится после проверки администратором.</p><button className="primary-button" type="submit">Отправить</button></form></div>}

      {showProfile && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowProfile(false); }}><form className="modal" onSubmit={saveProfile}><button type="button" className="modal-close" onClick={() => setShowProfile(false)}>Закрыть</button><h2>Ник</h2><label>Как тебя показывать в приложении?<input maxLength={20} value={nickname} onChange={(event) => { setNickname(event.target.value); setProfileError(""); }} placeholder="Например, Арман"/></label>{profileError && <p className="error-message">{profileError}</p>}<p className="modal-note">Так тебя будут видеть в классе.</p><button className="primary-button" type="submit">Сохранить</button><button className="logout-button" type="button" onClick={logout}>Выйти из аккаунта</button></form></div>}

      {showSettings && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSettings(false); }}><section className="modal settings-modal" aria-labelledby="settings-title"><button type="button" className="modal-close" onClick={() => setShowSettings(false)}>Закрыть</button><div className="settings-heading"><span className="settings-mark"><Icon name="settings"/></span><div><h2 id="settings-title">Настройки</h2><p>Настрой приложение под себя</p></div></div><div className="setting-card"><div className="setting-copy"><b>Оформление</b><small>Выбери удобную тему</small></div><div className="theme-switch" role="group" aria-label="Тема оформления"><button type="button" aria-pressed={theme === "light"} className={theme === "light" ? "selected" : ""} onClick={() => setTheme("light")}>Светлая</button><button type="button" aria-pressed={theme === "dark"} className={theme === "dark" ? "selected" : ""} onClick={() => setTheme("dark")}>Тёмная</button></div></div>{canModerate && <div className="settings-admin"><span className="admin-indicator"/><div><b>Режим администратора</b><small>Права подтверждены хранилищем</small></div></div>}</section></div>}

      {recoveryCodeToShow && <div className="modal-backdrop"><section className="modal recovery-modal" aria-labelledby="recovery-title"><h2 id="recovery-title">Код восстановления</h2><p>Запиши его. Он понадобится, если забудешь пароль.</p><code>{recoveryCodeToShow}</code><button className="primary-button" type="button" onClick={() => setRecoveryCodeToShow("")}>Сохранил, продолжить</button></section></div>}
    </main>
  );
}
