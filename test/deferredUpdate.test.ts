import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  deferredUpdateToInstall,
  forgetDeferredUpdate,
  isNewerVersion,
  rememberDeferredUpdate,
} from '../electron/deferredUpdate';

describe('isNewerVersion', () => {
  it('compares each part as a number', () => {
    assert.equal(isNewerVersion('0.7.0', '0.6.0'), true);
    assert.equal(isNewerVersion('0.10.0', '0.9.9'), true);
    assert.equal(isNewerVersion('1.0.0', '0.99.99'), true);
    assert.equal(isNewerVersion('0.6.1', '0.6.0'), true);
  });

  it('is false for the same or an older version', () => {
    assert.equal(isNewerVersion('0.6.0', '0.6.0'), false);
    assert.equal(isNewerVersion('0.5.9', '0.6.0'), false);
  });

  it('is false for anything but plain x.y.z', () => {
    assert.equal(isNewerVersion('0.7.0-beta.1', '0.6.0'), false);
    assert.equal(isNewerVersion('v0.7.0', '0.6.0'), false);
    assert.equal(isNewerVersion('', '0.6.0'), false);
  });
});

describe('deferredUpdateToInstall', () => {
  let dir: string;
  const file = () => path.join(dir, 'deferred-update.json');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aye-aye-deferred-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns nothing when no update was postponed', () => {
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), undefined);
  });

  it('returns a postponed version newer than the running one, and keeps it', () => {
    rememberDeferredUpdate(dir, '0.7.0');
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), '0.7.0');
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), '0.7.0');
  });

  it('forgets it once that version is running', () => {
    rememberDeferredUpdate(dir, '0.7.0');
    assert.equal(deferredUpdateToInstall(dir, '0.7.0'), undefined);
    assert.equal(fs.existsSync(file()), false);
  });

  it('forgets it when a newer version was installed some other way', () => {
    rememberDeferredUpdate(dir, '0.7.0');
    assert.equal(deferredUpdateToInstall(dir, '0.8.0'), undefined);
    assert.equal(fs.existsSync(file()), false);
  });

  it('forgets an unreadable file', () => {
    fs.writeFileSync(file(), '{not json');
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), undefined);
    assert.equal(fs.existsSync(file()), false);

    fs.writeFileSync(file(), JSON.stringify({ version: 7 }));
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), undefined);
    assert.equal(fs.existsSync(file()), false);
  });

  it('remembers the latest postponed version only', () => {
    rememberDeferredUpdate(dir, '0.7.0');
    rememberDeferredUpdate(dir, '0.8.0');
    assert.equal(deferredUpdateToInstall(dir, '0.6.0'), '0.8.0');
  });

  it('creates the folder if needed, and forgetting twice is fine', () => {
    const nested = path.join(dir, 'electron');
    rememberDeferredUpdate(nested, '0.7.0');
    assert.equal(deferredUpdateToInstall(nested, '0.6.0'), '0.7.0');
    forgetDeferredUpdate(nested);
    forgetDeferredUpdate(nested);
    assert.equal(deferredUpdateToInstall(nested, '0.6.0'), undefined);
  });
});
