/**
 * Delta Launcher Discord presence. The launcher remains usable without Discord.
 * Local IPC protocol: https://discord.com/developers/docs/topics/rpc
 */
'use strict';

const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const CLIENT_ID = '1585091534351499276';
const LAUNCHER_ICON = 'delta_launcher'; // Uploaded Art Asset in this Discord application.
const FRAME = 1, HANDSHAKE = 0, CLOSE = 2, PING = 3, PONG = 4;
const MAX_FRAME = 1024 * 1024;
const RETRY_MS = 15000;
const MIN_UPDATE_MS = 5000;

function frame(op, value) {
    const body = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value), 'utf8');
    const header = Buffer.alloc(8);
    header.writeUInt32LE(op, 0);
    header.writeUInt32LE(body.length, 4);
    return Buffer.concat([header, body]);
}

function ipcPaths(platform = process.platform, env = process.env) {
    const roots = platform === 'win32' ? ['\\\\?\\pipe\\'] :
        [...new Set([env.XDG_RUNTIME_DIR, env.TMPDIR, env.TMP, env.TEMP, '/tmp'].filter(Boolean))];
    return roots.flatMap(root => Array.from({ length: 10 }, (_, index) =>
        platform === 'win32' ? root + 'discord-ipc-' + index : path.join(root, 'discord-ipc-' + index)));
}

// Legacy local Discord IPC resolves named Art Assets belonging to CLIENT_ID.
function publicAsset(value) {
    if (typeof value !== 'string' || value.trim() !== value || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value) || value === LAUNCHER_ICON) return '';
    return value;
}

function presenceSelection(instance) {
    if (!instance || typeof instance !== 'object' || instance.private || instance.whitelistActive || instance.locked) {
        return {name: '', discordAsset: ''};
    }
    const name = typeof instance.name === 'string' ? instance.name.trim().slice(0, 90) : '';
    return {name: name.length >= 2 ? name : '', discordAsset: name.length >= 2 ? publicAsset(instance.discordAsset) : ''};
}

function activityFor(mode, instance, start) {
    const {name, discordAsset} = presenceSelection(instance);
    const details = mode === 'playing' ? 'Jugando Minecraft' :
        mode === 'loading' ? 'Preparando Minecraft' : 'En el launcher';
    return {
        details,
        state: name ? name : 'Delta Launcher',
        timestamps: { start },
        assets: discordAsset ? {
            large_image: discordAsset, large_text: name,
            small_image: LAUNCHER_ICON, small_text: 'Delta Launcher'
        } : {large_image: LAUNCHER_ICON, large_text: 'Delta Launcher'},
        instance: false
    };
}

class DiscordPresence {
    constructor({connect = target => net.createConnection(target), paths = ipcPaths(), now = Date.now} = {}) {
        this.connect = connect;
        this.paths = paths;
        this.now = now;
        this.socket = null;
        this.ready = false;
        this.running = false;
        this.index = 0;
        this.lastSent = 0;
        this.activity = activityFor('menu', null, Math.floor(this.now() / 1000));
        this.mode = 'menu';
        this.instance = '';
        this.discordAsset = '';
        this.retryTimer = null;
        this.readyTimer = null;
        this.updateTimer = null;
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.openNext();
    }

    set(mode, instance = null) {
        if (!['menu', 'loading', 'playing'].includes(mode)) return;
        const {name, discordAsset} = presenceSelection(instance);
        if (mode === this.mode && name === this.instance && discordAsset === this.discordAsset) return;
        const start = mode === this.mode ? this.activity.timestamps.start : Math.floor(this.now() / 1000);
        this.mode = mode;
        this.instance = name;
        this.discordAsset = discordAsset;
        this.activity = activityFor(mode, {name, discordAsset}, start);
        this.publish();
    }

    openNext() {
        if (!this.running || this.socket) return;
        if (this.index >= this.paths.length) {
            this.index = 0;
            this.retryTimer = setTimeout(() => this.openNext(), RETRY_MS);
            this.retryTimer.unref?.();
            return;
        }
        let sock;
        try { sock = this.connect(this.paths[this.index++]); }
        catch { this.retryTimer = setTimeout(() => this.openNext(), 50); return; }
        this.socket = sock;
        this.ready = false;
        let buffer = Buffer.alloc(0);
        const fail = () => { if (!sock.destroyed) sock.destroy(); };
        this.readyTimer = setTimeout(fail, 4000);
        this.readyTimer.unref?.();

        sock.once('connect', () => {
            if (this.running && this.socket === sock) sock.write(frame(HANDSHAKE, {v: 1, client_id: CLIENT_ID}));
        });
        sock.on('data', chunk => {
            if (this.socket !== sock) return;
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 8) {
                const op = buffer.readUInt32LE(0);
                const length = buffer.readUInt32LE(4);
                if (length > MAX_FRAME) { fail(); return; }
                if (buffer.length < 8 + length) return;
                const payload = buffer.subarray(8, 8 + length);
                buffer = buffer.subarray(8 + length);
                if (op === CLOSE) { fail(); return; }
                if (op === PING) { sock.write(frame(PONG, payload)); continue; }
                if (op !== FRAME) continue;
                let message;
                try { message = JSON.parse(payload.toString('utf8')); } catch { fail(); return; }
                if (message.evt === 'READY') {
                    clearTimeout(this.readyTimer);
                    this.ready = true;
                    this.lastSent = 0;
                    this.index = 0;
                    console.log('[Discord] Rich Presence conectado.');
                    this.publish();
                } else if (message.evt === 'ERROR') {
                    console.warn('[Discord] RPC error:', message.data?.message || message.data?.code || 'desconocido');
                    if (!this.ready) { fail(); return; }
                }
            }
        });
        sock.on('error', fail);
        sock.once('close', () => {
            if (this.socket !== sock) return;
            clearTimeout(this.readyTimer);
            clearTimeout(this.updateTimer);
            this.socket = null;
            const wasReady = this.ready;
            this.ready = false;
            if (this.running) {
                this.retryTimer = setTimeout(() => this.openNext(), wasReady ? RETRY_MS : 50);
                this.retryTimer.unref?.();
            }
        });
    }

    publish() {
        if (!this.running || !this.ready || !this.socket || this.socket.destroyed) return;
        clearTimeout(this.updateTimer);
        const delay = this.lastSent ? Math.max(0, MIN_UPDATE_MS - (this.now() - this.lastSent)) : 0;
        if (delay) {
            this.updateTimer = setTimeout(() => this.publish(), delay);
            this.updateTimer.unref?.();
            return;
        }
        this.lastSent = this.now();
        this.socket.write(frame(FRAME, {
            cmd: 'SET_ACTIVITY',
            args: {pid: process.pid, activity: this.activity},
            nonce: crypto.randomUUID()
        }));
    }

    stop() {
        this.running = false;
        clearTimeout(this.retryTimer);
        clearTimeout(this.readyTimer);
        clearTimeout(this.updateTimer);
        const sock = this.socket;
        this.socket = null;
        if (sock && !sock.destroyed) {
            if (this.ready) sock.end(frame(FRAME, {cmd:'SET_ACTIVITY',args:{pid:process.pid,activity:null},nonce:crypto.randomUUID()}));
            else sock.destroy();
        }
        this.ready = false;
    }
}

module.exports = {DiscordPresence, frame, ipcPaths, activityFor, CLIENT_ID, LAUNCHER_ICON};
