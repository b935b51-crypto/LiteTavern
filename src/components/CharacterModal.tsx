import { ImagePlus, Plus, Trash2, Upload } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { parseCharacterJson, parseCharacterPng } from '../services/characterCard';
import { type CharacterInput, useTavernStore } from '../store/useTavernStore';
import type { Character } from '../types';
import { ModalDialog } from './ModalDialog';

interface CharacterModalProps {
  open: boolean;
  character: Character | null;
  onClose: () => void;
}

function emptyCharacterForm(): CharacterInput {
  return {
    name: '',
    avatar: undefined,
    description: '',
    personality: '',
    scenario: '',
    firstMes: '',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    specVersion: 'manual',
  };
}

export function CharacterModal({ open, character, onClose }: CharacterModalProps) {
  const saveCharacter = useTavernStore((s) => s.saveCharacter);
  const [form, setForm] = useState<CharacterInput>(emptyCharacterForm);
  const [error, setError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const cardImportRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (character) {
      setForm({
        id: character.id,
        name: character.name,
        avatar: character.avatar,
        description: character.description,
        personality: character.personality,
        scenario: character.scenario,
        firstMes: character.firstMes,
        alternateGreetings: [...character.alternateGreetings],
        mesExample: character.mesExample,
        creatorNotes: character.creatorNotes,
        specVersion: character.specVersion,
      });
    } else {
      setForm(emptyCharacterForm());
    }
  }, [open, character]);

  const handleAvatarUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, avatar: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleImportCard = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const lower = file.name.toLowerCase();
      const parsed = lower.endsWith('.json')
        ? parseCharacterJson(await file.text())
        : parseCharacterPng(await file.arrayBuffer());
      setForm((prev) => ({
        ...prev,
        name: parsed.name,
        avatar: parsed.avatar ?? prev.avatar,
        description: parsed.description,
        personality: parsed.personality,
        scenario: parsed.scenario,
        firstMes: parsed.firstMes,
        alternateGreetings: parsed.alternateGreetings,
        mesExample: parsed.mesExample,
        creatorNotes: parsed.creatorNotes,
        specVersion: parsed.specVersion,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : '角色卡解析失敗');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('請填寫角色名稱');
      return;
    }
    await saveCharacter(form);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      title={character ? `編輯角色：${character.name}` : '建立新角色卡'}
      onClose={onClose}
      maxWidthClass="max-w-[760px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && (
          <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </div>
        )}

        {/* 頭像與快捷匯入列 */}
        <div className="flex flex-wrap items-center gap-4">
          {form.avatar ? (
            <img
              src={form.avatar}
              alt="角色頭像預覽"
              className="h-16 w-16 rounded-full object-cover ring-1 ring-[var(--border-strong)]"
            />
          ) : (
            <div className="font-serif-tavern flex h-16 w-16 items-center justify-center rounded-full bg-[var(--bg-surface)] text-xl font-semibold text-[var(--accent)] ring-1 ring-[var(--border-subtle)]">
              {form.name.trim().slice(0, 1) || '?'}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              onChange={handleAvatarUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              className="tavern-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
            >
              <ImagePlus className="h-4 w-4 text-[var(--accent)]" />
              <span>上傳頭像</span>
            </button>

            <input
              ref={cardImportRef}
              type="file"
              accept=".png,.json,image/png,application/json"
              onChange={(e) => void handleImportCard(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => cardImportRef.current?.click()}
              className="tavern-transition inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Upload className="h-4 w-4" />
              <span>從 PNG / JSON 帶入</span>
            </button>
          </div>
        </div>

        <div>
          <label htmlFor="char-name" className="mb-1 block text-sm font-medium">
            角色名稱（對應 {'{{char}}'}）
          </label>
          <input
            id="char-name"
            type="text"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="例如：艾莉絲"
            className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label htmlFor="char-desc" className="mb-1 block text-sm font-medium">
            角色描述（Description）
          </label>
          <textarea
            id="char-desc"
            rows={4}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="char-personality" className="mb-1 block text-sm font-medium">
              性格（Personality）
            </label>
            <textarea
              id="char-personality"
              rows={3}
              value={form.personality}
              onChange={(e) => setForm({ ...form, personality: e.target.value })}
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="char-scenario" className="mb-1 block text-sm font-medium">
              場景（Scenario）
            </label>
            <textarea
              id="char-scenario"
              rows={3}
              value={form.scenario}
              onChange={(e) => setForm({ ...form, scenario: e.target.value })}
              className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="char-first-mes" className="mb-1 block text-sm font-medium">
            開場白（First Message）
          </label>
          <textarea
            id="char-first-mes"
            rows={4}
            value={form.firstMes}
            onChange={(e) => setForm({ ...form, firstMes: e.target.value })}
            className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
          />
        </div>

        {/* 備選開場白 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">
              備選開場白（Alternate Greetings，開新對話時可透過 Swipe 切換）
            </span>
            <button
              type="button"
              onClick={() =>
                setForm({ ...form, alternateGreetings: [...form.alternateGreetings, ''] })
              }
              className="tavern-transition inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--accent)] hover:bg-[var(--bg-surface-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新增備選</span>
            </button>
          </div>
          {form.alternateGreetings.map((greeting, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <textarea
                rows={2}
                value={greeting}
                onChange={(e) => {
                  const next = [...form.alternateGreetings];
                  next[idx] = e.target.value;
                  setForm({ ...form, alternateGreetings: next });
                }}
                placeholder={`備選開場白 #${idx + 1}`}
                className="tavern-scroll flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm outline-none focus:border-[var(--accent)]"
              />
              <button
                type="button"
                aria-label={`移除備選開場白 ${idx + 1}`}
                onClick={() =>
                  setForm({
                    ...form,
                    alternateGreetings: form.alternateGreetings.filter((_, i) => i !== idx),
                  })
                }
                className="tavern-transition rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--danger)]/15 hover:text-[var(--danger)]"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <div>
          <label htmlFor="char-example" className="mb-1 block text-sm font-medium">
            對話範例（Example Dialogue）
          </label>
          <textarea
            id="char-example"
            rows={3}
            value={form.mesExample}
            onChange={(e) => setForm({ ...form, mesExample: e.target.value })}
            className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label htmlFor="char-notes" className="mb-1 block text-sm font-medium">
            作者備註（Creator Notes，不注入 Prompt）
          </label>
          <textarea
            id="char-notes"
            rows={2}
            value={form.creatorNotes}
            onChange={(e) => setForm({ ...form, creatorNotes: e.target.value })}
            className="tavern-scroll w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 text-sm outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border-subtle)] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="tavern-transition rounded-lg border border-[var(--border-subtle)] px-4 py-2 text-sm text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            取消
          </button>
          <button
            type="submit"
            className="tavern-transition rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)]"
          >
            {character ? '儲存變更' : '建立角色'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
