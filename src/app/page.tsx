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
    { prompt: "6 рабочих выполняют ра�