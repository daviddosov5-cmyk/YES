"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { getSupabaseClient, hasSupabaseConfig } from "@/lib/supabase";

type Section = "home" | "cards" | "activities" | "ideas" | "profile";
type Idea = { id: string; title: string; details: string; category: string; votes: number; status: string; author: string; authorId?: string };
type StoredIdea = Omit<Idea, "id"> & { id?: string };
type CloudIdea = { id: string; title: string; details: string; category: string; votes: number; status: "pending" | "approved"; author_name: string; author_id: string };
type CloudMember = { user_id: string; display_name: string; created_at: string; post_count: number };
type AdminTab = "posts" | "accounts";
type PendingAdminDelete = { kind: "post" | "account"; id: string; label: string };
type Flashcard = { prompt: string; options: string[]; answer: number; explanation: string };
type CardRank = { name: string; minPoints: number; nextRank: { name: string; minPoints: number } | null };
type SubmittedAnswer = { optionIndex: number; delta: number; totalAfter: number };
type LeaderboardEntry = { rank_position: number; display_name: string; points: number; is_current_user: boolean };
type IconName = "home" | "cards" | "activities" | "ideas" | "profile" | "settings";
type AuthMode = "login" | "register" | "recover";
type LocalAccount = { login: string; passwordSalt: string; passwordHash: string; recoverySalt: string; recoveryHash: string };

const publicBasePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const publicAsset = (path: string) => `${publicBasePath}${path}`;
const cardRanks = [
  { name: "Новичок", minPoints: 0 },
  { name: "Искатель", minPoints: 10 },
  { name: "Знаток", minPoints: 25 },
  { name: "Эрудит", minPoints: 50 },
  { name: "Мастер", minPoints: 100 },
  { name: "Легенда", minPoints: 200 },
];
const navigationItems: [Section, string][] = [["home", "Главная"], ["cards", "Карточки"], ["activities", "15 минут"], ["ideas", "Идеи"], ["profile", "Профиль"]];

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

function formatPoints(points: number) {
  const absolute = Math.abs(points);
  const lastTwo = absolute % 100;
  const last = absolute % 10;
  const word = lastTwo >= 11 && lastTwo <= 14 ? "баллов" : last === 1 ? "балл" : last >= 2 && last <= 4 ? "балла" : "баллов";
  return `${points} ${word}`;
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
  return { id: idea.id, title: idea.title, details: idea.details, category: idea.category, votes: idea.votes, status: idea.status === "approved" ? "Одобрено" : "На проверке", author: idea.author_name, authorId: idea.author_id };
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

type CardRow = [prompt: string, correct: string, wrongOne: string, wrongTwo: string, explanation: string];

function addCardsToDeck(deckIndex: number, rows: CardRow[]) {
  const cards = rows.map(([prompt, correct, wrongOne, wrongTwo, explanation], index) => {
    const choices = [correct, wrongOne, wrongTwo];
    const shift = index % choices.length;
    const options = [...choices.slice(shift), ...choices.slice(0, shift)];
    return { prompt, options, answer: (choices.length - shift) % choices.length, explanation };
  });
  decks[deckIndex].cards.push(...cards);
}

function shuffleCards(cards: Flashcard[]) {
  const shuffled = [...cards];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function questionCountLabel(count: number) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return `${count} вопросов`;
  if (last === 1) return `${count} вопрос`;
  if (last >= 2 && last <= 4) return `${count} вопроса`;
  return `${count} вопросов`;
}

function isFifteenMinuteIdea(idea: Idea) {
  return idea.category.trim().toLocaleLowerCase("ru-RU").replace(/[ё]/g, "е") === "15 минутка";
}

addCardsToDeck(0, [
  ["Сократи отношение 14 : 21.", "2 : 3", "3 : 2", "7 : 21", "Раздели оба числа на 7: получатся 2 и 3."],
  ["45 составляет сколько процентов от 180?", "25%", "40%", "45%", "45 ÷ 180 × 100% = 25%."],
  ["Найди 35% от 200.", "70", "35", "65", "200 × 0,35 = 70."],
  ["12 — это сколько процентов от 48?", "25%", "4%", "40%", "12 ÷ 48 × 100% = 25%."],
  ["Найди число, если 30% от него равны 24.", "80", "72", "90", "24 ÷ 0,3 = 80."],
  ["Найди x: 6 : 9 = x : 21.", "14", "12", "18", "9 умножили на 7/3, поэтому 6 тоже умножаем на 7/3: x = 14."],
  ["Раздели 72 в отношении 5 : 7.", "30 и 42", "35 и 37", "24 и 48", "Всего 12 частей; одна часть равна 72 ÷ 12 = 6."],
  ["4 кг яблок стоят 1200 тг. Сколько стоят 7 кг по той же цене?", "2100 тг", "1800 тг", "2400 тг", "1 кг стоит 300 тг; 7 × 300 = 2100 тг."],
  ["Три одинаковых насоса наполняют бассейн за 12 часов. За сколько справятся шесть таких насосов?", "6 часов", "24 часа", "9 часов", "Насосов вдвое больше, значит время вдвое меньше."],
  ["Масштаб карты 1 : 50 000. Какое расстояние на местности соответствует 4 см?", "2 км", "20 км", "200 м", "4 × 50 000 = 200 000 см = 2 км."],
  ["Какова длина окружности радиуса 7 см?", "14π см", "7π см", "49π см", "Используем формулу C = 2πr: 2π × 7 = 14π."],
  ["Чему равна длина окружности диаметром 10 см?", "10π см", "20π см", "5π см", "Формула через диаметр: C = πd."],
  ["Куртка стоила 5000 тг. Скидка — 20%. Сколько она стоит после скидки?", "4000 тг", "4500 тг", "3000 тг", "Скидка 1000 тг, поэтому 5000 − 1000 = 4000 тг."],
  ["Раздели 42 в отношении 2 : 5.", "12 и 30", "14 и 28", "10 и 32", "Всего 7 частей по 6: 2 × 6 = 12 и 5 × 6 = 30."],
  ["Запиши десятичную дробь 0,4 в процентах.", "40%", "4%", "400%", "Чтобы перевести дробь в проценты, умножаем на 100."],
  ["Найди x: 3 : 4 = 15 : x.", "20", "16", "12", "3 увеличили в 5 раз, значит 4 тоже умножаем на 5."],
  ["Какое число больше: −8 или −2?", "−2", "−8", "Они равны", "На координатной прямой −2 находится правее −8."],
  ["Вычисли: −8 + 13.", "5", "−21", "21", "Числа разных знаков: 13 − 8 = 5, знак положительный."],
  ["Вычисли: 7 − (−4).", "11", "3", "−11", "Вычитание отрицательного числа заменяем сложением: 7 + 4."],
  ["Вычисли: (−3) × (−6).", "18", "−18", "9", "Произведение двух отрицательных чисел положительное."],
  ["Вычисли: −42 ÷ 6.", "−7", "7", "−8", "Отрицательное число делим на положительное — результат отрицательный."],
  ["Вычисли: −1,5 + 2,7.", "1,2", "−4,2", "4,2", "Вычитаем модули: 2,7 − 1,5 = 1,2; знак положительный."],
  ["Вычисли: 2/3 + 1/6.", "5/6", "3/9", "1/2", "2/3 = 4/6, значит 4/6 + 1/6 = 5/6."],
  ["Вычисли: 3/4 ÷ 1/2.", "3/2", "3/8", "2/3", "Деление на дробь заменяем умножением на обратную: 3/4 × 2."],
  ["Реши уравнение: x − 8 = 3.", "11", "−5", "5", "Прибавим 8 к обеим частям: x = 3 + 8."],
  ["Вычисли: −2 × (3 − 5).", "4", "−4", "16", "Сначала скобки: 3 − 5 = −2; затем (−2) × (−2) = 4."],
  ["Чему равен модуль числа −17?", "17", "−17", "0", "Модуль — расстояние до нуля, оно не бывает отрицательным."],
  ["Какое число наименьшее: −1,2; 0; 1?", "−1,2", "0", "1", "Наименьшее число находится левее остальных на координатной прямой."],
  ["Какое число стоит непосредственно справа от −4 на координатной прямой?", "−3", "−5", "4", "При движении вправо числа увеличиваются на единицу."],
  ["Какое из чисел является рациональным?", "−2,5", "√2", "π", "−2,5 можно записать как дробь −5/2."],
  ["Найди 5/6 от 36.", "30", "6", "25", "36 ÷ 6 × 5 = 30."],
  ["Автобус проехал 150 км за 3 часа. Какова его средняя скорость?", "50 км/ч", "45 км/ч", "75 км/ч", "Скорость равна расстоянию, делённому на время: 150 ÷ 3."],
  ["Найди 80% от 65.", "52", "13", "58", "0,8 × 65 = 52."],
  ["В кружке 30 ребят. 40% пришли в библиотеку. Сколько это ребят?", "12", "18", "15", "30 × 0,4 = 12 ребят."],
]);

addCardsToDeck(1, [
  ["Какое слово является вводным в предложении «К счастью, дождь закончился»?", "К счастью", "Дождь", "Закончился", "Сочетание «к счастью» выражает отношение говорящего и отделяется запятой."],
  ["Какое вводное слово указывает на порядок мыслей?", "Во-первых", "Кажется", "К счастью", "«Во-первых» помогает перечислять мысли по порядку."],
  ["Где нужна запятая?", "Кажется, поезд уже приехал.", "Кажется поезд, уже приехал.", "Кажется поезд уже, приехал.", "Вводное слово «кажется» отделяется запятой."],
  ["В каком слове два корня?", "Самолёт", "Подводный", "Лесной", "В слове «самолёт» соединены две основы: сам и лет."],
  ["Как пишется слово со значением «человек, который водит экскурсии»?", "Экскурсовод", "Экскурсо-вод", "Экскурсавод", "Слово «экскурсовод» пишется слитно с соединительной гласной о."],
  ["Выбери сложное существительное, связанное с путешествиями.", "Пароход", "Пароходный", "Переплыть", "«Пароход» — существительное с двумя корнями."],
  ["В каком предложении есть обращение?", "Ребята, начнём экскурсию.", "Ребята начали экскурсию.", "Мы увидели ребят.", "Слово «ребята» называет тех, к кому обращаются, поэтому отделяется запятой."],
  ["Какое предложение побудительное?", "Откройте, пожалуйста, страницу.", "Страница открыта.", "Кто открыл страницу?", "В побудительном предложении содержится просьба или приказ."],
  ["Какой знак ставится в конце вопросительного предложения?", "Вопросительный знак", "Точка с запятой", "Двоеточие", "Вопросительное предложение заканчивается знаком вопроса."],
  ["Какой частью речи является слово «древний»?", "Прилагательное", "Существительное", "Наречие", "«Древний» обозначает признак предмета и отвечает на вопрос какой?"],
  ["Какое слово — подлежащее в предложении «Семья хранит традиции»?", "Семья", "Хранит", "Традиции", "Семья — подлежащее: именно она выполняет действие хранит."],
  ["Какое слово является глаголом?", "Путешествовать", "Путешествие", "Путешественник", "«Путешествовать» обозначает действие и отвечает на вопрос что делать?"],
  ["Какое слово отвечает на вопрос «как?»", "Бережно", "Бережный", "Бережность", "«Бережно» — наречие, оно отвечает на вопрос как?"],
  ["Как правильно написать: «древне… цивилизация»?", "Древняя цивилизация", "Древний цивилизация", "Древнея цивилизация", "С существительным женского рода «цивилизация» согласуется прилагательное «древняя»."],
  ["Выбери правильное написание частицы не с глаголом.", "Не забывай", "Незабывай", "Не-забывай", "Частица «не» с глаголами обычно пишется раздельно."],
  ["Какое предложение сложное?", "Солнце скрылось, и город зажёг огни.", "Город зажёг огни.", "Яркие огни города.", "В предложении две грамматические основы, соединённые союзом «и»."],
  ["Какой союз соединяет однородные члены в предложении «Мы увидели музеи и парки»?", "И", "Мы", "Увидели", "Союз «и» связывает однородные дополнения «музеи» и «парки»."],
  ["Какой знак ставится перед союзом в сложном предложении «Стемнело, и зажглись фонари»?", "Запятая", "Апостроф", "Дефис", "Между частями сложносочинённого предложения обычно ставится запятая."],
  ["Выбери слово с проверяемой безударной гласной: «л…сной».", "Лесной", "Лисной", "Лосной", "Проверочное слово «лес» помогает написать букву е."],
  ["В каком слове пишется разделительный мягкий знак?", "Семья", "Семя", "Семяна", "В слове «семья» мягкий знак разделяет согласный и гласный звуки."],
  ["Как правильно: «в течение экскурсии» или «в течении экскурсии»?", "В течение экскурсии", "В течении экскурсии", "В теченье экскурсии", "Предлог «в течение» со значением времени пишется на конце с е."],
  ["Найди местоимение в предложении «Они посетили музей».", "Они", "Посетили", "Музей", "«Они» указывает на лиц и заменяет существительное."],
  ["Какое слово является синонимом к слову «смелый»?", "Храбрый", "Тихий", "Узкий", "Слова «смелый» и «храбрый» близки по значению."],
  ["Выбери антоним к слову «древний».", "Современный", "Старинный", "Прошлый", "«Современный» имеет противоположное значение слову «древний»."],
  ["Как пишется «по-моему» в значении «я так думаю»?", "Через дефис", "Слитно", "Раздельно", "Наречие «по-моему» пишется через дефис."],
  ["Какая часть слова стоит после корня?", "Суффикс", "Приставка", "Окончание", "Суффикс находится после корня и перед окончанием."],
  ["Какое слово образовано приставочным способом от слова «ехать»?", "Приехать", "Поездка", "Езда", "В слове «приехать» к корню добавлена приставка при-."],
  ["Какой падеж у слова «Астану» в предложении «Мы посетили Астану»?", "Винительный", "Именительный", "Творительный", "Посетили что? Астану — винительный падеж."],
  ["Какой род у существительного «путешествие»?", "Средний", "Мужской", "Женский", "Существительные на -е обычно относятся к среднему роду; «путешествие» — средний род."],
  ["Как правильно написать имя и отчество в обращении?", "Здравствуйте, Айгуль Сериковна!", "Здравствуйте Айгуль Сериковна.", "Здравствуйте: Айгуль Сериковна?", "Обращение отделяется запятой; в конце приветствия уместен восклицательный знак."],
  ["Как называется главная часть грамматической основы, которая отвечает на вопрос «что делает предмет?»", "Сказуемое", "Подлежащее", "Определение", "Сказуемое сообщает, что делает предмет или каков он."],
  ["Найди подлежащее: «Старый город привлекает туристов».", "Город", "Привлекает", "Туристов", "Подлежащее называет того, кто действует: город привлекает."],
  ["В какой строке все слова — существительные?", "Река, город, праздник", "Красивый, древний, новый", "Плывёт, строит, празднует", "Река, город и праздник называют предметы или явления."],
  ["Какое слово пишется с НЕ раздельно?", "Не был", "Небрежный", "Неправда", "С глаголом «был» частица не пишется раздельно."],
  ["Как правильно оформить прямую речь: мама сказала __ «Мы скоро вернёмся»?", "Двоеточие", "Запятую", "Тире после кавычек", "Перед прямой речью после слов автора ставится двоеточие."],
  ["Какая форма множественного числа у слова «путешествие»?", "Путешествия", "Путешествии", "Путешествие", "Форма множественного числа в именительном падеже — путешествия."],
  ["Какой знак ставится в конце повествовательного предложения?", "Точка", "Вопросительный знак", "Двоеточие", "Обычное повествовательное предложение заканчивается точкой."],
  ["Какой стиль речи чаще используют в учебнике, чтобы объяснять правила и факты?", "Научный", "Разговорный", "Письмо другу", "В учебных объяснениях используют точные термины и сведения — признаки научного стиля."],
]);

addCardsToDeck(2, [
  ["Choose the correct form: I ___ got two cousins.", "have", "has", "am", "Use have got with I."],
  ["Choose the correct form: My parents ___ at home now.", "are", "is", "am", "Parents is plural, so use are."],
  ["Complete: This is ___ sister. (he)", "his", "him", "he", "The possessive adjective for he is his."],
  ["Choose the correct pronoun: Anna is my friend. ___ is kind.", "She", "Her", "Hers", "Use the subject pronoun she before the verb."],
  ["Choose the correct form: We ___ watching a film now.", "are", "is", "be", "Present Continuous uses am/is/are + verb-ing; with we, use are."],
  ["Complete: Look! The dog ___ in the garden.", "is running", "runs", "run", "Look! signals an action happening now, so use Present Continuous."],
  ["Choose the correct question: ___ you ever visited a castle?", "Have", "Did", "Are", "Present Perfect questions begin with have/has."],
  ["Complete: She has never ___ sushi.", "eaten", "ate", "eat", "After has, use the past participle: eaten."],
  ["Choose the adverb: He plays the piano ___.", "beautifully", "beautiful", "beauty", "An adverb describes how he plays; beautifully is an adverb."],
  ["Choose the correct sentence about a habit.", "We usually walk to school.", "We are usually walk to school.", "We usually walking to school.", "Use Present Simple for habits; usually often comes before the main verb."],
  ["Choose the correct form: My brother ___ football on Fridays.", "plays", "play", "is play", "With he/she/it in Present Simple, add -s to most verbs."],
  ["Choose the frequency adverb meaning 0%.", "Never", "Sometimes", "Usually", "Never means not at any time, or 0% of the time."],
  ["Complete the plan: We ___ visit the science museum tomorrow.", "are going to", "went to", "have", "Use be going to for a planned future intention."],
  ["Choose the prediction: I think our team ___ win.", "will", "did", "is", "Will is used for predictions about the future."],
  ["Complete: They ___ dinner when I called.", "were having", "are having", "have", "An action in progress at a past time uses Past Continuous: were + verb-ing."],
  ["When I was six, I ___ swim very well.", "could", "can", "must", "Could describes an ability in the past."],
  ["Choose the regular Past Simple form: They ___ the classroom last week.", "cleaned", "cleans", "cleaning", "For a regular verb, add -ed to make the Past Simple."],
  ["Complete: She ___ to the library last Saturday.", "went", "goes", "has go", "Go is irregular; its Past Simple form is went."],
  ["Choose the correct question word: ___ do you live? — In Astana.", "Where", "When", "Who", "Where asks about a place."],
  ["Choose the comparative form of small.", "Smaller", "Smallest", "More small", "For most short adjectives, add -er to make the comparative."],
  ["Complete: This is the ___ book in the series.", "most exciting", "more exciting", "excitingest", "Long adjectives usually form the superlative with the most."],
  ["Choose the correct form: You ___ wear a helmet when you ride a bike.", "should", "shouldn't", "couldn't", "Should gives advice or recommends something."],
  ["Choose the rule: Students ___ be quiet in the library.", "must", "shouldn't", "could", "Must expresses a strong rule or obligation."],
  ["Complete: There is ___ milk in the fridge.", "some", "many", "a few", "Milk is uncountable; some is natural in a positive sentence."],
  ["Choose the question: ___ apples are there?", "How many", "How much", "How often", "Apples are countable, so ask how many."],
  ["Choose the question: ___ water is in the bottle?", "How much", "How many", "How old", "Water is uncountable, so ask how much."],
  ["Complete: There aren't ___ chairs in the room.", "any", "some", "much", "Any is commonly used in negative sentences with plural countable nouns."],
  ["Choose the article: I saw ___ elephant at the zoo.", "an", "a", "the", "Use an before a singular noun that begins with a vowel sound."],
  ["Choose the plural of child.", "Children", "Childs", "Childes", "Child has the irregular plural form children."],
  ["Complete: The books are ___ the table.", "on", "at", "between", "On describes something resting on the surface of the table."],
  ["Choose the preposition: Our English lesson starts ___ Monday.", "on", "in", "at", "Use on with days of the week."],
  ["Choose the correct first conditional: If it rains, we ___ at home.", "will stay", "stayed", "would stayed", "First conditional: if + Present Simple, will + base verb."],
  ["Choose the correct form: You ___ finish your homework before playing.", "have to", "has to", "having to", "With you, use have to for an obligation."],
  ["The box is ___ heavy for me to lift.", "too", "very", "quite", "Too + adjective + to shows that something is more than someone can manage."],
]);

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
    cards: <><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
    activities: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    ideas: <><path d="M12 3v18M3 12h18"/><path d="m5.6 5.6 12.8 12.8M18.4 5.6 5.6 18.4"/></>,
    profile: <><circle cx="12" cy="8" r="3.5"/><path d="M4 20c.7-3.7 3.7-5.5 8-5.5s7.3 1.8 8 5.5"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8.5"/><path d="M12 1.5v2M12 20.5v2M1.5 12h2M20.5 12h2M4.57 4.57l1.42 1.42M18.01 18.01l1.42 1.42M4.57 19.43l1.42-1.42M18.01 5.99l1.42-1.42"/></>,
  };
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="tab-icon" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

function EmptyState({ description, onSuggest, illustrate = true }: { description: string; onSuggest: () => void; illustrate?: boolean }) {
  return <div className="empty-state"><p>Пока ничего нет</p><small>{description}</small><button onClick={onSuggest}>Предложить идею</button>{illustrate && <Image className="empty-illustration" src={publicAsset("/empty-state.svg")} width={224} height={168} alt="" unoptimized/>}</div>;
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
  const [adminTab, setAdminTab] = useState<AdminTab>("posts");
  const [members, setMembers] = useState<CloudMember[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [adminError, setAdminError] = useState("");
  const [pendingAdminDelete, setPendingAdminDelete] = useState<PendingAdminDelete | null>(null);
  const [adminActionLoading, setAdminActionLoading] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState("");
  const [ideaDetails, setIdeaDetails] = useState("");
  const [ideaCategory, setIdeaCategory] = useState("15 минутка");
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [voted, setVoted] = useState<string[]>([]);
  const [activeDeck, setActiveDeck] = useState<number | null>(null);
  const [pendingDeckIndex, setPendingDeckIndex] = useState<number | null>(null);
  const [pendingDeckNavigatesToCards, setPendingDeckNavigatesToCards] = useState(false);
  const [sessionLength, setSessionLength] = useState<10 | 15 | 50>(15);
  const [shuffledCards, setShuffledCards] = useState<Flashcard[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, SubmittedAnswer>>({});
  const [quizFinished, setQuizFinished] = useState(false);
  const [sessionCorrect, setSessionCorrect] = useState(0);
  const [sessionIncorrect, setSessionIncorrect] = useState(0);
  const [sessionPointsDelta, setSessionPointsDelta] = useState(0);
  const [sessionWrongQuestions, setSessionWrongQuestions] = useState<Flashcard[]>([]);
  const [cardPoints, setCardPoints] = useState(0);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardError, setLeaderboardError] = useState("");
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const localIdeasRef = useRef<Idea[]>([]);
  const scoredQuestionIndexes = useRef(new Set<number>());
  const cardPointsRef = useRef(0);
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
    const storedCardPoints = Number(localStorage.getItem("class6b-card-points-v1") ?? "0");
    if (Number.isFinite(storedCardPoints)) {
      cardPointsRef.current = Math.trunc(storedCardPoints);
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
    if (savedTheme === "light" || savedTheme === "dark") setTheme(savedTheme);
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (nickname) localStorage.setItem("class6b-nickname", nickname);
    else localStorage.removeItem("class6b-nickname");
  }, [authReady, nickname]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-ideas-v2", JSON.stringify(ideas)); }, [authReady, ideas]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-votes-v2", JSON.stringify(voted)); }, [authReady, voted]);
  useEffect(() => { if (authReady) localStorage.setItem("class6b-card-points-v1", String(cardPoints)); }, [authReady, cardPoints]);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !cloudReady || !showLeaderboard || !client) return;

    let cancelled = false;
    const refreshLeaderboard = async () => {
      setLeaderboardLoading(true);
      const { data, error } = await client.rpc("get_class_card_leaderboard");
      if (cancelled) return;
      if (error) {
        setLeaderboardError("Список лидеров пока недоступен. Запусти SQL-настройку рейтинга.");
        setLeaderboard([]);
      } else {
        setLeaderboardError("");
        setLeaderboard((Array.isArray(data) ? data : []) as LeaderboardEntry[]);
      }
      setLeaderboardLoading(false);
    };

    void refreshLeaderboard();
    const timer = window.setInterval(() => { void refreshLeaderboard(); }, 10_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [authReady, isAuthenticated, cloudReady, showLeaderboard]);

  useEffect(() => {
    const client = getSupabaseClient();
    if (!authReady || !isAuthenticated || !cloudReady || !client) return;
    const saveScore = async () => {
      const { error } = await client.rpc("save_class_card_score", {
        target_points: cardPoints,
        target_nickname: nickname.trim() || "Без ника",
      });
      if (error) {
        setLeaderboardError("Не удалось сохранить результат в общем рейтинге.");
        return;
      }
      setLeaderboardError("");
      if (showLeaderboard) {
        const { data, error: refreshError } = await client.rpc("get_class_card_leaderboard");
        if (!refreshError && Array.isArray(data)) setLeaderboard(data as LeaderboardEntry[]);
      }
    };
    const timer = window.setTimeout(() => { void saveScore(); }, 500);
    return () => window.clearTimeout(timer);
  }, [authReady, isAuthenticated, cloudReady, cardPoints, nickname, showLeaderboard]);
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
    let accountChannel: ReturnType<typeof client.channel> | null = null;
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
      ["class6b-account-v1", "class6b-session-v1", "class6b-nickname", "class6b-cloud-user-v1", "class6b-ideas-v2", "class6b-votes-v2", "class6b-card-points-v1"].forEach((key) => localStorage.removeItem(key));
      localIdeasRef.current = [];
      setAccount(null);
      setNickname("");
      setCurrentUserId("");
      setIdeas([]);
      setVoted([]);
      cardPointsRef.current = 0;
      setCardPoints(0);
      setIsAuthenticated(false);
      setIsCloudAdmin(false);
      setCloudReady(false);
      setCloudError("");
      setAuthMode("register");
      setAuthLogin("");
      setAuthPassword("");
      setAuthNotice("Аккаунт удалён. Ник и вход на этом устройстве очищены — можно зарегистрироваться заново.");
      setSection("home");
      setShowSettings(false);
      setShowAdminPanel(false);
    };
    const isDeletedUserError = (error: { status?: number; code?: string; message?: string }) =>
      error.code === "user_not_found" || error.status === 404 || /user.*(not found|does not exist)/i.test(error.message ?? "");
    const showCloudError = () => {
      if (!cancelled) {
        setCloudReady(false);
        setCloudError("Не удалось подключить общее хранилище. Проверь настройки Supabase и интернет.");
      }
    };
    const refreshIdeas = async () => {
      const { data, error } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes,author_id")
        .order("created_at", { ascending: false });
      if (error) { showCloudError(); return; }
      if (!cancelled) setIdeas(((data ?? []) as CloudIdea[]).map(fromCloudIdea));
    };
    const connectCloud = async () => {
      setCloudError("");
      setCloudReady(false);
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
        if (nicknameError) setCloudError("Не удалось обновить ник в общем профиле. Проверь интернет и зайди ещё раз.");
        else if (updatedUser.user) user = updatedUser.user;
      }

      let { data: remoteRows, error: ideasError } = await client.from("class_ideas")
        .select("id,title,details,category,author_name,status,votes,author_id")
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
            author_name: idea.author || nickname || "Пользователь",
            author_id: user.id,
            status: "pending",
            votes: 0,
          })),
          { onConflict: "id", ignoreDuplicates: true },
        );
        if (error) { showCloudError(); return; }
        const refreshed = await client.from("class_ideas")
          .select("id,title,details,category,author_name,status,votes,author_id")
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
      const connectedUserId = user.id;
      channel = client.channel("class-ideas-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "class_ideas" }, () => { void refreshIdeas(); })
        .subscribe();
      accountChannel = client.channel("class-account-events")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "class_account_events", filter: `user_id=eq.${connectedUserId}` }, () => { void clearDeletedAccount(); })
        .subscribe();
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
    };
  }, [authReady, isAuthenticated, nickname, account]);

  const pageTitle: Record<Section, string> = {
    home: "Что сегодня?",
    cards: "Карточки",
    activities: "15 минут",
    ideas: "Предложения",
    profile: "Мой профиль",
  };

  async function saveIdea(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ideaTitle.trim()) return;
    const idea: Idea = { id: randomUuid(), title: ideaTitle.trim(), details: ideaDetails.trim(), category: ideaCategory, votes: 0, status: "На проверке", author: (nickname || "Пользователь").slice(0, 20) };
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
      }).select("id,title,details,category,author_name,status,votes,author_id").single();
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
    setSection(idea.category === "15 минутка" ? "activities" : "ideas");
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

  async function loadClassMembers() {
    const client = getSupabaseClient();
    if (!client || !isCloudAdmin) {
      setAdminError("Список аккаунтов доступен только администратору при подключённом хранилище.");
      return;
    }
    setMembersLoading(true);
    setAdminError("");
    const { data, error } = await client.rpc("admin_list_class_members");
    if (error) {
      setAdminError("Не удалось загрузить аккаунты. Проверь, что SQL‑настройка админки применена в Supabase.");
    } else {
      setMembers((data ?? []) as CloudMember[]);
    }
    setMembersLoading(false);
  }

  function openAdminPanel() {
    if (!isCloudAdmin) return;
    setAdminTab("posts");
    setAdminError("");
    setShowSettings(false);
    setShowAdminPanel(true);
  }

  function requestPostDeletion(idea: Idea) {
    setAdminError("");
    setPendingAdminDelete({ kind: "post", id: idea.id, label: idea.title });
  }

  function requestAccountDeletion(member: CloudMember) {
    setAdminError("");
    setPendingAdminDelete({ kind: "account", id: member.user_id, label: member.display_name });
  }

  async function confirmAdminDeletion() {
    if (!pendingAdminDelete || adminActionLoading || !isCloudAdmin) return;
    setAdminActionLoading(true);
    setAdminError("");
    const target = pendingAdminDelete;

    if (target.kind === "post") {
      const client = getSupabaseClient();
      if (!client) {
        setAdminError("Хранилище не подключено. Пост не удалён.");
      } else {
        const { error } = await client.from("class_ideas").delete().eq("id", target.id);
        if (error) {
          setAdminError("Не удалось удалить пост. Проверь права администратора.");
        } else {
          setIdeas((current) => current.filter((idea) => idea.id !== target.id));
          setVoted((current) => current.filter((ideaId) => ideaId !== target.id));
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
          setAdminError("Не удалось удалить аккаунт. Возможно, это администратор или SQL‑настройка ещё не применена.");
        } else {
          setMembers((current) => current.filter((member) => member.user_id !== target.id));
          const refreshed = await client.from("class_ideas").select("id,title,details,category,author_name,status,votes,author_id").order("created_at", { ascending: false });
          if (!refreshed.error) setIdeas(((refreshed.data ?? []) as CloudIdea[]).map(fromCloudIdea));
          const { data: refreshedLeaderboard, error: leaderboardRefreshError } = await client.rpc("get_class_card_leaderboard");
          if (!leaderboardRefreshError && Array.isArray(refreshedLeaderboard)) setLeaderboard(refreshedLeaderboard as LeaderboardEntry[]);
          setPendingAdminDelete(null);
        }
      }
    }
    setAdminActionLoading(false);
  }

  function renderIdeaCard(idea: Idea) {
    const pending = idea.status === "На проверке";
    return <article className="idea-row" key={idea.id}><div className="row-copy"><small>{idea.category} · {idea.author}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}<small className="idea-status">{idea.status}</small></div>{canModerate && pending ? <div className="moderation-actions"><button onClick={() => { void moderateIdea(idea.id); }}>Одобрить</button><button onClick={() => requestPostDeletion(idea)}>Убрать</button></div> : pending ? <span className="idea-pending-note">Голосование откроется после проверки</span> : <button className={voted.includes(idea.id) ? "vote-button voted" : "vote-button"} onClick={() => { void toggleVote(idea.id); }}>{voted.includes(idea.id) ? "Поддержано" : "Поддержать"} · {idea.votes}</button>}</article>;
  }

  async function submitAuth(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
          catch { setAuthError("Не удалось подключиться. Проверь интернет и SQL-настройку входа в Supabase."); return; }
          if (!client) { setAuthError("Не получилось подключиться к хранилищу."); return; }
          const { data, error } = await client.rpc("register_portal_account", {
            target_login: newAccount.login,
            target_password_salt: newAccount.passwordSalt,
            target_password_hash: newAccount.passwordHash,
            target_recovery_salt: newAccount.recoverySalt,
            target_recovery_hash: newAccount.recoveryHash,
          });
          if (error) { setAuthError("Не удалось создать аккаунт. Проверь SQL-настройку авторизации в Supabase."); return; }
          if (data !== true) { setAuthError("Этот ник уже занят. Попробуй войти или выбери другой."); return; }
        }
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
            setAuthError("Не удалось восстановить пароль. Проверь подключение и SQL-настройку Supabase.");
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
          setAuthError("Не удалось связаться с Supabase. Попробуй ещё раз при подключении к интернету.");
          return;
        }
      }

      if (!hasMatchingLocalAccount || !account) { setAuthError("Неверный логин или пароль."); return; }
      const candidate = await hashSecret(authPassword, account.passwordSalt);
      if (candidate !== account.passwordHash) { setAuthError("Неверный логин или пароль."); return; }
      saveSession(account, cleanLogin);
    } catch {
      setAuthError("Не получилось обработать данные входа. Попробуй ещё раз.");
    }
  }

  function logout() {
    localStorage.removeItem("class6b-session-v1");
    setAuthMode("login");
    setAuthLogin(account?.login ?? "");
    setAuthPassword("");
    setShowSettings(false);
    setIsAuthenticated(false);
  }

  const currentQuestion = activeDeck === null ? null : shuffledCards[questionIndex] ?? null;
  const answeredCurrentQuestion = selectedAnswers[questionIndex] !== undefined;
  const completedQuestions = questionIndex + (answeredCurrentQuestion ? 1 : 0);
  const fifteenMinuteIdeas = ideas.filter(isFifteenMinuteIdea);
  const normalizedNickname = nickname.trim().toLocaleLowerCase("ru-RU");
  const myIdeas = ideas.filter((idea) => {
    const sameAuthor = idea.author.trim().toLocaleLowerCase("ru-RU") === normalizedNickname;
    const sameDevice = !idea.authorId || !currentUserId || idea.authorId === currentUserId;
    return Boolean(normalizedNickname && sameAuthor && sameDevice);
  });
  const reputation = myIdeas.reduce((total, idea) => total + idea.votes, 0);
  const cardRank = getCardRank(cardPoints);
  const cardRankProgress = cardRank.nextRank
    ? Math.max(0, Math.min(100, ((cardPoints - cardRank.minPoints) / (cardRank.nextRank.minPoints - cardRank.minPoints)) * 100))
    : 100;
  const canModerate = isCloudAdmin;
  const visibleNavigationItems = canModerate ? navigationItems : navigationItems.filter(([key]) => key !== "ideas");
  const activeNavIndex = Math.max(0, visibleNavigationItems.findIndex(([key]) => key === section));
  function navigateFromBottomBar(nextSection: Section) {
    if (nextSection === "ideas" && !canModerate) return;
    if (nextSection === section) return;
    const nextIndex = visibleNavigationItems.findIndex(([key]) => key === nextSection);
    setNavDirection(nextIndex >= activeNavIndex ? "forward" : "backward");
    setSection(nextSection);
  }

  function startDeck(index: number, navigateToCards = false, length: 10 | 15 | 50 = sessionLength) {
    scoredQuestionIndexes.current = new Set();
    setActiveDeck(index);
    setShuffledCards(shuffleCards(decks[index].cards).slice(0, length));
    setQuestionIndex(0);
    setSelectedAnswers({});
    setQuizFinished(false);
    setSessionCorrect(0);
    setSessionIncorrect(0);
    setSessionPointsDelta(0);
    setSessionWrongQuestions([]);
    if (navigateToCards) setSection("cards");
  }

  function openDeckOptions(index: number, navigateToCards = false) {
    setPendingDeckIndex(index);
    setPendingDeckNavigatesToCards(navigateToCards);
  }

  function beginSelectedDeck() {
    if (pendingDeckIndex === null) return;
    startDeck(pendingDeckIndex, pendingDeckNavigatesToCards, sessionLength);
    setPendingDeckIndex(null);
  }

  function retryWrongQuestions() {
    if (!sessionWrongQuestions.length) return;
    scoredQuestionIndexes.current = new Set();
    setShuffledCards(shuffleCards(sessionWrongQuestions));
    setQuestionIndex(0);
    setSelectedAnswers({});
    setQuizFinished(false);
    setSessionCorrect(0);
    setSessionIncorrect(0);
    setSessionPointsDelta(0);
    setSessionWrongQuestions([]);
  }

  function returnToDecks() {
    scoredQuestionIndexes.current = new Set();
    setActiveDeck(null);
    setShuffledCards([]);
    setQuestionIndex(0);
    setSelectedAnswers({});
    setQuizFinished(false);
  }

  if (!authReady) return <main className="mobile-app auth-loading" aria-label="Загрузка"/>;

  if (!isAuthenticated) return (
    <main className="mobile-app auth-page">
      <section className={authMode === "register" ? "auth-main auth-main-register" : "auth-main"}>
        <div className="auth-heading">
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
          <button className="auth-submit" type="submit">{authMode === "register" ? "Создать аккаунт" : authMode === "recover" ? "Сохранить пароль" : "Войти"}</button>
        </form>
      </section>
    </main>
  );

  return (
    <main className="mobile-app">
      <header className="profile-bar">
        <div className="identity-button">
          <span className="identity-mark">{nickname ? nickname[0].toUpperCase() : "У"}</span>
          <span className="identity-copy"><b>{nickname || "Пользователь"}</b></span>
        </div>
        <button className="top-settings" onClick={() => setShowSettings(true)} aria-label="Настройки" title="Настройки"><Icon name="settings"/></button>
      </header>

      <section className="accent-heading">
        {pageTitle[section] && <h1>{pageTitle[section]}</h1>}
        <p>{section === "home" ? "Карточки, короткие игры и идеи" : section === "cards" ? "Выбери тему и проверь себя" : section === "activities" ? "Игры без телефона и подготовки" : section === "ideas" ? "Предложения участников" : "Твои предложения и поддержка других"}</p>
      </section>

      <div className={`screen-content ${navDirection === "forward" ? "slide-from-right" : "slide-from-left"}`} key={section}>
        {cloudError && <p className="error-message" role="alert">{cloudError}</p>}
        {hasSupabaseConfig() && !cloudReady && !cloudError && <p className="modal-note" role="status">Подключаем общее хранилище…</p>}
        {section === "home" && <>
          <section className="content-section">
            <div className="section-title"><div><b>Повторение</b><small>Выбери набор вопросов</small></div><button onClick={() => setSection("cards")}>Все наборы</button></div>
            <div className="home-decks">{decks.map((deck, index) => <button className="glass-row" key={deck.title} onClick={() => openDeckOptions(index, true)}><span className="row-copy"><b>{deck.title}</b><small>{deck.subject} · {questionCountLabel(deck.cards.length)}</small></span><span className="row-action">Начать</span></button>)}</div>
          </section>
          <section className="content-section">
            <div className="section-title"><div><b>Предложения</b><small>{ideas.length ? `${ideas.length} предложений` : "Пока пусто"}</small></div>{canModerate && <button onClick={() => setSection("ideas")}>Все предложения</button>}</div>
            {ideas.length ? <div className="glass-row"><span className="row-copy"><b>{ideas[0].title}</b><small>{ideas[0].category} · {ideas[0].status}</small></span></div> : <EmptyState description="Добавь первое предложение." onSuggest={() => setShowForm(true)} illustrate={false}/>}
          </section>
        </>}

        {section === "cards" && <section className="content-section">
          {quizFinished ? (
            <div className="quiz-panel quiz-finish-panel">
              <div className="quiz-finish-heading"><span>Тренировка завершена</span><h2>{decks[activeDeck!].subject}</h2></div>
              <div className="quiz-finish-score"><small>Изменение счёта</small><b className={sessionPointsDelta < 0 ? "negative" : "positive"}>{sessionPointsDelta > 0 ? "+" : sessionPointsDelta < 0 ? "−" : ""}{formatPoints(Math.abs(sessionPointsDelta))}</b></div>
              <div className="quiz-finish-stats"><div><b>{sessionCorrect}</b><small>верных</small></div><div><b>{sessionIncorrect}</b><small>ошибок</small></div><div><b>{shuffledCards.length ? Math.round((sessionCorrect / shuffledCards.length) * 100) : 0}%</b><small>точность</small></div></div>
              {sessionWrongQuestions.length ? <p className="quiz-finish-note">Ошибки собраны отдельно — их можно пройти ещё раз.</p> : <p className="quiz-finish-note">Без ошибок. Отличная работа.</p>}
              {sessionWrongQuestions.length > 0 && <button className="next-question-button" onClick={retryWrongQuestions}>Повторить ошибки <span aria-hidden="true">→</span></button>}
              <button className="back-link" onClick={returnToDecks}>К наборам</button>
            </div>
          ) : !currentQuestion ? (
            <>
              <div className="card-rank-card">
                <div className="card-rank-heading"><div><small>Звание за карточки</small><b>{cardRank.name}</b></div><div className="rank-heading-actions"><span>Счёт: {cardPoints}</span><button type="button" className="rank-leaderboard-button" aria-label="Открыть таблицу лидеров" title="Таблица лидеров" onClick={() => setShowLeaderboard(true)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a4 4 0 0 0 4 4m7-6h3v2a4 4 0 0 1-4 4M12 13v5m-4 2h8m-6-2h4"/></svg></button></div></div>
                {cardRank.nextRank && <><div className="rank-progress-track"><span style={{ width: `${cardRankProgress}%` }}/></div><small className="rank-next-label">До звания «{cardRank.nextRank.name}» — {formatPoints(Math.max(0, cardRank.nextRank.minPoints - cardPoints))}</small></>}
                <small className="rank-rule">Верный ответ: +1 · ошибка: −2</small>
              </div>
              <div className="home-decks">
                {decks.map((deck, index) => <button className="glass-row" key={deck.title} onClick={() => openDeckOptions(index)}>
                  <span className="row-copy"><b>{deck.title}</b><small>{deck.subject} · {questionCountLabel(deck.cards.length)}</small></span>
                  <span className="row-action">Начать</span>
                </button>)}
              </div>
            </>
          ) : (
            <div className="quiz-panel">
              <div className="quiz-status">
                <span>Вопрос {questionIndex + 1} из {shuffledCards.length}</span>
                <span>{decks[activeDeck!].subject}</span>
                <b className="quiz-score">Счёт: {cardPoints}</b>
              </div>
              <div className="quiz-progress-block">
                <div className="quiz-progress-label"><span>Вопросов завершено</span><b>{completedQuestions} из {shuffledCards.length}</b></div>
                <div className="quiz-progress-track"><span style={{ width: `${shuffledCards.length ? (completedQuestions / shuffledCards.length) * 100 : 0}%` }}/></div>
                <small>За верный ответ +1 балл, за ошибку −2.</small>
              </div>
              <div className="quiz-question-list">
                  {currentQuestion && (() => {
                  const question = currentQuestion;
                  const absoluteIndex = questionIndex;
                  const selectedAnswer = selectedAnswers[absoluteIndex];
                  const selectedOption = selectedAnswer?.optionIndex;
                  return <article className="quiz-question-card" key={absoluteIndex}>
                    <div className="quiz-question-number">Задание {absoluteIndex + 1}</div>
                    <h2>{question.prompt}</h2>
                    <div className="answer-list">
                      {question.options.map((option, optionIndex) => <button
                        key={String(absoluteIndex) + "-" + String(optionIndex)}
                        disabled={selectedAnswer !== undefined}
                        className={selectedAnswer === undefined ? "answer-option" : optionIndex === question.answer ? "answer-option correct" : selectedOption === optionIndex ? "answer-option incorrect" : "answer-option"}
                        onClick={() => {
                          if (scoredQuestionIndexes.current.has(absoluteIndex)) return;
                          scoredQuestionIndexes.current.add(absoluteIndex);
                          const delta = optionIndex === question.answer ? 1 : -2;
                          const totalAfter = cardPointsRef.current + delta;
                          cardPointsRef.current = totalAfter;
                          setSessionPointsDelta((current) => current + delta);
                          if (delta > 0) setSessionCorrect((current) => current + 1);
                          else {
                            setSessionIncorrect((current) => current + 1);
                            setSessionWrongQuestions((current) => [...current, question]);
                          }
                          setSelectedAnswers((current) => ({ ...current, [absoluteIndex]: { optionIndex, delta, totalAfter } }));
                          setCardPoints(totalAfter);
                        }}
                      >
                        <span className="answer-letter">{String.fromCharCode(65 + optionIndex)}</span>
                        <span>{option}</span>
                        {selectedAnswer !== undefined && optionIndex === question.answer && <small>Верный ответ</small>}
                      </button>)}
                    </div>
                    {selectedAnswer !== undefined && <div className={selectedOption === question.answer ? "answer-feedback correct-feedback" : "answer-feedback wrong-feedback"}>
                      <b>{selectedAnswer.delta > 0 ? "Верно · +1 балл" : "Ошибка · −2 балла"}</b>
                      <p>{question.explanation}</p>
                      <small className="score-after-answer">После ответа: {formatPoints(selectedAnswer.totalAfter)}</small>
                    </div>}
                  </article>;
                })()}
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
              <button className="back-link" onClick={returnToDecks}>К наборам</button>
            </div>
          )}
        </section>}

        {section === "activities" && <section className="content-section"><div className="section-title"><div><b>Идеи на 15 минут</b><small>{fifteenMinuteIdeas.length ? "Выбирайте и поддерживайте идеи" : "Предложи короткую игру или занятие"}</small></div></div>{fifteenMinuteIdeas.length ? <div className="idea-list">{fifteenMinuteIdeas.map(renderIdeaCard)}</div> : <EmptyState description="Добавь короткую игру или занятие." onSuggest={() => { setIdeaCategory("15 минутка"); setShowForm(true); }}/>}</section>}

        {section === "ideas" && canModerate && <section className="content-section"><div className="section-title"><div><b>Предложения</b><small>Голосуйте за то, что добавить</small></div></div>{ideas.length ? <div className="idea-list">{ideas.map(renderIdeaCard)}</div> : <EmptyState description="Предложи игру или тему для карточек." onSuggest={() => setShowForm(true)}/>}</section>}

        {section === "profile" && <section className="content-section profile-section">
          <div className="profile-summary">
            <div className="profile-person"><span className="profile-avatar">{nickname ? nickname.trim()[0]?.toUpperCase() : "У"}</span><div><b>{nickname || "Пользователь"}</b><small>Личный профиль</small></div></div>
            <div className="profile-stats"><div><b>{myIdeas.length}</b><small>предложений</small></div><div><b>{reputation}</b><small>репутация</small></div></div>
            <p>Репутация — сумма голосов на твоих предложениях.</p>
          </div>
          <div className="card-rank-card profile-rank-card">
            <div className="card-rank-heading"><div><small>Звание за карточки</small><b>{cardRank.name}</b></div><span>Счёт: {cardPoints}</span></div>
          </div>
          <div className="section-title"><div><b>Мои предложения</b><small>Все идеи, которые ты отправил</small></div></div>
          {myIdeas.length ? <div className="idea-list">{myIdeas.map((idea) => <article className="idea-row profile-idea-row" key={idea.id}><div className="row-copy"><small>{idea.category}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}<small className="idea-status">{idea.status}</small></div><span className="profile-votes">{idea.votes}<small>голосов</small></span></article>)}</div> : <EmptyState description="Когда отправишь идею, она появится здесь вместе с поддержкой других." onSuggest={() => { setIdeaCategory("15 минутка"); setShowForm(true); }} illustrate={false}/>}
        </section>}
      </div>

      <nav className="bottom-nav" aria-label="Разделы сайта" style={{ gridTemplateColumns: `repeat(${visibleNavigationItems.length}, minmax(0, 1fr))` }}>
        <span className="nav-active-indicator" aria-hidden="true" style={{ width: `calc(${100 / visibleNavigationItems.length}% - ${4 + 10 / visibleNavigationItems.length}px)`, transform: `translateX(${activeNavIndex * 100}%)`, marginLeft: `${activeNavIndex * 4}px` }}/>
        {visibleNavigationItems.map(([key, label]) => <button key={key} aria-current={section === key ? "page" : undefined} className={section === key ? "bottom-tab active" : "bottom-tab"} onClick={() => navigateFromBottomBar(key)}><Icon name={key}/><span>{label}</span></button>)}
      </nav>

      {showLeaderboard && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowLeaderboard(false); }}><section className="modal leaderboard-modal" aria-labelledby="leaderboard-title" aria-modal="true" role="dialog">
        <button type="button" className="modal-close" onClick={() => setShowLeaderboard(false)}>Закрыть</button>
        <div className="leaderboard-modal-heading"><div><h2 id="leaderboard-title">Лидеры</h2><p>Таблица очков за карточки</p></div><span className="leaderboard-trophy" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M8 4h8v5a4 4 0 0 1-8 0V4Z"/><path d="M8 6H5v2a4 4 0 0 0 4 4m7-6h3v2a4 4 0 0 1-4 4M12 13v5m-4 2h8m-6-2h4"/></svg></span></div>
        {leaderboardLoading && !leaderboard.length && <p className="leaderboard-empty" role="status">Загружаю результаты…</p>}
        {leaderboardError && <p className="leaderboard-empty" role="alert">{leaderboardError}</p>}
        {!leaderboardError && !leaderboardLoading && !leaderboard.length && <p className="leaderboard-empty">{hasSupabaseConfig() ? cloudReady ? "Пока нет результатов. Реши первый вопрос, чтобы попасть в список." : "Подключаем общее хранилище…" : "Общий рейтинг появится после подключения хранилища."}</p>}
        {leaderboard.length > 0 && <ol className="leaderboard-list">{leaderboard.map((entry) => <li className={entry.is_current_user ? "leaderboard-row current" : "leaderboard-row"} key={`${entry.rank_position}-${entry.display_name}`}><span className="leaderboard-position">{entry.rank_position}</span><b>{entry.display_name}</b><span className="leaderboard-points">{formatPoints(entry.points)}</span></li>)}</ol>}
      </section></div>}

      {showForm && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowForm(false); }}><form className="modal" onSubmit={saveIdea}><button type="button" className="modal-close" onClick={() => setShowForm(false)}>Закрыть</button><h2>Предложение</h2><label>Тип<select value={ideaCategory} onChange={(event) => setIdeaCategory(event.target.value)}><option>15 минутка</option><option>Набор карточек</option></select></label><label>Название<input required maxLength={70} value={ideaTitle} onChange={(event) => setIdeaTitle(event.target.value)} placeholder="Например, викторина по математике"/></label><label>Описание<textarea maxLength={500} value={ideaDetails} onChange={(event) => setIdeaDetails(event.target.value)} placeholder="Коротко опиши идею"/></label><p className="modal-note">Предложение появится после проверки администратором.</p><button className="primary-button" type="submit">Отправить</button></form></div>}

      {pendingDeckIndex !== null && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPendingDeckIndex(null); }}><section className="modal session-modal" aria-labelledby="session-title" aria-modal="true" role="dialog"><button type="button" className="modal-close" onClick={() => setPendingDeckIndex(null)}>Закрыть</button><h2 id="session-title">Сколько вопросов?</h2><p className="modal-note">В наборе 50 заданий. Для тренировки выбери случайную часть или пройди весь набор.</p><div className="session-length-options" role="group" aria-label="Количество вопросов">{([10, 15, 50] as const).map((length) => <button type="button" key={length} aria-pressed={sessionLength === length} className={sessionLength === length ? "session-length-option selected" : "session-length-option"} onClick={() => setSessionLength(length)}><b>{length}</b><small>{length === 10 ? "Быстро" : length === 15 ? "Обычно" : "Все задания"}</small></button>)}</div><button type="button" className="primary-button" onClick={beginSelectedDeck}>Начать · {questionCountLabel(sessionLength)}</button></section></div>}

      {showSettings && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSettings(false); }}><section className="modal settings-modal" aria-labelledby="settings-title"><button type="button" className="modal-close" onClick={() => setShowSettings(false)}>Закрыть</button><div className="settings-heading"><span className="settings-mark"><Icon name="settings"/></span><div><h2 id="settings-title">Настройки</h2><p>Настрой приложение под себя</p></div></div><div className="setting-card"><div className="setting-copy"><b>Оформление</b><small>Выбери удобную тему</small></div><div className="theme-switch" role="group" aria-label="Тема оформления"><button type="button" aria-pressed={theme === "light"} className={theme === "light" ? "selected" : ""} onClick={() => setTheme("light")}>Светлая</button><button type="button" aria-pressed={theme === "dark"} className={theme === "dark" ? "selected" : ""} onClick={() => setTheme("dark")}>Тёмная</button></div></div>{canModerate && <button className="settings-admin" type="button" onClick={openAdminPanel}><span className="admin-indicator"/><span className="settings-admin-copy"><b>Админка</b><small>Управление постами и аккаунтами</small></span><span className="settings-admin-open">Открыть →</span></button>}<button className="logout-button" type="button" onClick={logout}>Выйти из аккаунта</button></section></div>}

      {showAdminPanel && canModerate && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAdminPanel(false); }}><section className="modal admin-panel" aria-labelledby="admin-panel-title" aria-modal="true" role="dialog">
        <button type="button" className="modal-close" onClick={() => setShowAdminPanel(false)}>Закрыть</button>
        <div className="admin-panel-heading"><div><span className="admin-eyebrow">МОДЕРАЦИЯ ПОРТАЛА</span><h2 id="admin-panel-title">Админка</h2></div><span className="admin-shield">A</span></div>
        <div className="admin-tabs" role="tablist" aria-label="Разделы админки">
          <button type="button" role="tab" aria-selected={adminTab === "posts"} className={adminTab === "posts" ? "admin-tab active" : "admin-tab"} onClick={() => { setAdminTab("posts"); setAdminError(""); }}>Посты <span>{ideas.length}</span></button>
          <button type="button" role="tab" aria-selected={adminTab === "accounts"} className={adminTab === "accounts" ? "admin-tab active" : "admin-tab"} onClick={() => { setAdminTab("accounts"); void loadClassMembers(); }}>Аккаунты <span>{members.length}</span></button>
        </div>
        {adminError && <p className="admin-error" role="alert">{adminError}</p>}
        {adminTab === "posts" ? <div className="admin-list">
          {ideas.length ? ideas.map((idea) => <article className="admin-list-row" key={idea.id}>
            <div className="admin-row-copy"><small>{idea.category} · {idea.author} · {idea.status}</small><b>{idea.title}</b>{idea.details && <small>{idea.details}</small>}</div>
            <button className="danger-button" type="button" onClick={() => requestPostDeletion(idea)}>Удалить</button>
          </article>) : <p className="admin-empty">Постов пока нет.</p>}
        </div> : <div className="admin-list">
          <p className="admin-explanation">Это аккаунты устройств в общем хранилище. Удаление уберёт их посты и голоса; локальный вход с чужого устройства не удаляется.</p>
          {membersLoading ? <p className="admin-empty">Загружаю аккаунты…</p> : members.length ? members.map((member) => <article className="admin-list-row" key={member.user_id}>
            <div className="admin-member-mark">{member.display_name.slice(0, 1).toUpperCase()}</div>
            <div className="admin-row-copy"><b>{member.display_name}</b><small>{member.post_count} постов · {new Date(member.created_at).toLocaleDateString("ru-RU")}</small></div>
            <button className="danger-button" type="button" onClick={() => requestAccountDeletion(member)}>Удалить</button>
          </article>) : <p className="admin-empty">Пока нет аккаунтов.</p>}
        </div>}
      </section></div>}

      {pendingAdminDelete && <div className="modal-backdrop confirm-layer" onMouseDown={(event) => { if (event.target === event.currentTarget && !adminActionLoading) setPendingAdminDelete(null); }}><section className="modal confirm-modal" role="dialog" aria-modal="true" aria-labelledby="delete-confirm-title">
        <button type="button" className="modal-close" disabled={adminActionLoading} onClick={() => setPendingAdminDelete(null)}>Отмена</button>
        <span className="delete-mark">!</span>
        <h2 id="delete-confirm-title">{pendingAdminDelete.kind === "account" ? "Удалить аккаунт?" : "Удалить пост?"}</h2>
        <p><b>{pendingAdminDelete.label}</b></p>
        <p>{pendingAdminDelete.kind === "account" ? "Вместе с аккаунтом удалятся его посты и голоса. Это действие нельзя отменить." : "Пост и голоса под ним будут удалены без возможности восстановления."}</p>
        {adminError && <p className="admin-error" role="alert">{adminError}</p>}
        <button className="danger-confirm-button" type="button" disabled={adminActionLoading} onClick={() => { void confirmAdminDeletion(); }}>{adminActionLoading ? "Удаляю…" : "Удалить"}</button>
      </section></div>}

      {recoveryCodeToShow && <div className="modal-backdrop"><section className="modal recovery-modal" aria-labelledby="recovery-title"><h2 id="recovery-title">Код восстановления</h2><p>Сохрани его: после закрытия посмотреть код будет нельзя. Он понадобится, если забудешь пароль.</p><code>{recoveryCodeToShow}</code><button className="primary-button" type="button" onClick={() => setRecoveryCodeToShow("")}>Сохранил, продолжить</button></section></div>}
    </main>
  );
}
