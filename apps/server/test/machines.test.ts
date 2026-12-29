import { describe, expect, it } from 'vitest';
import { assertRunTransition, nextTaskStatus } from '../src/engine/machines.ts';

describe('görev durum makinesi', () => {
  it('düzeltme döngüsünü izler', () => {
    expect(nextTaskStatus('reviewing', 'request_revision')).toBe('revision');
    expect(nextTaskStatus('revision', 'start')).toBe('running');
  });
  it('tanımsız geçişte hata verir', () => {
    expect(() => nextTaskStatus('pending', 'accept')).toThrow('Tanımsız');
    expect(() => nextTaskStatus('done', 'cancel')).toThrow('Tanımsız');
  });
  it('etkin her durumdan iptal edilir', () => {
    expect(nextTaskStatus('waiting_children', 'cancel')).toBe('cancelled');
  });
});

describe('iş durum makinesi', () => {
  it('yalnızca duraklatıldığı aşamaya döner', () => {
    expect(() => assertRunTransition('paused', 'running', 'running')).not.toThrow();
    expect(() => assertRunTransition('paused', 'quality', 'running')).toThrow('Tanımsız');
  });
  it('kaliteyi atlayamaz ve biten işi değiştiremez', () => {
    expect(() => assertRunTransition('integrating', 'awaiting_final_approval', null)).toThrow('Tanımsız');
    expect(() => assertRunTransition('completed', 'cancelled', null)).toThrow('Tanımsız');
  });
});
